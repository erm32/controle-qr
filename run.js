const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const Core = require('../public/core.js');
const { Engine } = require('../public/engine.js');
const { createServer } = require('../server.js');

let n = 0; const ok = (name, fn) => Promise.resolve().then(fn).then(() => { n++; console.log('  ok  ' + name); }, e => { console.log('  ECHEC ' + name + '\n', e); process.exitCode = 1; });

function memStore() {
  let conf = [], pend = [], cursor = 0, meta = {};
  return {
    async loadAll() { return { confirmed: conf.slice(), pending: pend.slice(), cursor, lastSync: meta.lastSync }; },
    async addPending(o) { pend.push(o); }, async removePending(ids) { pend = pend.filter(o => !ids.includes(o.id)); },
    async addConfirmed(ops, c) { conf.push(...ops); cursor = c; }, async setMeta(k, v) { meta[k] = v; },
  };
}
function client(port, key, agent) {
  const net = { async sync(cursor, ops) {
    const r = await fetch('http://127.0.0.1:' + port + '/api/sync', { method: 'POST', headers: { 'x-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ cursor, ops }) });
    if (!r.ok) { const e = new Error('http ' + r.status); e.code = r.status; throw e; } return r.json();
  } };
  return new Engine(memStore(), net, () => agent);
}

(async () => {
  console.log('Noyau');
  await ok('sha256 (vecteurs connus)', () => {
    assert.strictEqual(Core.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.strictEqual(Core.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    assert.strictEqual(Core.sha256('é'.repeat(40)).length, 64);
  });
  await ok('addYear (29 février)', () => { assert.strictEqual(Core.addYear('2024-02-29'), '2025-02-28'); assert.strictEqual(Core.addYear('2026-11-23'), '2027-11-23'); });

  const mk = (type, d, day = '2026-11-23', who = 'Ana') => ({ id: Core.uid(), agent: { id: who, name: who }, ts: day + 'T10:00:00Z', day, type, d });
  function base() {
    const s = Core.newState();
    [mk('ent.set', { kind: 'site', id: 'S', f: { name: 'Site A' } }), mk('ent.set', { kind: 'building', id: 'B', f: { siteId: 'S', name: 'Bât 1' } }),
      mk('ent.set', { kind: 'floor', id: 'F', f: { buildingId: 'B', name: 'RDC' } }),
      mk('ent.set', { kind: 'remote', id: 'R', f: { siteId: 'S', number: '1', typeName: 'TC', lastControl: '2026-11-01' } })]
      .forEach(o => Core.apply(s, o));
    return s;
  }
  const light = (s, id, num, lastControl, extra) => Core.apply(s, mk('ent.set', { kind: 'light', id, f: Object.assign({ floorId: 'F', number: num, lastControl, remoteId: 'R' }, extra) }));
  const col = (s, id) => Core.status(s, s.lights[id], '2026-11-23').color;

  console.log('Couleurs');
  await ok('vert / orange (jour même) / orange (jamais contrôlé)', () => {
    const s = base(); light(s, 'a', '1', '2026-11-24'.replace('24', '25').replace('2026', '2026')); // contrôlé le 25/11/2026 (futur) => vert
    light(s, 'b', '2', '2025-11-23'); // échéance aujourd'hui
    light(s, 'c', '3', '2025-11-24'); // demain
    light(s, 'd', '4', undefined);
    assert.strictEqual(col(s, 'a'), 'green'); assert.strictEqual(col(s, 'b'), 'orange'); assert.strictEqual(col(s, 'c'), 'green'); assert.strictEqual(col(s, 'd'), 'orange');
  });
  await ok('rouge prioritaire sur orange, échéance toujours visible', () => {
    const s = base(); light(s, 'a', '1', '2024-01-01');
    Core.apply(s, mk('anom.add', { equipId: 'a', kind: 'light', gen: 0, items: [{ id: 'x1', code: 'batterie' }] }));
    const st = Core.status(s, s.lights.a, '2026-11-23'); assert.strictEqual(st.color, 'red'); assert.strictEqual(st.overdue, true); assert.strictEqual(st.next, '2025-01-01');
  });
  await ok('plusieurs anomalies : rouge tant qu\'il en reste une', () => {
    const s = base(); light(s, 'a', '1', '2026-06-01');
    Core.apply(s, mk('anom.add', { equipId: 'a', kind: 'light', gen: 0, items: [{ id: 'x1', code: 'batterie' }, { id: 'x2', code: 'autre', comment: 'bruit' }] }));
    Core.apply(s, mk('anom.done', { id: 'x1' })); assert.strictEqual(col(s, 'a'), 'red');
    Core.apply(s, mk('anom.done', { id: 'x2' }, '2026-11-23', 'Bob')); assert.strictEqual(col(s, 'a'), 'green');
    assert.strictEqual(s.anomalies.x2.resolvedBy, 'Bob'); assert.strictEqual(s.lights.a.lastControl, '2026-11-23'); // action réalisée vaut contrôle
  });
  await ok('anomalie télécommande : n\'affecte pas les éclairages', () => {
    const s = base(); light(s, 'a', '1', '2026-06-01');
    Core.apply(s, mk('anom.add', { equipId: 'R', kind: 'remote', gen: 0, items: [{ id: 'r1', code: 'recablage' }] }));
    assert.strictEqual(col(s, 'a'), 'green'); assert.strictEqual(Core.status(s, s.remotes.R, '2026-11-23').color, 'red');
  });

  console.log('Validation collective');
  await ok('tout valider sauf les rouges', () => {
    const s = base(); light(s, 'a', '1', '2025-01-01'); light(s, 'b', '2', '2025-01-01'); light(s, 'c', '3', '2026-10-01');
    Core.apply(s, mk('anom.add', { equipId: 'b', kind: 'light', gen: 0, items: [{ id: 'x', code: 'bloc' }] }));
    const ids = Core.lightsOf(s, 'F').filter(l => Core.status(s, l, '2026-11-23').color !== 'red').map(l => ({ id: l.id, gen: l.gen }));
    assert.strictEqual(ids.length, 2);
    Core.apply(s, mk('ctl.bulk', { floorId: 'F', ids }, '2026-11-23', 'Cléo'));
    assert.strictEqual(col(s, 'a'), 'green'); assert.strictEqual(col(s, 'b'), 'red'); assert.strictEqual(s.lights.b.lastControl, '2025-01-01');
    assert.strictEqual(s.lights.a.lastControl, '2026-11-23'); assert.strictEqual(Core.nextControl(s.lights.a), '2027-11-23');
    assert.ok(s.history.a.some(h => h.agent === 'Cléo' && h.kind === 'control'));
  });
  await ok('ne valide jamais un éclairage devenu rouge entre-temps', () => {
    const s = base(); light(s, 'a', '1', '2025-01-01');
    Core.apply(s, mk('anom.add', { equipId: 'a', kind: 'light', gen: 0, items: [{ id: 'x', code: 'bloc' }] }));
    Core.apply(s, mk('ctl.bulk', { floorId: 'F', ids: [{ id: 'a', gen: 0 }] })); assert.strictEqual(s.lights.a.lastControl, '2025-01-01');
  });

  console.log('Remplacement');
  await ok('remise à zéro, numéro et télécommande conservés, vaut contrôle', () => {
    const s = base(); light(s, 'a', '12', '2025-01-01', { typeName: 'Vieux', ref: 'V1' });
    Core.apply(s, mk('anom.add', { equipId: 'a', kind: 'light', gen: 0, items: [{ id: 'x', code: 'bloc' }] }));
    Core.apply(s, mk('equip.replace', { equipId: 'a', gen: 0, f: { typeName: 'Neuf', ref: 'N9', replacedAt: '2026-11-23' } }));
    const l = s.lights.a; assert.strictEqual(l.number, '12'); assert.strictEqual(l.remoteId, 'R'); assert.strictEqual(l.gen, 1);
    assert.strictEqual(l.lastControl, '2026-11-23'); assert.strictEqual(Core.openAnoms(s, 'a').length, 0); assert.strictEqual(col(s, 'a'), 'green');
    assert.strictEqual(s.history.a.length, 1); assert.ok(!s.anomalies.x);
  });
  await ok('télécommande remplacée : associations conservées', () => {
    const s = base(); light(s, 'a', '1', '2026-06-01');
    Core.apply(s, mk('equip.replace', { equipId: 'R', gen: 0, f: { typeName: 'TC2', ref: 'Z', replacedAt: '2026-11-23' } }));
    assert.strictEqual(Core.lightsOfRemote(s, 'R').length, 1); assert.strictEqual(Core.remoteOfLight(s, s.lights.a).id, 'R');
  });
  await ok('opérations périmées (avant remplacement) ignorées', () => {
    const s = base(); light(s, 'a', '1', '2025-01-01');
    Core.apply(s, mk('equip.replace', { equipId: 'a', gen: 0, f: { typeName: 'N', ref: 'N', replacedAt: '2026-11-23' } }));
    Core.apply(s, mk('anom.add', { equipId: 'a', kind: 'light', gen: 0, items: [{ id: 'old', code: 'batterie' }] })); // déclarée hors ligne avant le remplacement
    assert.strictEqual(Core.openAnoms(s, 'a').length, 0);
    Core.apply(s, mk('equip.replace', { equipId: 'a', gen: 0, f: { typeName: 'Autre', ref: 'X' } })); // double remplacement concurrent
    assert.strictEqual(s.lights.a.gen, 1); assert.strictEqual(s.lights.a.typeName, 'N');
  });

  console.log('Synchronisation (serveur réel, deux téléphones)');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baes-'));
  let srv = createServer({ dataDir: dir, key: 'KEY1' });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const ana = client(port, 'KEY1', { id: 'ana', name: 'Ana' }), bob = client(port, 'KEY1', { id: 'bob', name: 'Bob' });
  await ana.init(); await bob.init();

  await ok('mauvaise clé refusée', async () => {
    const bad = client(port, 'nope', { id: 'x', name: 'X' }); await bad.init(); await bad.push('type.add', { id: 't', cat: 'light', name: 'T' }); await bad.sync();
    assert.ok(bad.lastError && bad.lastError.code === 401); assert.strictEqual(bad.pending.length, 1); assert.strictEqual(srv.opsCount(), 0);
  });
  await ok('hors ligne puis synchro : les deux voient la même chose', async () => {
    await ana.push('ent.set', { kind: 'site', id: 'S', f: { name: 'Site A' } }); await ana.push('ent.set', { kind: 'building', id: 'B', f: { siteId: 'S', name: 'Bât 1' } });
    await ana.push('ent.set', { kind: 'floor', id: 'F', f: { buildingId: 'B', name: 'RDC' } });
    await ana.push('ent.set', { kind: 'light', id: 'L1', f: { floorId: 'F', number: '7', lastControl: '2025-01-01' } });
    assert.strictEqual(Core.lightsOf(ana.state, 'F').length, 1); assert.strictEqual(Core.lightsOf(bob.state, 'F').length, 0); // pas encore partagé
    await ana.sync(); await bob.sync();
    assert.strictEqual(Core.lightsOf(bob.state, 'F').length, 1); assert.strictEqual(ana.pending.length, 0);
  });
  await ok('anomalies simultanées hors ligne : les deux sont conservées', async () => {
    await ana.push('anom.add', { equipId: 'L1', kind: 'light', gen: 0, items: [{ id: 'A1', code: 'batterie' }] });
    await bob.push('anom.add', { equipId: 'L1', kind: 'light', gen: 0, items: [{ id: 'B1', code: 'bloc' }] });
    await ana.sync(); await bob.sync(); await ana.sync();
    assert.strictEqual(Core.openAnoms(ana.state, 'L1').length, 2); assert.strictEqual(Core.openAnoms(bob.state, 'L1').length, 2);
    assert.deepStrictEqual(Object.keys(ana.state.anomalies).sort(), Object.keys(bob.state.anomalies).sort());
  });
  await ok('même champ modifié par deux agents : la dernière modification synchronisée l\'emporte', async () => {
    await ana.push('ent.set', { kind: 'light', id: 'L1', f: { obs: 'Ana' } }); await bob.push('ent.set', { kind: 'light', id: 'L1', f: { obs: 'Bob' } });
    await ana.sync(); await bob.sync(); await ana.sync();
    assert.strictEqual(ana.state.lights.L1.obs, 'Bob'); assert.strictEqual(bob.state.lights.L1.obs, 'Bob');
  });
  await ok('double « Action réalisée » : la première est retenue', async () => {
    await ana.push('anom.done', { id: 'A1' }); await bob.push('anom.done', { id: 'A1' });
    await bob.sync(); await ana.sync(); await bob.sync();
    assert.strictEqual(ana.state.anomalies.A1.resolvedBy, 'Bob'); assert.strictEqual(bob.state.anomalies.A1.resolvedBy, 'Bob');
  });
  await ok('remplacement par Ana ; anomalie déclarée avant par Bob (hors ligne) ignorée', async () => {
    await ana.push('equip.replace', { equipId: 'L1', gen: 0, f: { typeName: 'N', ref: 'R1', replacedAt: Core.today() } });
    await bob.push('anom.add', { equipId: 'L1', kind: 'light', gen: 0, items: [{ id: 'B2', code: 'autre', comment: 'x' }] });
    await ana.sync(); await bob.sync(); await ana.sync();
    for (const c of [ana, bob]) { assert.strictEqual(Core.openAnoms(c.state, 'L1').length, 0); assert.strictEqual(c.state.lights.L1.gen, 1); assert.strictEqual(Core.status(c.state, c.state.lights.L1).color, 'green'); }
  });
  await ok('renvoi après coupure : pas de doublon (idempotent)', async () => {
    const before = srv.opsCount(); const op = await ana.push('type.add', { id: 'T9', cat: 'light', name: 'Type9' });
    await ana.sync(); const copy = Object.assign({}, op); delete copy.n;
    await fetch('http://127.0.0.1:' + port + '/api/sync', { method: 'POST', headers: { 'x-key': 'KEY1', 'content-type': 'application/json' }, body: JSON.stringify({ cursor: 0, ops: [copy] }) });
    assert.strictEqual(srv.opsCount(), before + 1);
  });
  await ok('redémarrage du serveur : le journal est relu', async () => {
    const total = srv.opsCount(); await new Promise(r => srv.close(r)); srv = createServer({ dataDir: dir, key: 'KEY1' }); assert.strictEqual(srv.opsCount(), total);
    await new Promise(r => srv.listen(port, '127.0.0.1', r));
    const carl = client(port, 'KEY1', { id: 'c', name: 'Carl' }); await carl.init(); await carl.sync(); if (carl.lastError) await carl.sync(); /* 1re tentative : connexion coupée par le redémarrage ; la suivante réussit */ assert.ok(!carl.lastError); assert.strictEqual(carl.state.lights.L1.number, '7');
  });
  await ok('gros volume : 30 000 opérations, synchro par lots et recalcul rapide', async () => {
    const big = client(port, 'KEY1', { id: 'big', name: 'Big' }); await big.init();
    for (let i = 0; i < 30000; i++) big.pending.push({ id: 'bulk' + i, n: i, agent: { id: 'big', name: 'Big' }, ts: new Date().toISOString(), day: Core.today(), type: 'ent.set', d: { kind: 'light', id: 'bl' + i, f: { floorId: 'F', number: String(i), remoteId: null } } });
    let t = Date.now(); while (big.pending.length) { await big.sync(); if (big.lastError) throw big.lastError; } const tSync = Date.now() - t;
    const fresh = client(port, 'KEY1', { id: 'f', name: 'F' }); await fresh.init(); t = Date.now(); await fresh.sync(); const tDown = Date.now() - t; t = Date.now(); fresh.rebuild(); const tReb = Date.now() - t;
    assert.strictEqual(Core.lightsOf(fresh.state, 'F').length, 30001); // 30 000 + L1
    console.log('        envoi ' + tSync + ' ms, téléchargement ' + tDown + ' ms, reconstruction ' + tReb + ' ms');
  });
  await new Promise(r => srv.close(r));
  console.log('\n' + n + ' tests réussis');
})();
