/* Teste google/Code.gs avec une simulation de Google (DriveApp, PropertiesService, LockService, ContentService).
   Limite : cela vérifie NOTRE logique, pas le comportement réel des services Google. */
const assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
const Core = require('../public/core.js'); const { Engine } = require('../public/engine.js');
const code = fs.readFileSync(path.join(__dirname, '../google/Code.gs'), 'utf8');

let n = 0; const ok = (name, fn) => Promise.resolve().then(fn).then(() => { n++; console.log('  ok  ' + name); }, e => { console.log('  ECHEC ' + name + '\n', e); process.exitCode = 1; });

function fakeGoogle() {            // « Google » : propriétés + fichiers, partagés entre redémarrages du script
  const g = { props: {}, files: {}, calls: { read: 0, write: 0 }, nextId: 1 };
  g.load = () => {
    const folder = { getId: () => 'F1', getUrl: () => 'https://drive/F1',
      getFilesByName: nm => { const f = g.files[nm]; let done = !f; return { hasNext: () => !done, next: () => { done = true; return { getBlob: () => ({ getDataAsString: enc => { g.calls.read++; assert.strictEqual(enc, 'UTF-8'); return f.content; } }), setContent: t => { g.calls.write++; f.content = t; } }; } }; },
      createFile: (nm, t, mime) => { assert.strictEqual(mime, 'text/plain'); g.calls.write++; g.files[nm] = { content: t }; } };
    const ctx = { Logger: { log: m => (g.log = (g.log || []).concat(m)) }, Utilities: { getUuid: () => 'abcdef01-2345-6789-abcd-ef0123456789' },
      MimeType: { PLAIN_TEXT: 'text/plain' }, ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ t, setMimeType() { return this; } }) },
      PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in g.props ? g.props[k] : null), setProperty: (k, v) => { g.props[k] = String(v); } }) },
      LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
      DriveApp: { createFolder: () => folder, getFolderById: id => { assert.strictEqual(id, 'F1'); return folder; } } };
    vm.createContext(ctx); vm.runInContext(code, ctx); return ctx;
  };
  return g;
}
const post = (ctx, body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).t);
function memStore() { let conf = [], pend = [], cursor = 0; return { async loadAll() { return { confirmed: conf.slice(), pending: pend.slice(), cursor }; }, async addPending(o) { pend.push(o); }, async removePending(ids) { pend = pend.filter(o => !ids.includes(o.id)); }, async addConfirmed(o, c) { conf.push(...o); cursor = c; }, async setMeta() {} }; }
const client = (g, key, agent) => new Engine(memStore(), { async sync(cursor, ops) { const r = post(g.ctx, { key, cursor, ops }); if (r.error === 'cle') { const e = new Error('cle'); e.code = 401; throw e; } if (r.error) throw new Error(r.error); return JSON.parse(JSON.stringify(r)); } }, () => agent);

(async () => {
  console.log('Google Apps Script (simulation)');
  const g = fakeGoogle(); g.ctx = g.load();
  await ok('initialiser() crée le dossier et la clé', () => { g.ctx.initialiser(); assert.strictEqual(g.props.FOLDER_ID, 'F1'); assert.strictEqual(g.props.ACCESS_KEY, 'abcdef0123456789'); assert.ok(g.log.some(l => l.includes('abcdef0123456789'))); g.ctx.initialiser(); assert.strictEqual(g.props.ACCESS_KEY, 'abcdef0123456789'); });
  const KEY = 'abcdef0123456789';
  await ok('mauvaise clé, absence de clé, JSON invalide : refusés sans rien écrire', () => {
    assert.strictEqual(post(g.ctx, { key: 'x', cursor: 0, ops: [] }).error, 'cle'); assert.strictEqual(post(g.ctx, { cursor: 0, ops: [] }).error, 'cle'); assert.strictEqual(post(g.ctx, '{pas du json').error, 'requete');
    assert.deepStrictEqual(Object.keys(g.files), []);
  });
  const ana = client(g, KEY, { id: 'ana', name: 'Ana' }), bob = client(g, KEY, { id: 'bob', name: 'Bob' });
  await ana.init(); await bob.init();
  await ok('deux téléphones : mêmes données, anomalies simultanées conservées', async () => {
    await ana.push('ent.set', { kind: 'site', id: 'S', f: { name: 'Site A' } }); await ana.push('ent.set', { kind: 'building', id: 'B', f: { siteId: 'S', name: 'Bât 1' } });
    await ana.push('ent.set', { kind: 'floor', id: 'F', f: { buildingId: 'B', name: 'RDC' } }); await ana.push('ent.set', { kind: 'light', id: 'L1', f: { floorId: 'F', number: '7', lastControl: '2026-06-01' } });
    await ana.sync(); await bob.sync(); assert.strictEqual(Core.lightsOf(bob.state, 'F').length, 1);
    await ana.push('anom.add', { equipId: 'L1', kind: 'light', gen: 0, items: [{ id: 'A1', code: 'batterie' }] }); await bob.push('anom.add', { equipId: 'L1', kind: 'light', gen: 0, items: [{ id: 'B1', code: 'bloc' }] });
    await ana.sync(); await bob.sync(); await ana.sync();
    assert.strictEqual(Core.openAnoms(ana.state, 'L1').length, 2); assert.strictEqual(Core.openAnoms(bob.state, 'L1').length, 2);
  });
  await ok('renvoi après coupure : pas de doublon', () => {
    const before = g.props.TOTAL; const op = { id: 'dup1', agent: null, ts: 't', day: '2026-11-24', type: 'type.add', d: { id: 't', cat: 'light', name: 'T' } };
    const r1 = post(g.ctx, { key: KEY, cursor: 0, ops: [op] }); const r2 = post(g.ctx, { key: KEY, cursor: 0, ops: [op] });
    assert.deepStrictEqual(r1.acked, ['dup1']); assert.deepStrictEqual(r2.acked, ['dup1']); assert.strictEqual(+g.props.TOTAL, +before + 1);
  });
  await ok('opérations invalides ignorées', () => { const t = g.props.TOTAL; const r = post(g.ctx, { key: KEY, cursor: 0, ops: [null, { id: 5 }, { id: 'x', type: 't' }, { id: 'y', type: 't', d: 3 }] }); assert.deepStrictEqual(r.acked, []); assert.strictEqual(g.props.TOTAL, t); });
  await ok('le script redémarré (nouvelle exécution) relit Drive', async () => {
    const total = +g.props.TOTAL; g.ctx = g.load(); const carl = client(g, KEY, { id: 'c', name: 'Carl' }); await carl.init(); await carl.sync(); assert.strictEqual(carl.state.lights.L1.number, '7'); assert.strictEqual(carl.cursor, total);
  });
  await ok('passage de plusieurs fichiers (5 300 opérations) : numérotation continue, relecture par lots', async () => {
    const big = client(g, KEY, { id: 'big', name: 'Big' }); await big.init();
    for (let i = 0; i < 5300; i++) big.pending.push({ id: 'b' + i, n: i, agent: { id: 'big', name: 'Big' }, ts: 't', day: '2026-11-24', type: 'ent.set', d: { kind: 'light', id: 'bl' + i, f: { floorId: 'F', number: String(i), remoteId: null } } });
    const t0 = Date.now(); while (big.pending.length) { await big.sync(); if (big.lastError) throw big.lastError; }
    const total = +g.props.TOTAL; assert.ok(total >= 5300); assert.ok(Object.keys(g.files).length >= 3);
    const fresh = client(g, KEY, { id: 'f', name: 'F' }); await fresh.init(); await fresh.sync(); assert.strictEqual(fresh.cursor, total);
    fresh.confirmed.forEach((o, i) => assert.strictEqual(o.seq, i + 1)); assert.strictEqual(new Set(fresh.confirmed.map(o => o.id)).size, total);
    assert.strictEqual(Core.lightsOf(fresh.state, 'F').length, 5301); console.log('        ' + total + ' opérations, ' + Object.keys(g.files).length + ' fichiers Drive, ' + (Date.now() - t0) + ' ms de logique');
  });
  await ok('compteur en retard sur le fichier (écriture interrompue) : réparé sans doublon ni trou', async () => {
    const g2 = fakeGoogle(); g2.ctx = g2.load(); g2.ctx.initialiser();
    const mk = i => ({ id: 'o' + i, type: 'type.add', d: { id: 't' + i, cat: 'light', name: 'T' + i } });
    post(g2.ctx, { key: g2.props.ACCESS_KEY, cursor: 0, ops: [mk(1), mk(2), mk(3)] });
    g2.props.TOTAL = '2';                                                  // le compteur n'a pas été mis à jour après l'écriture de o3
    const r = post(g2.ctx, { key: g2.props.ACCESS_KEY, cursor: 0, ops: [mk(3), mk(4)] });
    assert.deepStrictEqual(r.ops.map(o => o.id + ':' + o.seq), ['o1:1', 'o2:2', 'o3:3', 'o4:4']); assert.strictEqual(g2.props.TOTAL, '4');
  });
  await ok('coût Drive d\'une synchro courante', () => {
    const g3 = fakeGoogle(); g3.ctx = g3.load(); g3.ctx.initialiser(); const K = g3.props.ACCESS_KEY;
    post(g3.ctx, { key: K, cursor: 0, ops: [{ id: 'a', type: 't', d: {} }] }); g3.calls.read = g3.calls.write = 0;
    post(g3.ctx, { key: K, cursor: 1, ops: [] }); const idle = g3.calls.read; post(g3.ctx, { key: K, cursor: 1, ops: [{ id: 'b', type: 't', d: {} }] });
    console.log('        synchro sans rien à envoyer : ' + idle + ' lecture(s) Drive ; avec 1 opération : ' + g3.calls.read + ' lecture(s), ' + g3.calls.write + ' écriture(s)');
    assert.strictEqual(idle, 0); assert.strictEqual(g3.calls.write, 1); assert.ok(g3.calls.read <= 1);
  });
  console.log('\n' + n + ' tests réussis');
})();
