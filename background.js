importScripts('core.js', 'db.js');
const cache = new Map();
async function openSettings() {
  await chrome.runtime.openOptionsPage();
}
async function saveToMap(destination, location, trace = () => {}) {
  let step = 'waiting for another map operation';
  trace(step);
  const deadline = AbortSignal.timeout(30000);
  let onTimeout;
  const timeout = new Promise((_, reject) => {
    onTimeout = () => reject(new Error(`Save unconfirmed while ${step}. Reopen “Map files”, check the connection, then retry.`));
    deadline.addEventListener('abort', onTimeout, {once: true});
  });
  const stage = next => {
    deadline.throwIfAborted();
    step = next;
    trace(next);
  };
  const read = promise => Promise.race([promise, timeout]);
  try {
    const operation = navigator.locks.request('map-file-write', {signal: deadline}, async () => {
      stage('opening the selected map');
      const handle = await read(MapDB.get(destination.key, trace));
      if (!handle) throw new Error(`Choose the ${destination.label} JSON in “Map files”, then retry this round.`);
      return RoundSaver.appendLocation(handle, location, backup => MapDB.set('backup', backup, trace), stage, read);
    });
    // Report a stalled operation without releasing the lock during a pending commit.
    return await Promise.race([timeout, operation]);
  } catch (error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      trace(`${error.name} while ${step}`);
      throw new Error(`Chrome denied access to the ${destination.label} file. Open “Map files”, click “Reconnect” for that file, then retry.`);
    }
    throw error;
  } finally {
    deadline.removeEventListener('abort', onTimeout);
  }
}
chrome.action.onClicked.addListener(openSettings);
async function roundsFor(route) {
  const key = route.type + '/' + route.id;
  if (cache.has(key)) return cache.get(key);
  const endpoint = route.type === 'duels'
    ? 'https://www.geoguessr.com/api/v4/game-results/duels/' + route.id
    : 'https://www.geoguessr.com/api/v3/games/' + route.id;
  const options = () => ({credentials: 'include', headers: {'Accept': 'application/json', 'X-Client': 'web'}, signal: AbortSignal.timeout(15000)});
  let response = await fetch(endpoint, options());
  if (route.type === 'duels' && response.status === 404) {
    response = await fetch('https://game-server.geoguessr.com/api/duels/' + route.id, options());
  }
  if (!response.ok) throw new Error(`Could not load this game (HTTP ${response.status}). Sign in to GeoGuessr and reload the summary.`);
  const data = await response.json();
  const game = data.game ?? data;
  if (route.type === 'classic' && game.state && game.state.toLowerCase() !== 'finished') throw new Error('This game has not finished.');
  if (route.type === 'duels' && typeof game.status === 'string' && !['finished', 'completed', 'ended'].includes(game.status.toLowerCase())) throw new Error('This duel has not finished.');
  const rounds = RoundSaver.extractRounds(data, route.type);
  if (cache.size >= 20) cache.delete(cache.keys().next().value);
  const summary = {rounds, mode: RoundSaver.gameDestination(game)};
  cache.set(key, summary);
  return summary;
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // sender.url can retain the document's original URL after SPA navigation.
  // The content script sends the URL visible when the user made the request.
  let route;
  try {
    route = sender.tab && RoundSaver.summaryRoute(msg.pageUrl || sender.tab.url || sender.url);
  } catch { return; }
  if (sender.id !== chrome.runtime.id || !route) return;
  const started = Date.now();
  const trace = detail => {
    if (msg.type !== 'SAVE_ROUND') return;
    const line = `[Round Saver] [${msg.traceId || 'legacy'}] round ${msg.number} +${Date.now() - started}ms · worker · ${detail}`;
    console.info(line);
    if (sender.tab.id != null) {
      chrome.tabs.sendMessage(sender.tab.id, {type: 'SAVE_TRACE', line}, {frameId: sender.frameId ?? 0}).catch(() => {});
    }
  };
  (async () => {
    if (msg.type === 'OPEN_SETTINGS') { await openSettings(); return {}; }
    if (msg.type === 'LOAD_ROUNDS') return await roundsFor(route);
    if (msg.type !== 'SAVE_ROUND' || !Number.isInteger(msg.number)) throw new Error('Invalid request.');
    trace('request received, loading round data');
    const {rounds, mode} = await roundsFor(route);
    const destination = RoundSaver.destinations[mode || RoundSaver.namedDestination(msg.summaryTitle)];
    if (!destination) throw new Error('Could not identify this game as No Move, Turbo, or NMPZ. Nothing was saved.');
    trace(`selected ${destination.label} destination`);
    const round = rounds.find(r => r.number === msg.number);
    if (!round?.location) throw new Error(round?.error || 'This round is unavailable.');
    return saveToMap(destination, round.location, trace);
  })().then(result => {
    trace('sending success reply');
    reply({ok: true, ...result});
  }).catch(error => {
    trace(`${error.name}: ${error.message || String(error)}`);
    reply({ok: false, error: error.message || String(error)});
  });
  return true;
});
