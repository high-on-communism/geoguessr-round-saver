/* Shared, dependency-free parsing and file writing. */
(function (root) {
  'use strict';
  function summaryRoute(value) {
    const url = new URL(value);
    if (url.origin !== 'https://www.geoguessr.com') return null;
    let m = url.pathname.match(/^\/(duels|team-duels)\/([a-zA-Z0-9-]+)\/summary\/?$/);
    if (m) return {type: 'duels', id: m[2]};
    m = url.pathname.match(/^\/results\/([a-zA-Z0-9-]+)\/?$/);
    return m ? {type: 'classic', id: m[1]} : null;
  }
  function decodePano(value) {
    if (typeof value !== 'string' || !value) return null;
    // GeoGuessr often hex-encodes Google's ASCII panorama IDs.
    if (value.length >= 32 && value.length % 2 === 0 && /^[0-9a-f]+$/i.test(value)) {
      const decoded = value.match(/../g).map(x => String.fromCharCode(parseInt(x, 16))).join('');
      if (/^[A-Za-z0-9_-]+$/.test(decoded)) return decoded;
    }
    return value;
  }
  const destinations = {
    standard: {key: 'handle', label: 'No Move / Turbo'},
    nmpz: {key: 'handle-nmpz', label: 'NMPZ'}
  };
  function namedDestination(value) {
    if (typeof value !== 'string') return null;
    const mode = value.toLowerCase().replace(/^(?:team\s+)?duels?\s*[-–—:]\s*/, '').replace(/[\s,_-]/g, '');
    if (['nmpz', 'nmpzduels', 'nomovenopannozoom', 'nomovingnopanningnozooming'].includes(mode)) return 'nmpz';
    if (['nomove', 'nomoveduels', 'nomoving', 'turbo'].includes(mode)) return 'standard';
    return null;
  }
  function gameDestination(game) {
    const options = game.options ?? {};
    if (game.isTurbo === true || options.isTurbo === true) return 'standard';
    const named = [game.mode, game.gameMode, options.mode, options.gameMode, game.movementOptions, options.movementOptions]
      .map(namedDestination).find(Boolean);
    if (named) return named;
    const rules = options.movementOptions ?? game.movementOptions ?? game.gameSettings ?? game;
    if (rules.forbidMoving === true) {
      if (rules.forbidRotating === true && rules.forbidZooming === true) return 'nmpz';
      if (rules.forbidRotating === false && rules.forbidZooming === false) return 'standard';
    }
    return null;
  }
  function locationOf(p) {
    if (!p || typeof p.lat !== 'number' || typeof p.lng !== 'number' ||
        !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) {
      throw new Error('This round has no valid actual location. Nothing was written.');
    }
    return {
      lat: p.lat, lng: p.lng,
      heading: Number.isFinite(p.heading) ? p.heading : 0,
      pitch: Number.isFinite(p.pitch) ? p.pitch : 0,
      zoom: Number.isFinite(p.zoom) ? p.zoom : 0,
      panoId: decodePano(p.panoId),
      countryCode: p.countryCode ?? null, stateCode: p.stateCode ?? null,
      extra: {tags: [], ...(typeof (p.panoDate ?? p.extra?.panoDate) === 'string' ? {panoDate: p.panoDate ?? p.extra.panoDate} : {})}
    };
  }
  function extractRounds(data, type) {
    const game = data.game ?? data;
    if (!Array.isArray(game.rounds) || !game.rounds.length) throw new Error('GeoGuessr returned no rounds.');
    const result = game.rounds.map((r, i) => {
      try {
        return {number: Number.isInteger(r.roundNumber) ? r.roundNumber : i + 1,
          location: locationOf(type === 'duels' ? (r.panorama ?? r) : r)};
      } catch (e) { return {number: i + 1, error: e.message}; }
    });
    if (new Set(result.map(r => r.number)).size !== result.length) throw new Error('Ambiguous round numbers.');
    return result;
  }
  function parseMap(text) {
    let doc;
    try { doc = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch { throw new Error('The selected file is not valid JSON. Nothing was written.'); }
    const coordinates = Array.isArray(doc) ? doc : doc?.customCoordinates;
    if (!Array.isArray(coordinates)) throw new Error('Choose a map export with a customCoordinates array (or a location array).');
    if (coordinates.some(p => !p || typeof p.lat !== 'number' || typeof p.lng !== 'number' || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180)) {
      throw new Error('The existing map contains invalid coordinates. Nothing was written.');
    }
    return {doc, coordinates};
  }
  function sameLocation(a, b) {
    const pa = decodePano(a.panoId), pb = decodePano(b.panoId);
    const sameCoordinates = a.lat === b.lat && a.lng === b.lng;
    // An ID alone is not enough: reused or placeholder IDs can refer to
    // different locations. Keep distinct panoramas at matching coordinates.
    return sameCoordinates && (!(pa && pb) || pa === pb);
  }
  async function appendLocation(handle, location, backup, stage = () => {}, read = promise => promise) {
    const clean = locationOf(location);
    // Reading and writing enforce the handle's current permissions themselves.
    stage('reading the map');
    const readMap = async () => {
      const file = await read(handle.getFile());
      stage(`reading JSON text (${file.size} bytes)`);
      return read(file.text());
    };
    const original = await readMap();
    stage('parsing map and checking for duplicate location');
    const {doc, coordinates} = parseMap(original);
    const matchIndex = coordinates.findIndex(p => sameLocation(p, clean));
    if (matchIndex !== -1) return {
      duplicate: true, count: coordinates.length, name: handle.name,
      duplicateMatch: {entry: matchIndex + 1, lat: clean.lat, lng: clean.lng, panoId: clean.panoId}
    };
    coordinates.push(clean);
    stage('backing up the map');
    await backup({text: original, name: handle.name, savedAt: new Date().toISOString()});
    // Detect edits made while preparing the update. Browser commits on close.
    stage('checking the map for changes');
    if (await readMap() !== original) throw new Error('The map changed during saving. Please retry.');
    stage('opening the map for writing');
    const stream = await handle.createWritable();
    try {
      stage('writing the map');
      await stream.write(JSON.stringify(doc, null, 2) + '\n');
      stage('finishing the file write');
      await stream.close();
    } catch (e) {
      try { await stream.abort(); } catch {}
      throw e;
    }
    return {duplicate: false, count: coordinates.length, name: handle.name};
  }
  const api = {summaryRoute, decodePano, locationOf, extractRounds, parseMap, sameLocation, appendLocation, destinations, gameDestination, namedDestination};
  root.RoundSaver = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
