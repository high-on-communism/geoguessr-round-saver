const $ = id => document.getElementById(id);
function status(text, error = false) { $('status').textContent = text; $('status').classList.toggle('error', error); }
async function refresh(mode) {
  const handle = await MapDB.get(RoundSaver.destinations[mode].key);
  showSelection(mode, handle);
}
function showSelection(mode, handle) {
  $(`file-${mode}`).textContent = handle ? handle.name : 'No file selected yet.';
  $(`reconnect-${mode}`).hidden = !handle;
}
async function connect(mode, handle) {
  const signal = AbortSignal.timeout(30000);
  let step;
  const timeout = new Promise((_, reject) => signal.addEventListener('abort', () => {
    reject(new Error(`Connection timed out while ${step}. Check that the file opens locally, then select it again.`));
  }, {once: true}));
  const wait = (description, action) => {
    signal.throwIfAborted();
    step = description;
    status(`Connecting ${handle.name} — ${step}…`);
    return Promise.race([timeout, action()]);
  };
  const permission = await wait('requesting edit access', () => handle.requestPermission({mode: 'readwrite'}));
  if (permission !== 'granted') throw new Error('Editing permission was not granted.');
  const file = await wait('opening the selected file', () => handle.getFile());
  const {coordinates} = RoundSaver.parseMap(await wait('reading the JSON', () => file.text()));
  await wait('waiting for other map operations', () => navigator.locks.request('map-file-write', {signal}, async () => {
    const other = RoundSaver.destinations[mode === 'standard' ? 'nmpz' : 'standard'];
    const otherHandle = await wait('checking the other destination', () => MapDB.get(other.key));
    if (otherHandle && await wait('comparing the two files', () => handle.isSameEntry(otherHandle))) throw new Error(`This file is connected to ${other.label}. Choose a different JSON.`);
    await wait('storing the new connection', () => MapDB.set(RoundSaver.destinations[mode].key, handle, undefined, signal));
  }));
  showSelection(mode, handle);
  status(`Connected ${RoundSaver.destinations[mode].label} to ${handle.name} (${coordinates.length} locations).`);
}
function handler(id, fn) {
  $(id).onclick = async () => {
    $(id).disabled = true;
    try { await fn(); } catch (e) { status(e.name === 'AbortError' ? 'Cancelled. Your selection is unchanged.' : e.message, e.name !== 'AbortError'); }
    finally { $(id).disabled = false; }
  };
}
for (const mode of Object.keys(RoundSaver.destinations)) {
  const chooseFile = async () => {
    const [handle] = await showOpenFilePicker({id: 'map-json', startIn: 'downloads', multiple: false});
    await connect(mode, handle);
  };
  handler(`choose-${mode}`, chooseFile);
  handler(`reconnect-${mode}`, chooseFile);
  handler(`create-${mode}`, async () => {
    const handle = await showSaveFilePicker({suggestedName: `GeoGuessr ${mode === 'nmpz' ? 'NMPZ' : 'No Move and Turbo'}.json`, types: [{description: 'Map JSON', accept: {'application/json': ['.json']}}]});
    await navigator.locks.request('map-file-write', async () => {
      if ((await handle.getFile()).size) throw new Error('That file already contains data. Use Choose existing file to preserve it.');
      const stream = await handle.createWritable();
      try { await stream.write(JSON.stringify({name: handle.name.replace(/\.json$/i, ''), customCoordinates: []}, null, 2) + '\n'); await stream.close(); }
      catch (e) { try { await stream.abort(); } catch {} throw e; }
    });
    await connect(mode, handle);
  });
  refresh(mode).catch(e => status(e.message, true));
}
handler('backup', async () => {
  const copy = await MapDB.get('backup');
  if (!copy) throw new Error('No backup yet. A backup is created when the first new location is saved.');
  const blob = new Blob([copy.text], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = copy.name + '.before-last-save.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  status(`Downloaded the backup from ${copy.savedAt}.`);
});
