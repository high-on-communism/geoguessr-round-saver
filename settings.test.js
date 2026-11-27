const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('./core.js');

test('reconnect can recover from a stalled read using a freshly picked file', async () => {
  const old = {name: 'map.json'};
  const stored = new Map([['handle', old]]);
  const elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) elements.set(id, {classList: {toggle() {}}});
    return elements.get(id);
  };
  let expire, finishRead, picked = 0;
  const file = new Blob(['[]']);
  const fresh = {
    name: old.name, requestPermission: async () => 'granted',
    getFile: () => new Promise(resolve => { finishRead = resolve; })
  };
  const sandbox = {
    document: {getElementById}, RoundSaver: core,
    MapDB: {get: async key => stored.get(key), set: async (key, value) => stored.set(key, value)},
    navigator: {locks: require('node:worker_threads').locks},
    showOpenFilePicker: async () => { picked++; return [fresh]; },
    AbortSignal: {timeout: () => {
      const controller = new AbortController();
      expire = () => controller.abort();
      return controller.signal;
    }}
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('./settings.js'), 'utf8'), sandbox);
  const button = getElementById('reconnect-standard');
  const attempt = button.onclick();
  await new Promise(resolve => setImmediate(resolve));
  expire();
  await attempt;
  assert.equal(button.disabled, false);
  assert.match(getElementById('status').textContent, /timed out while opening the selected file/);
  finishRead(file);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stored.get('handle'), old);
  fresh.getFile = async () => file;
  await button.onclick();
  assert.equal(picked, 2);
  assert.equal(stored.get('handle'), fresh);
  assert.match(getElementById('status').textContent, /Connected No Move/);
});
