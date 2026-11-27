const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('./core.js');

test('denied file reads and writes direct the user to reconnect the selected map', async () => {
  const deny = async () => { throw new DOMException('Access denied', 'NotAllowedError'); };
  const handle = {getFile: deny, createWritable: deny};
  const sandbox = {
    importScripts() {},
    chrome: {action: {onClicked: {addListener() {}}}, runtime: {onMessage: {addListener() {}}}},
    AbortSignal, RoundSaver: core, navigator: {locks: require('node:worker_threads').locks},
    MapDB: {get: async () => handle, set: async () => {}}
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('./background.js'), 'utf8'), sandbox);
  const save = () => sandbox.saveToMap(core.destinations.standard, {lat: 1, lng: 2});
  await assert.rejects(save, /No Move \/ Turbo.*Reconnect/);
  handle.getFile = async () => new Blob(['[]']);
  await assert.rejects(save, /No Move \/ Turbo.*Reconnect/);
});

test('a stalled file lookup releases the lock and cannot write after retry', async () => {
  let finishLookup;
  const started = new Promise(resolve => { finishLookup = resolve; });
  let resume;
  let writes = 0;
  const deadline = new AbortController();
  const sandbox = {
    importScripts() {},
    chrome: {action: {onClicked: {addListener() {}}}, runtime: {onMessage: {addListener() {}}}},
    AbortSignal: {timeout: () => deadline.signal},
    navigator: {locks: require('node:worker_threads').locks},
    MapDB: {get: () => new Promise(resolve => { resume = resolve; finishLookup(); })},
    RoundSaver: {appendLocation: () => { writes++; }}
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('./background.js'), 'utf8'), sandbox);
  const result = sandbox.saveToMap(core.destinations.standard, {});
  await started;
  deadline.abort();
  await assert.rejects(result, /opening the selected map/);
  await sandbox.navigator.locks.request('map-file-write', {ifAvailable: true}, lock => assert.ok(lock));
  resume({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 0);
});

test('saving after SPA navigation uses the current game, not the original document URL', async () => {
  let listener;
  const endpoints = [];
  const writes = [];
  const fileKeys = [];
  const traces = [];
  const sandbox = {
    importScripts() {},
    chrome: {
      tabs: {sendMessage: async (id, message) => {
        assert.equal(id, 42);
        assert.equal(message.type, 'SAVE_TRACE');
        traces.push(message.line);
      }},
      runtime: {id: 'extension', onMessage: {addListener(fn) { listener = fn; }}},
      action: {onClicked: {addListener() {}}}
    },
    RoundSaver: {...core, appendLocation: async (handle, location) => {
      writes.push(location);
      return {duplicate: false};
    }},
    MapDB: {get: async key => { fileKeys.push(key); return {}; }, set: async () => {}},
    navigator: {locks: {request: async (name, options, fn) => fn()}},
    AbortSignal,
    fetch: async endpoint => {
      endpoints.push(endpoint);
      return {ok: true, json: async () => ({status: 'finished', gameMode: endpoint.endsWith('current-game') ? 'NmpzDuels' : null, rounds: [
        {roundNumber: 2, lat: 12, lng: 34, panoId: 'current-game-pano'}
      ]})};
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('./background.js'), 'utf8'), sandbox);
  const original = 'https://www.geoguessr.com/duels/old-game/summary';
  const current = 'https://www.geoguessr.com/duels/current-game/summary?round=2';
  const sender = {id: 'extension', url: original, tab: {id: 42, url: current}};
  const request = msg => new Promise(resolve => {
    assert.equal(listener(msg, sender, resolve), true);
  });
  assert.equal((await request({type: 'SAVE_ROUND', number: 2, pageUrl: current, traceId: 'test-save'})).ok, true);
  assert.ok(traces.every(line => line.startsWith('[Round Saver] [test-save] round 2')));
  assert.match(traces[0], /request received/);
  assert.match(traces.at(-1), /sending success reply/);
  // Older content scripts without pageUrl must also prefer the current tab URL.
  assert.equal((await request({type: 'SAVE_ROUND', number: 2})).ok, true);
  assert.deepEqual(endpoints, ['https://www.geoguessr.com/api/v4/game-results/duels/current-game']);
  assert.equal(writes.length, 2);
  assert.equal(writes[0].panoId, 'current-game-pano');
  assert.equal(writes[1].panoId, 'current-game-pano');
  const turbo = {type: 'SAVE_ROUND', number: 2, pageUrl: current.replace('current-game', 'turbo-game')};
  assert.equal((await request({...turbo, summaryTitle: 'Duels - Turbo'})).ok, true);
  assert.equal((await request({...turbo, summaryTitle: 'Duels - Moving'})).ok, false);
  assert.deepEqual(fileKeys, ['handle-nmpz', 'handle-nmpz', 'handle']);
});
