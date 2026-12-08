/**
 * Serveur de synchronisation « Éclairages de sécurité » pour Google Apps Script.
 * Il remplace server.js : les données sont des fichiers texte dans un dossier de VOTRE Google Drive.
 * Mode d'emploi : voir DEPLOY.md (étape « Google Apps Script »).
 */

var CHUNK = 2000;       // opérations par fichier Drive
var LIMIT = 4000;       // opérations renvoyées par requête (le téléphone enchaîne les requêtes)
var DEDUPE_CHUNKS = 3;  // détection des renvois sur les 3 derniers fichiers (≈ 6 000 dernières opérations)

/* ====================== Logique de synchronisation (testée hors Google) ====================== */
// store : { total(), setTotal(n), read(i) -> [ops], write(i, ops) }
function syncCore_(store, body) {
  var incoming = Array.isArray(body.ops) ? body.ops.slice(0, 1000) : [];
  var cursor = Math.max(0, parseInt(body.cursor, 10) || 0);
  var total = store.total();
  var acked = [];

  var valid = incoming.filter(function (o) {
    return o && typeof o.id === 'string' && o.id.length < 80 && typeof o.type === 'string' && o.type.length < 40 && o.d && typeof o.d === 'object';
  });

  if (valid.length) {
    var c = Math.floor(total / CHUNK);               // fichier où s'écrira la prochaine opération
    var inChunk = total - c * CHUNK;
    var known = {};
    for (var k = Math.max(0, c - DEDUPE_CHUNKS + 1); k < c; k++) {
      store.read(k).forEach(function (o) { known[o.id] = true; });
    }
    var buf = store.read(c).slice(0, inChunk);       // lignes au-delà du compteur = écriture interrompue : ignorées puis écrasées
    buf.forEach(function (o) { known[o.id] = true; });

    var fresh = [];
    valid.forEach(function (o) {
      acked.push(o.id);
      if (known[o.id]) return;                       // déjà enregistrée (renvoi après coupure réseau)
      known[o.id] = true;
      fresh.push({ id: o.id, agent: o.agent || null, ts: o.ts, day: o.day, type: o.type, d: o.d });
    });

    var n = total;
    fresh.forEach(function (o) {
      n += 1; o.seq = n; buf.push(o);
      if (buf.length === CHUNK) { store.write(c, buf); c += 1; buf = []; }
    });
    if (fresh.length) {
      if (buf.length) store.write(c, buf);
      store.setTotal(n);                             // le compteur est écrit en dernier : il fait foi
      total = n;
    }
  }

  var out = [];
  var end = Math.min(total, cursor + LIMIT);
  for (var i = Math.floor(cursor / CHUNK); cursor < end && i * CHUNK < end; i++) {   // rien à lire si le téléphone est déjà à jour
    var arr = store.read(i);
    for (var j = 0; j < arr.length; j++) {
      var seq = i * CHUNK + j + 1;
      if (seq > cursor && seq <= end) { var o2 = arr[j]; o2.seq = seq; out.push(o2); }
    }
  }
  return { acked: acked, ops: out, more: total > cursor + LIMIT, total: total };
}

/* ====================== Stockage dans Google Drive ====================== */
function driveStore_() {
  var props = PropertiesService.getScriptProperties();
  var folder = DriveApp.getFolderById(props.getProperty('FOLDER_ID'));
  function name(i) { return 'ops-' + ('000000' + (i + 1)).slice(-6) + '.jsonl'; }
  function find(i) { var it = folder.getFilesByName(name(i)); return it.hasNext() ? it.next() : null; }
  var cache = {};                                    // un fichier n'est lu qu'une fois par requête
  return {
    total: function () { return parseInt(props.getProperty('TOTAL') || '0', 10); },
    setTotal: function (n) { props.setProperty('TOTAL', String(n)); },
    read: function (i) {
      if (cache[i]) return cache[i];
      var f = find(i);
      if (!f) return [];
      var res = [];
      f.getBlob().getDataAsString('UTF-8').split('\n').forEach(function (l) {
        if (!l) return;
        try { res.push(JSON.parse(l)); } catch (e) { /* ligne illisible ignorée */ }
      });
      cache[i] = res;
      return res;
    },
    write: function (i, ops) {
      cache[i] = ops.slice();
      var txt = ops.map(function (o) { return JSON.stringify(o); }).join('\n') + '\n';
      var f = find(i);
      if (f) f.setContent(txt); else folder.createFile(name(i), txt, MimeType.PLAIN_TEXT);
    }
  };
}

/* ====================== Points d'entrée de l'application web ====================== */
function handle_(body) {
  var key = PropertiesService.getScriptProperties().getProperty('ACCESS_KEY');
  if (!key || body.key !== key) return { error: 'cle' };
  var lock = LockService.getScriptLock();            // un seul téléphone à la fois : l'ordre des opérations reste unique
  lock.waitLock(25000);
  try { return syncCore_(driveStore_(), body); } finally { lock.releaseLock(); }
}

function doPost(e) {
  var out;
  try { out = handle_(JSON.parse((e && e.postData && e.postData.contents) || '{}')); }
  catch (err) { out = { error: 'requete' }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput('Serveur Éclairages de sécurité actif.');
}

/* À exécuter UNE fois à la main : crée le dossier Drive et la clé d'accès, puis les affiche dans le journal d'exécution. */
function initialiser() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('FOLDER_ID')) props.setProperty('FOLDER_ID', DriveApp.createFolder('Eclairages securite - donnees').getId());
  if (!props.getProperty('ACCESS_KEY')) props.setProperty('ACCESS_KEY', Utilities.getUuid().replace(/-/g, '').slice(0, 16));
  Logger.log('CLE D\'ACCES (a saisir sur chaque telephone) : ' + props.getProperty('ACCESS_KEY'));
  Logger.log('Dossier des donnees : ' + DriveApp.getFolderById(props.getProperty('FOLDER_ID')).getUrl());
}
