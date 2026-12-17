/* Contrôle de l'éclairage de sécurité : application hors ligne. Les saisies sont gardées sur le téléphone puis envoyées en lot à Apps Script. */
(function () {
  'use strict';
  var CFG = window.CQR || {};
  var API = CFG.API || '';
  var MONTH = CFG.MONTHLY_DAYS || 30, YEAR = CFG.ANNUAL_DAYS || 365;
  var KEY = 'cqr.v1', SCHEMA = 2;
  var VERSION = 'v24 (accueil par sites, nouveau look)';
  var OKR = 'OK', BAD = 'À remplacer', SIG = 'Signalé en défaut';
  var DEFECTS = ['À remplacer', 'Batterie à changer', 'Défaut alimentation', 'Défaut télécommande', 'Signalé en défaut'];
  var DEFKEY = { BAD: 'À remplacer', BATT: 'Batterie à changer', ALIM: 'Défaut alimentation', TEL: 'Défaut télécommande' };
  var RESOL = { batterie: { from: 'Batterie à changer', label: 'Batterie changée', btn: 'Batterie changée' }, alim: { from: 'Défaut alimentation', label: 'Alimentation réparée', btn: 'Alim réparée' }, telecommande: { from: 'Défaut télécommande', label: 'Télécommande réparée', btn: 'Télécommande réparée' } , signal: { from: 'Signalé en défaut', label: 'Signalement levé (OK)', btn: 'Signalement levé (OK)' } };
  function isDef(e) { return DEFECTS.indexOf(e.res) !== -1; }

  /* ---------- Outils ---------- */
  var $ = function (s) { return document.querySelector(s); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function pad(n) { return ('0' + n).slice(-2); }
  function fmtDate(iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? '' : pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function hhmm(iso) { var d = new Date(iso); return isNaN(d) ? '' : pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function daysSince(iso) { if (!iso) return null; var t = Date.parse(iso); return isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / 864e5)); }
  function plural(n, a, b) { return n + ' ' + (n > 1 ? b : a); }
  function toast(t) { var el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('show'); }, 2200); }
  function iso(ts) { return new Date(ts).toISOString(); }
  function cmpNum(a, b) { return String(a).localeCompare(String(b), 'fr', { numeric: true }); }
  function etageKey(s) {
    s = String(s).trim().toLowerCase();
    if (/^(rdc|rez)/.test(s)) return 0;
    if (/^(ss|sous|-)/.test(s)) { var m0 = /\d+/.exec(s); return m0 ? -Number(m0[0]) : -1; }
    var m = /^\d+/.exec(s); return m ? Number(m[0]) : 1000;
  }
  function cmpEtage(a, b) { return etageKey(a) - etageKey(b) || cmpNum(a, b); }

  /* ---------- État conservé sur le téléphone ---------- */
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  var S = load();
  S.outbox = S.outbox || []; S.rejected = S.rejected || []; S.sticky = S.sticky || {};
  if (S.schema !== SCHEMA) {   // ancienne version (QR codes) : données incompatibles, on repart du serveur
    S.server = null;
    S.outbox = S.outbox.filter(function (op) { return !('qr' in op) && !('oldQr' in op); });
    S.schema = SCHEMA;
  }
  var storageWarned = false;
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) { if (!storageWarned) { storageWarned = true; toast('Stockage du téléphone plein ou bloqué'); } }
  }

  var SCR = 'sites', HDEPTH = 0, REPALL = false, M = null, VIEW = null, syncing = false, netFail = false, authMsg = '';
  var F = { q: '', zone: '', etat: '' };
  var TREE = {};
  function niv() { return S.me ? S.me.niv : ''; }
  function isN1() { return niv() === '1'; }

  /* ---------- Données affichées = dernières données du serveur + saisies en attente ---------- */
  function findE(d, id) { return d.byId[id] || null; }
  function pushHist(e, ts, text) {
    e.h = (e.h || []).concat([iso(ts).slice(0, 10) + ' | ' + text + ' | ' + (S.me ? S.me.nom : '')]).slice(-30);
  }
  function applyLocal(d, op) {
    var e, i;
    if (op.type === 'controle') {
      e = findE(d, op.eid); if (!e) return;
      var rs0 = isN1() ? SIG : (DEFECTS.indexOf(op.result) !== -1 ? op.result : OKR);
      if (isN1()) { if (!isDef(e)) { pushHist(e, op.ts, SIG); e.res = SIG; } return; }
      if (rs0 !== OKR) pushHist(e, op.ts, rs0);
      if (!e.dc || op.ts >= Date.parse(e.dc)) { e.dc = iso(op.ts); e.res = rs0; }
      if (op.comment && !isN1()) e.cq = op.comment;
    } else if (op.type === 'annulsig') {
      e = findE(d, op.eid);
      if (e && e.res === SIG) {
        var hh = e.h || [], hk = -1; hh.forEach(function (x, k) { if ((x.split(' | ')[1] || '') === SIG) hk = k; });
        if (hk >= 0) hh.splice(hk, 1);
        e.res = e.dc ? OKR : '';
      }
    } else if (op.type === 'resolution') {
      e = findE(d, op.eid); var rz = RESOL[op.kind];
      if (e && rz && e.res === rz.from) { pushHist(e, op.ts, rz.label); e.dc = iso(op.ts); e.res = OKR; if (op.comment) e.cq = op.comment; }
    } else if (op.type === 'commentaire') {
      e = findE(d, op.eid); if (e) e.cq = op.comment;
    } else if (op.type === 'creation') {
      e = { id: op.eid, site: op.site, bat: op.bat, etage: op.etage, ref: op.ref, lc: op.lc || '', type: op.mat, dc: '', res: '', dr: '', cq: '', zone: op.zone || '', h: [], tel: op.tel || '' };
      d.emp.push(e); d.byId[e.id] = e;
    } else if (op.type === 'remplacement') {
      e = findE(d, op.eid); if (!e) return;
      if (op.ref) e.ref = op.ref;
      if (op.mat) e.type = op.mat;
      e.dr = e.dc = iso(op.ts); e.res = OKR; e.cq = ''; e.h = [];
    } else if (op.type === 'modifier') {
      e = findE(d, op.eid); if (!e) return;
      e.site = op.site || e.site; e.bat = op.bat; e.etage = op.etage; e.ref = op.ref; e.lc = op.lc || ''; e.type = op.mat; e.zone = op.zone || '';
      if (op.tel !== undefined) e.tel = op.tel;
      if (op.reset) { e.dc = ''; e.res = ''; e.dr = ''; e.cq = ''; e.h = []; }
    } else if (op.type === 'zone') {
      e = findE(d, op.eid); if (e) e.zone = op.zone;
    } else if (op.type === 'zoneok') {
      d.emp.forEach(function (x) { if (x.site === op.site && x.zone === op.zone && !isDef(x)) { x.dc = iso(op.ts); x.res = OKR; } });
    } else if (op.type === 'telcreation') {
      if (!d.tel.some(function (t) { return t.nom.toLowerCase() === String(op.nom).toLowerCase(); })) d.tel.push({ nom: op.nom, site: op.site, dr: '', com: '' });
    } else if (op.type === 'telremp') {
      d.tel.forEach(function (t) { if (t.nom.toLowerCase() === String(op.nom).toLowerCase()) { t.dr = (op.date || today()) + 'T12:00:00.000Z'; t.com = op.comment || ''; } });
    } else if (op.type === 'mensuel' || op.type === 'annuel') {
      for (i = 0; i < d.sites.length; i++) if (d.sites[i].site === op.site) {
        var s = d.sites[i], k = op.type === 'mensuel' ? ['dm', 'mpar', 'mcom'] : ['da', 'apar', 'acom'];
        if (!s[k[0]] || op.ts >= Date.parse(s[k[0]])) { s[k[0]] = iso(op.ts); s[k[1]] = op.nom; s[k[2]] = op.comment || ''; }
      }
    }
  }

  function view() {
    if (VIEW) return VIEW;
    var d = S.server ? JSON.parse(JSON.stringify(S.server)) : { sites: [], emp: [], tel: [] };
    d.tel = d.tel || [];
    d.emp.forEach(function (e) { e.ref = e.ref || e.qr || ''; e.tel = e.tel || ''; });
    d.byId = {};
    d.emp.forEach(function (e) { d.byId[e.id] = e; });
    S.outbox.forEach(function (op) { try { applyLocal(d, op); } catch (e) {} });
    VIEW = d;
    return d;
  }
  function sig() { var d = view(); return JSON.stringify([d.sites, d.emp, d.tel, S.rejected.length]); }
  function sites() { return view().sites.map(function (s) { return s.site; }); }
  function curSite() { var l = sites(); return l.indexOf(S.site) !== -1 ? S.site : (l[0] || ''); }
  function siteObj(name) { return view().sites.filter(function (s) { return s.site === name; })[0] || {}; }
  function empOf(site) { return view().emp.filter(function (e) { return e.site === site; }); }
  function telsOf(site) { return view().tel.filter(function (t) { return t.site === site; }).sort(function (a, b) { return cmpNum(a.nom, b.nom); }); }
  function telObj(nom) { return view().tel.filter(function (t) { return t.nom === nom; })[0] || null; }
  function zonesOf(site) {
    var z = {}; empOf(site).forEach(function (e) { if (e.zone) z[e.zone] = 1; });
    return Object.keys(z).sort(function (a, b) { return a.localeCompare(b, 'fr'); });
  }
  function zoneCount(site, z) { return empOf(site).filter(function (e) { return e.zone === z; }).length; }
  function typesAll() {
    var z = {}; view().emp.forEach(function (e) { if (e.type) z[e.type] = 1; });
    return Object.keys(z).sort(function (a, b) { return a.localeCompare(b, 'fr'); });
  }
  function stateOf(e) {
    if (e.res === SIG) return { c: 'sig', t: 'Signalé' };
    if (isDef(e)) return { c: 'bad', t: e.res };
    if (!e.dc) return { c: 'none', t: 'Jamais contrôlé' };
    var d = daysSince(e.dc);
    if (d !== null && d > YEAR) return { c: 'warn', t: 'OK · ancien' };
    return { c: 'ok', t: 'OK' };
  }
  function pill(e) { var s = stateOf(e); return '<span class="pill ' + s.c + '">' + s.t + '</span>'; }
  function nom(e) { return e.ref || e.type || '—'; }
  function cmpRef(a, b) { return cmpNum(a.ref, b.ref); }

  /* ---------- File d'attente et envoi ---------- */
  function enqueue(op) {
    op.id = uid(); op.ts = op.ts || Date.now();
    S.outbox.push(op); VIEW = null; save(); render(); scheduleSync(2000);
  }
  var syncTimer = 0;
  function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(function () { sync(); }, ms); }

  function api(body) {
    return fetch(API, { method: 'POST', body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }

  function sync(manual) {
    if (syncing || !S.code) return Promise.resolve();
    if (!API || /COLLEZ/.test(API)) { authMsg = 'Adresse du serveur non renseignée (fichier config.js).'; render(); return Promise.resolve(); }
    syncing = true; renderHeader();
    var sent = S.outbox.slice(0, 150);
    return api({ code: S.code, ops: sent }).then(function (r) {
      syncing = false; netFail = false;
      if (!r.ok) {
        if (/incorrect/i.test(r.error)) { forget(); authMsg = 'Code refusé : ' + r.error; }
        else if (manual) toast(r.error);
        render(); return;
      }
      var res = {}; (r.results || []).forEach(function (x) { res[x.id] = x; });
      var keep = [];
      S.outbox.forEach(function (op) {
        var x = res[op.id];
        if (!x) keep.push(op);
        else if (!x.ok) S.rejected.push({ op: op, error: x.error, at: Date.now(), name: opName(op) });
      });
      var before = sig();
      S.outbox = keep; S.srv = r.ver || 0; S.server = r.data; S.me = r.me; S.last = r.now; VIEW = null; save();
      if (sig() !== before || !$('#view').innerHTML) render(); else renderHeader();   // pas de redessin inutile : un appui en cours ne se perd pas
      if (S.outbox.length) scheduleSync(500);
      else if (manual) toast('Synchronisé');
    }).catch(function () {
      syncing = false; netFail = true; renderHeader();
      if (manual) toast('Pas de réseau : les saisies restent sur ce téléphone');
    });
  }

  function forget() { S.code = ''; S.me = null; S.server = null; VIEW = null; M = null; SCR = 'sites'; ZN = null; REPALL = false; save(); }

  /* ---------- Connexion ---------- */
  function login(code) {
    if (!API || /COLLEZ/.test(API)) { authMsg = 'Adresse du serveur non renseignée (fichier config.js).'; return render(); }
    authMsg = ''; syncing = true; render();
    api({ code: code }).then(function (r) {
      syncing = false;
      if (!r.ok) { authMsg = r.error; return render(); }
      S.code = code; S.me = r.me; S.server = r.data; S.last = r.now; VIEW = null;
      SCR = 'sites'; ZN = null; REPALL = false; save(); render(); sync();
    }).catch(function () { syncing = false; authMsg = 'Connexion impossible : première connexion, il faut du réseau.'; render(); });
  }

  /* ---------- Rendu général ---------- */
  function render() {
    if (!S.code || !S.me) { renderHeader(); renderLogin(); return; }
    if (['sites', 'site', 'zones', 'tels', 'report', 'list'].indexOf(SCR) === -1) SCR = 'sites';
    if (SCR !== 'sites' && !view().sites.length) SCR = 'sites';
    renderHeader();
    var v = $('#view'), h = banners();
    if (SCR === 'sites') h += sitesView();
    else if (SCR === 'site') h += siteView();
    else if (SCR === 'zones') h += zonesView();
    else if (SCR === 'tels') h += telView();
    else if (SCR === 'list') h += listView();
    else if (SCR === 'report') h += reportView();
    var keepFocus = document.activeElement && document.activeElement.id;
    var keepVal = keepFocus ? document.activeElement.value : null;
    v.innerHTML = h;
    if (keepFocus && keepVal !== null && $('#' + keepFocus)) { var el = $('#' + keepFocus); try { el.focus(); if (el.setSelectionRange) el.setSelectionRange(keepVal.length, keepVal.length); } catch (e) {} }
    renderModal();
  }

  /* ---------- Navigation : Sites > un site > (Zones | Télécommandes | Rapport | Liste) ---------- */
  function go(scr, zn) {
    SCR = scr; ZN = zn || null; HDEPTH++;
    try { history.pushState({ scr: scr, zn: ZN, site: S.site, all: REPALL, d: HDEPTH }, ''); } catch (e) {}
    render(); window.scrollTo(0, 0);
  }
  function parentOf() {
    if (SCR === 'zones') {
      if (ZN && ZN.zone && ZN.bat !== undefined) return ['zones', { site: ZN.site, bat: ZN.bat }];
      if (ZN && ZN.bat !== undefined) return ['zones', null];
      return ['site', null];
    }
    if (SCR === 'report') return [REPALL ? 'sites' : 'site', null];
    if (SCR === 'tels' || SCR === 'list') return ['site', null];
    return ['sites', null];
  }
  function backBar() {
    var p = parentOf(), lab = p[0] === 'sites' ? 'Sites' : (p[0] === 'zones' ? (p[1] ? 'Bâtiment ' + (ZN.bat || '') : 'Bâtiments') : (curSite() || 'Site'));
    return '<div class="noprint"><button class="ghost" data-act="up">‹ ' + esc(lab) + '</button></div>';
  }
  window.addEventListener('popstate', function (e) {
    if (!S.me) return;
    var st = e.state || { scr: 'sites', zn: null, d: 0 };
    SCR = st.scr; ZN = st.zn || null; REPALL = !!st.all; HDEPTH = st.d || 0;
    if (st.site) S.site = st.site;
    M = null; render();
  });

  function renderHeader() {
    var h = '<div class="brand"><img class="logo" src="logo.png" alt="" width="36" height="36">Éclairage de sécurité</div>';
    if (S.me) {
      var n = S.outbox.length, b;
      if (syncing) b = ['pend', 'Synchronisation…'];
      else if (!navigator.onLine || netFail) b = ['off', 'Hors ligne' + (n ? ' · ' + n + ' en attente' : '')];
      else if (n) b = ['pend', n + ' en attente'];
      else b = ['ok', 'Synchronisé' + (S.last ? ' ' + hhmm(S.last) : '')];
      h += '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end">' +
        '<button class="chip sync ' + b[0] + '" data-act="sync">' + esc(b[1]) + '</button>' +
        '<span class="chip">' + esc(S.me.nom) + ' · ' + (niv() === 'admin' ? 'Admin' : 'Niveau ' + niv()) + '</span>' +
        '<button class="ghost" data-act="quit">Quitter</button></div>';
    }
    $('#hdr').innerHTML = h;
  }
  function banners() {
    var h = '';
    if (S.me && (S.srv || 0) < 19) h += '<div class="banner"><b>Le serveur Apps Script n’est pas à jour.</b> Certaines fonctions (signalement niveau 1…) se comportent comme avant. Collez le nouveau code (Code_a_copier.txt) puis « Déployer » → « Gérer les déploiements » → crayon → « Nouvelle version » → « Déployer ».</div>';
    if (S.rejected.length) h += '<div class="banner">' + plural(S.rejected.length, 'opération refusée', 'opérations refusées') + ' par le serveur. <button class="ghost" data-act="rej">Voir</button></div>';
    return h;
  }
  function siteSelect() { return ''; }   // le site se choisit dans l'écran « Sites »

  function renderLogin() {
    $('#view').innerHTML = '<div class="card" style="margin-top:24px"><h1>Connexion</h1><div class="muted" style="font-size:13px">Version ' + VERSION + '</div>' +
      '<p class="muted" style="margin:8px 0 0">Saisissez votre code personnel. Il reste mémorisé sur ce téléphone jusqu’à « Quitter » : l’application fonctionne ensuite sans réseau.</p>' +
      '<label class="lab" for="code">Code</label><input class="in" id="code" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false"' + (syncing ? ' disabled' : '') + '>' +
      (authMsg ? '<div class="err" role="alert">' + esc(authMsg) + '</div>' : '') +
      '<button class="btn" data-act="login"' + (syncing ? ' disabled' : '') + '>' + (syncing ? 'Vérification…' : 'Valider') + '</button></div>' +
      (S.outbox.length ? '<p class="muted" style="margin-top:12px">' + plural(S.outbox.length, 'saisie en attente', 'saisies en attente') + ' sur ce téléphone : elles seront envoyées après connexion.</p>' : '');
    $('#modal').hidden = true;
  }

  /* ---------- Compteurs et tableau de bord du site ---------- */
  function addDays(iso, n) { var d = new Date(iso); d.setDate(d.getDate() + n); return d.toISOString(); }
  function counter(title, iso, limit, by, com) {
    var d = daysSince(iso), cls, big, sub;
    if (d === null) { cls = 'bad'; big = 'Jamais'; sub = 'Aucun contrôle enregistré'; }
    else {
      cls = d > limit ? 'bad' : (d > limit * 0.8 ? 'warn' : 'ok');
      big = d > limit ? 'Retard de ' + plural(d - limit, 'jour', 'jours') : 'Reste ' + plural(limit - d, 'jour', 'jours');
      sub = 'Dernier contrôle : <b>' + fmtDate(iso) + '</b>' + (by ? ' par ' + esc(by) : '') + '<br>Prochain au plus tard le : <b>' + fmtDate(addDays(iso, limit)) + '</b>';
    }
    return '<div class="counter ' + cls + '"><div class="t">' + title + '</div><div class="n">' + big + '</div><div class="s">' + sub + '</div>' +
      (com ? '<div class="s">« ' + esc(com) + ' »</div>' : '') + '</div>';
  }

  function diagHtml(site) {
    var mine = (S.me && S.me.sites || []).join(', ') || '(aucun)';
    if (!site) return '<div class="card"><b>Aucun site associé à ce code.</b><p class="muted" style="margin:6px 0 0">Colonne « Sites » de votre ligne dans la feuille Utilisateurs : ' + esc(mine) + '. Elle doit reprendre exactement le nom d’un site de la feuille Sites (actif). Prévenez l’administrateur.</p></div>';
    return '<div class="card"><b>Aucun appareil enregistré pour le site « ' + esc(site) + ' ».</b><p class="muted" style="margin:6px 0 0">La colonne « Site » de la feuille Emplacements doit être exactement « ' + esc(site) + ' » (mêmes lettres, sans faute). Dernière synchronisation : ' + (S.last ? fmtDate(S.last) + ' ' + hhmm(S.last) : 'jamais') + '.</p></div>';
  }
  /* Écran d'accueil : les sites, du contrôle de niveau 2 (annuel) le plus urgent au plus lointain */
  function dueText(iso, limit, label) {
    var d = daysSince(iso);
    if (d === null) return label + ' : jamais contrôlé';
    return d > limit ? label + ' : en retard de ' + plural(d - limit, 'jour', 'jours') + ' (dernier le ' + fmtDate(iso) + ')'
                     : label + ' : reste ' + plural(limit - d, 'jour', 'jours') + ' (avant le ' + fmtDate(addDays(iso, limit)) + ')';
  }
  function dueCls(iso, limit) { var d = daysSince(iso); return d === null || d > limit ? 'bad' : (d > limit * 0.8 ? 'warn' : 'ok'); }
  function badge(iso, lim, cls) {
    var d = daysSince(iso), a, b;
    if (d === null) { a = 'Jamais'; b = 'contrôlé'; }
    else if (d > lim) { a = '+' + (d - lim) + ' j'; b = 'de retard'; }
    else { a = (lim - d) + ' j'; b = 'restants'; }
    return '<span class="badge b-' + cls + (a.length > 5 ? ' long' : '') + '"><b>' + a + '</b><small>' + b + '</small></span>';
  }
  function sitesView() {
    var n1 = isN1();
    var rows = view().sites.map(function (so) {
      var l = empOf(so.site);
      return { so: so, t: tally(l), late: n1 ? lateness(so.dm, MONTH) : lateness(so.da, YEAR) };
    }).sort(function (a, b) { return b.late - a.late || a.so.site.localeCompare(b.so.site, 'fr', { numeric: true }); });
    var h = '<h2 style="margin:4px 2px 4px">Sites</h2><p class="muted" style="margin:0 2px 12px">' + plural(rows.length, 'site', 'sites') + ' · ' +
      (n1 ? 'le contrôle mensuel le plus urgent en premier.' : 'le contrôle annuel (niveau 2) le plus urgent en premier.') + '</p>';
    if (!rows.length) return h + diagHtml('');
    h += '<div class="cards">' + rows.map(function (r) {
      var so = r.so, iso = n1 ? so.dm : so.da, lim = n1 ? MONTH : YEAR, main = n1 ? dueText(so.dm, MONTH, 'Mensuel') : dueText(so.da, YEAR, 'Annuel'), cls = dueCls(iso, lim);
      return '<button class="sitecardx st-' + cls + '" data-act="gosite" data-v="' + esc(so.site) + '">' + badge(iso, lim, cls) + '<span class="l"><span class="n">' + esc(so.site) + '</span><span class="s"><b>' + esc(main) + '</b></span>' +
        (n1 ? '' : '<span class="s">' + esc(dueText(so.dm, MONTH, 'Mensuel')) + '</span>') + '<span class="pl">' + pills(r.t) + '</span></span><span class="go">›</span></button>';
    }).join('') + '</div>';
    if (!n1) h += '<button class="btn sec" data-act="repall">Rapport de tous les sites</button>';
    return h;
  }

  /* Écran d'un site : compteurs, puis Zones, Télécommandes, Rapport */
  var ICONS = {
    zones: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    tels: '<rect x="7" y="2" width="10" height="20" rx="3"/><circle cx="12" cy="8" r="2"/><circle cx="12" cy="15" r="1.5"/>',
    report: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>'
  };
  function entryRow(scr, title, sub, right) {
    return '<button class="tilebtn" data-act="goscr" data-v="' + scr + '"><span class="ic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[scr] + '</svg></span><span class="tt"><span class="n">' + title + '</span><span class="s">' + sub + '</span>' + (right ? '<span class="pl">' + right + '</span>' : '') + '</span></button>';
  }
  function siteView() {
    var site = curSite(), so = siteObj(site), list = empOf(site), t = tally(list);
    var h = backBar() + '<h2 style="margin:4px 2px 10px">' + esc(site || 'Aucun site') + '</h2>';
    if (!list.length) h += diagHtml(site);
    if (!isN1()) {
      h += '<div class="two">' + counter('Annuel (niveau 2)', so.da, YEAR, so.apar, so.acom) + counter('Dernier mensuel', so.dm, MONTH, so.mpar, so.mcom) + '</div>';
    } else {
      h += counter('Dernier contrôle mensuel', so.dm, MONTH, so.mpar, so.mcom);
      h += '<button class="btn" data-act="monthly" style="margin-top:12px"' + (site ? '' : ' disabled') + '>✔ Contrôle mensuel fait</button>' +
        '<div class="card" style="margin-top:14px"><h3 style="margin:0 0 6px">Appareil en défaut ?</h3>' +
        '<label class="lab" for="sig" style="margin-top:0">Numéro de l’appareil (plusieurs possibles : 12, 15, 27)</label>' +
        '<input class="in" id="sig" inputmode="text" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" value="' + esc(SIGTXT) + '">' +
        (SIGMSG ? '<div class="err" role="alert">' + SIGMSG + '</div>' : '') +
        '<button class="btn bad" data-act="sig"' + (site ? '' : ' disabled') + '>⚠ Signaler en défaut</button></div>';
      var sg = list.filter(function (e) { return e.res === SIG; }).sort(cmpRef);
      h += '<div class="group">Appareils signalés (' + sg.length + ') — touchez pour annuler une erreur</div>';
      h += sg.length ? '<div class="card" style="display:flex;flex-wrap:wrap;gap:8px">' + sg.map(function (e) { return '<button class="pill sig rf" data-act="emp" data-v="' + esc(e.id) + '" style="font-size:18px;cursor:pointer">' + esc(nom(e)) + '</button>'; }).join('') + '</div>' : '<div class="card muted">Aucun appareil signalé.</div>';
    }
    var zs = zonesOf(site), nt = telsOf(site).length;
    h += '<div class="group">Ce site</div><div class="tilegrid">' + entryRow('zones', 'Zones', plural(zs.length, 'zone', 'zones') + ' · ' + plural(t.n, 'bloc', 'blocs'), pills(t));
    if (!isN1()) h += entryRow('tels', 'Télécommandes', plural(nt, 'télécommande', 'télécommandes')) + entryRow('report', 'Rapport', 'Imprimer / PDF, export tableur') + entryRow('list', 'Liste des blocs', 'Recherche, ajout d’un bloc');
    h += '</div>';
    if (!isN1()) h += '<div class="stickycta"><button class="btn" data-act="annual"' + (site ? '' : ' disabled') + '>Contrôle annuel terminé</button></div>';
    return h;
  }

  function rowHtml(e) {
    return '<button class="item' + (e.res === SIG ? ' sigc' : (isDef(e) ? ' def' : '')) + '" data-act="emp" data-v="' + esc(e.id) + '"><span class="l"><span class="n rf">' + esc(nom(e)) + '</span><br><span class="s">' +
      esc(e.type) + (e.zone ? ' · zone ' + esc(e.zone) : '') + (e.tel ? ' · télécommande ' + esc(e.tel) : '') +
      (e.cq ? '<br>« ' + esc(e.cq) + ' »' : '') + '</span></span>' + pill(e) + '</button>';
  }

  /* ---------- Tableau de bord général ---------- */
  function ind(iso, limit) {
    var d = daysSince(iso);
    if (d === null) return '<span class="pill bad">Jamais</span>';
    var c = d > limit ? 'bad' : (d > limit * 0.8 ? 'warn' : 'ok');
    return '<span class="pill ' + c + '">' + (d === 0 ? 'Aujourd’hui' : 'il y a ' + d + ' j') + '</span> <span class="muted" style="font-size:13px">' + fmtDate(iso) + '</span>';
  }
  function lateness(iso, limit) { var d = daysSince(iso); return d === null ? 1e9 : d - limit; }

  /* ---------- Zones ---------- */
  var ZN = null, REPFULL = false, SIGTXT = '', SIGMSG = '';
  function tally(list) { var o = { n: list.length, ok: 0, bad: 0, none: 0 }; list.forEach(function (e) { if (isDef(e)) o.bad++; else if (!e.dc) o.none++; else o.ok++; }); return o; }
  function pbar(o) { var n = o.n || 1; return '<span class="pbar"><i style="width:' + (100 * o.ok / n) + '%;background:var(--ok)"></i><i style="width:' + (100 * o.bad / n) + '%;background:var(--bad)"></i></span>'; }
  function pills(o) { return '<span class="pill ok">' + o.ok + ' OK</span> <span class="pill bad">' + o.bad + ' en défaut</span> <span class="pill none">' + o.none + ' à contrôler</span>'; }
  function zonesView() {
    if (ZN && ZN.zone) return zoneDetail();
    var site = curSite(), list = empOf(site), h = backBar();
    if (ZN && ZN.bat !== undefined) {
      var inB = list.filter(function (e) { return e.bat === ZN.bat; }), z = {};
      inB.forEach(function (e) { (z[e.zone || ''] || (z[e.zone || ''] = [])).push(e); });
      var names = Object.keys(z).filter(Boolean).sort(function (a, b) { return a.localeCompare(b, 'fr', { numeric: true }); });
      h += '<h2 style="margin:0 2px 4px">Bâtiment ' + esc(ZN.bat) + '</h2><p class="muted" style="margin:0 2px 10px">Touchez une zone pour voir ses blocs et la valider d’un coup.</p>';
      if (!names.length) h += '<div class="card muted">Aucune zone dans ce bâtiment.</div>';
      h += '<div class="list">' + names.map(function (n) {
        var o = tally(z[n]);
        return '<button class="item' + (o.bad ? ' def' : '') + '" data-act="zopen" data-v="' + esc(n) + '"><span class="l"><span class="n">' + esc(n) + '</span><br><span class="s">' + plural(o.n, 'bloc', 'blocs') + '</span>' + pbar(o) + '</span><span style="text-align:right">' + pills(o) + '</span></button>';
      }).join('') + '</div>';
      if (z['']) h += '<p class="muted" style="margin:12px 2px">' + plural(z[''].length, 'bloc sans zone', 'blocs sans zone') + ' dans ce bâtiment (voir « Liste des blocs » sur l’écran du site).</p>';
      return h;
    }
    var bats = {};
    list.forEach(function (e) { (bats[e.bat] || (bats[e.bat] = [])).push(e); });
    h += '<p class="muted" style="margin:2px 2px 10px">Choisissez un bâtiment pour voir ses zones.</p>';
    if (!list.length) h += diagHtml(site);
    h += '<div class="list">' + Object.keys(bats).sort(cmpNum).map(function (b) {
      var o = tally(bats[b]), nz = {}; bats[b].forEach(function (e) { if (e.zone) nz[e.zone] = 1; });
      return '<button class="item' + (o.bad ? ' def' : '') + '" data-act="bopen" data-v="' + esc(b) + '"><span class="l"><span class="n">Bâtiment ' + esc(b) + '</span><br><span class="s">' + plural(Object.keys(nz).length, 'zone', 'zones') + ' · ' + plural(o.n, 'bloc', 'blocs') + '</span>' + pbar(o) + '</span><span style="text-align:right">' + pills(o) + '</span></button>';
    }).join('') +
    '</div>';
    return h;
  }
  function zoneDetail() {
    var l = empOf(ZN.site).filter(function (e) { return e.zone === ZN.zone; }).sort(cmpRef);
    var bad = l.filter(isDef).length, ok = l.filter(function (e) { return !isDef(e) && e.dc; }).length, none = l.length - bad - ok, todo = l.length - bad;
    var h = backBar() + '<h2 style="margin:0 2px 4px">Zone « ' + esc(ZN.zone) + ' »</h2>' +
      '<p class="muted" style="margin:0 2px 10px">' + esc(ZN.site) + ' · ' + plural(l.length, 'bloc', 'blocs') + '</p>' +
      '<div class="stats"><div class="stat"><b>' + l.length + '</b><span>Blocs</span></div><div class="stat"><b style="color:var(--ok)">' + ok + '</b><span>OK</span></div>' +
      '<div class="stat"><b style="color:var(--bad)">' + bad + '</b><span>Non conformes</span></div><div class="stat"><b>' + none + '</b><span>À contrôler</span></div></div>' +
      (isN1() ? '<p class="muted" style="margin:0 2px 8px">Touchez ⚠ ou le numéro d’un appareil pour le signaler en défaut.</p>' : '<button class="btn ok" data-act="zoneok" data-v="' + esc(ZN.zone) + '"' + (todo ? '' : ' disabled') + '>OK pour toute la zone' + (bad ? ' (sauf ' + bad + ' non conforme' + (bad > 1 ? 's' : '') + ')' : '') + '</button>') +
      (isN1() ? '' : '<button class="btn sm sec" data-act="newzone" style="margin:10px 0 0">+ Ajouter un bloc dans cette zone</button>') +
      '<div class="tiles">' + l.map(function (e) {
        var c = e.res === SIG ? 'sig' : (isDef(e) ? 'bad' : (e.dc ? 'ok' : 'none'));
        return '<div class="tile ' + c + '" role="button" tabindex="0" data-act="emp" data-v="' + esc(e.id) + '" title="' + esc(isDef(e) ? e.res : (e.dc ? 'OK' : 'À contrôler')) + '"><div class="tn"><b class="q">' + esc(nom(e)) + '</b>' + (isDef(e) ? '' : '<small class="ts">' + (e.dc ? '✔ OK' : '○ À contrôler') + '</small>') + (isDef(e) ? '<small class="td">' + esc(e.res === SIG ? 'Signalé, à qualifier' : e.res) + '</small>' : '') + '</div>' +
          '<div class="tact"><button class="btn bad" data-act="maint" data-v="' + esc(e.id) + '" aria-label="' + (isN1() ? 'Signaler en défaut' : 'Maintenance à faire') + '">⚠</button>' + (isN1() ? '' : '<button class="btn ok" data-act="ack" data-v="' + esc(e.id) + '" aria-label="' + (isDef(e) ? 'Acquitter' : 'Contrôle OK') + '">✔</button>') + '</div></div>';
      }).join('') + '</div>';
    return h;
  }

  /* ---------- Liste : arborescence site > bâtiment > étage > blocs ---------- */
  function listView() {
    var site = curSite(), list = empOf(site), zs = zonesOf(site);
    var q = F.q.trim().toLowerCase(), filtering = !!(q || F.zone || F.etat);
    var items = list.filter(function (e) {
      if (F.zone === '__none' ? e.zone : (F.zone && e.zone !== F.zone)) return false;
      if (F.etat === 'bad' && !isDef(e)) return false;
      if (F.etat === 'none' && (e.dc || isDef(e))) return false;
      if (F.etat === 'ok' && (isDef(e) || !e.dc)) return false;
      return !q || [e.ref, e.lc, e.bat, e.etage, e.type, e.zone, e.tel, e.cq].join(' ').toLowerCase().indexOf(q) !== -1;
    });
    var h = backBar() + '<div class="bar"><input class="in" id="fq" type="search" placeholder="Rechercher…" value="' + esc(F.q) + '">' +
      '<select class="in" data-act="fzone" aria-label="Zone"><option value="">Toutes les zones</option><option value="__none"' + (F.zone === '__none' ? ' selected' : '') + '>Sans zone</option>' +
      zs.map(function (z) { return '<option' + (F.zone === z ? ' selected' : '') + '>' + esc(z) + '</option>'; }).join('') + '</select>' +
      '<select class="in" data-act="fetat" aria-label="État"><option value="">Tous les états</option>' +
      [['ok', 'OK'], ['bad', 'En défaut'], ['none', 'Jamais contrôlés']].map(function (o) { return '<option value="' + o[0] + '"' + (F.etat === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>';
    if (!isN1()) h += '<button class="btn sm" data-act="newbloc" style="margin:0 0 10px"' + (site ? '' : ' disabled') + '>+ Ajouter un bloc</button>';
    h += '<div class="treehead"><span class="tsite">' + esc(site || 'Aucun site') + '</span><span class="muted"> · total ' + cnt(items) + '</span></div>';
    if (!items.length) return h + '<div class="card muted">Aucun bloc.' + (isN1() ? '' : ' Utilisez « Ajouter un bloc ».') + '</div>';
    var bats = {};
    items.forEach(function (e) { var b = bats[e.bat] || (bats[e.bat] = {}); (b[e.etage] || (b[e.etage] = [])).push(e); });
    function cnt(arr) { var o = tally(arr); return plural(o.n, 'bloc', 'blocs') + ' · ' + o.ok + ' OK' + (o.bad ? ' · <b class="rd">' + o.bad + ' en défaut</b>' : '') + (o.none ? ' · ' + o.none + ' à contrôler' : ''); }
    Object.keys(bats).sort(cmpNum).forEach(function (bat) {
      var all = []; Object.keys(bats[bat]).forEach(function (et) { all = all.concat(bats[bat][et]); });
      var kb = 'b|' + bat;
      h += '<details class="tb" data-k="' + esc(kb) + '"' + (filtering || TREE[kb] !== false ? ' open' : '') + '><summary><span class="tn">Bâtiment ' + esc(bat) + '</span><span class="tc">' + cnt(all) + '</span></summary>';
      Object.keys(bats[bat]).sort(cmpEtage).forEach(function (et) {
        var arr = bats[bat][et].sort(cmpRef), ke = 'e|' + bat + '|' + et;
        h += '<details class="te" data-k="' + esc(ke) + '"' + (filtering || TREE[ke] !== false ? ' open' : '') + '><summary><span class="tn">Étage ' + esc(et) + '</span><span class="tc">' + cnt(arr) + '</span></summary>' +
          '<div class="list">' + arr.map(rowHtml).join('') + '</div>' +
          (isN1() ? '' : '<button class="ghost" data-act="newin" data-bat="' + esc(bat) + '" data-etage="' + esc(et) + '">+ ajouter un bloc à cet étage</button>') + '</details>';
      });
      h += '</details>';
    });
    return h;
  }

  /* ---------- Télécommandes ---------- */
  function telView() {
    var site = curSite(), l = telsOf(site), emps = empOf(site);
    var h = backBar() + '<h2 style="margin:4px 2px 4px">Télécommandes · ' + esc(site) + '</h2>' +
      '<p class="muted" style="margin:0 2px 10px">Une télécommande appartient à un seul site et peut commander plusieurs blocs.</p>' +
      '<button class="btn sm" data-act="telnew" style="margin:0 0 10px"' + (site ? '' : ' disabled') + '>+ Nouvelle télécommande</button>';
    var sans = emps.filter(function (e) { return !e.tel; }).length;
    if (!l.length) return h + '<div class="card muted">Aucune télécommande sur ce site.</div>';
    h += '<div class="list">' + l.map(function (t) {
      var bl = emps.filter(function (e) { return e.tel === t.nom; }).sort(cmpRef);
      var late = daysSince(t.dr);
      return '<div class="item" style="align-items:flex-start"><span class="l"><span class="n rf">' + esc(t.nom) + '</span><br>' +
        '<span class="s">' + plural(bl.length, 'bloc', 'blocs') + (bl.length ? ' : ' + esc(bl.map(function (e) { return e.ref; }).join(', ')) : '') + '</span><br>' +
        '<span class="s">Dernier remplacement : <b>' + (t.dr ? fmtDate(t.dr) : 'non renseigné') + '</b>' + (late !== null ? ' (il y a ' + plural(late, 'jour', 'jours') + ')' : '') + '</span>' +
        (t.com ? '<br><span class="s">« ' + esc(t.com) + ' »</span>' : '') + '</span>' +
        '<span style="display:flex;flex-direction:column;gap:6px"><button class="btn sm sec" data-act="telremp" data-v="' + esc(t.nom) + '">Remplacée…</button><button class="btn sm sec" data-act="telzones" data-v="' + esc(t.nom) + '">Affecter à des zones…</button></span></div>';
    }).join('') + '</div>';
    if (sans) h += '<p class="muted" style="margin:12px 2px">' + plural(sans, 'bloc sans télécommande', 'blocs sans télécommande') + '.</p>';
    return h;
  }

  /* ---------- Rapport ---------- */
  function lastRepair(e) {
    var labs = Object.keys(RESOL).map(function (k) { return RESOL[k].label; }), last = '';
    (e.h || []).forEach(function (x) { if (labs.indexOf(x.split(' | ')[1] || '') !== -1) last = x; });
    if (!last) return '';
    var p = last.split(' | '); return fmtDate(p[0]) + ' ' + (p[1] || '');
  }
  function histText(e, full) {
    if (!full) return lastRepair(e);
    return histVisible(e).map(function (x) { var p = x.split(' | '); return fmtDate(p[0]) + ' ' + (p[1] || '') + (p[2] ? ' (' + p[2] + ')' : ''); }).join(' ; ');
  }
  function etatText(e) { return isDef(e) ? e.res : (!e.dc ? 'Jamais contrôlé' : (daysSince(e.dc) > YEAR ? 'OK (ancien)' : 'OK')); }
  function telText(e) { var t = e.tel && telObj(e.tel); return e.tel ? e.tel + (t && t.dr ? ' (remplacée le ' + fmtDate(t.dr) + ')' : '') : ''; }
  function cmpTree(a, b) { return cmpNum(a.bat, b.bat) || cmpEtage(a.etage, b.etage) || cmpRef(a, b); }

  function reportView() {
    var all = REPALL, site = curSite(), h = backBar(), now = new Date();
    var head = '<div class="bar noprint"><button class="btn sm" data-act="print">Imprimer / PDF</button><button class="btn sm sec" data-act="csv">Exporter (tableur)</button>' + (all ? '' : '<label class="chk"><input type="checkbox" data-act="repfull"' + (REPFULL ? ' checked' : '') + '> Historique complet</label>') + '</div>';
    var meta = 'Édité le ' + fmtDate(now.toISOString()) + ' à ' + hhmm(now.toISOString()) + ' · données synchronisées le ' + (S.last ? fmtDate(S.last) + ' à ' + hhmm(S.last) : 'jamais') +
      (S.outbox.length ? ' · ' + plural(S.outbox.length, 'saisie en attente d’envoi', 'saisies en attente d’envoi') + ' (comprises)' : '');
    if (all) {
      var rows = view().sites.map(function (s) {
        var l = empOf(s.site), bad = l.filter(isDef).length, none = l.filter(function (e) { return !e.dc && !isDef(e); }).length;
        var lr = l.map(function (e) { return e.dr; }).filter(Boolean).sort().pop();
        return '<tr><td>' + esc(s.site) + '</td><td>' + l.length + '</td><td>' + (l.length - bad - none) + '</td><td>' + bad + '</td><td>' + none + '</td><td>' + (fmtDate(s.dm) || '—') + '</td><td>' + (fmtDate(s.da) || '—') + '</td><td>' + (fmtDate(lr) || '—') + '</td></tr>';
      }).join('');
      return h + head + '<div class="card rep"><h1>Tableau de bord : tous les sites</h1><div class="meta">' + meta + '</div><div class="tablewrap"><table><thead><tr><th>Site</th><th>Blocs</th><th>OK</th><th>En défaut</th><th>Jamais contrôlés</th><th>Dernier mensuel</th><th>Dernier annuel</th><th>Dernier remplacement</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
    }
    var so = siteObj(site), l = empOf(site).sort(cmpTree);
    var bad = l.filter(isDef).length, none = l.filter(function (e) { return !e.dc && !isDef(e); }).length;
    var tr = l.map(function (e) {
      return '<tr' + (e.res === SIG ? ' class="sigc"' : (isDef(e) ? ' class="def"' : '')) + '><td>' + esc(e.bat) + '</td><td>' + esc(e.etage) + '</td><td class="rf">' + esc(e.ref) + '</td><td>' + esc(e.zone) + '</td><td>' + esc(e.type) + '</td><td>' + esc(telText(e)) + '</td><td>' +
        (fmtDate(e.dc) || '—') + '</td><td>' + esc(etatText(e)) + '</td><td class="nc">' + (isDef(e) ? esc(e.res) : '') + '</td><td>' + (fmtDate(e.dr) || '—') + '</td><td>' + esc(e.cq) + '</td><td>' + esc(histText(e, REPFULL)) + '</td></tr>';
    }).join('');
    var tt = telsOf(site).map(function (t) {
      return '<tr><td class="rf">' + esc(t.nom) + '</td><td>' + l.filter(function (e) { return e.tel === t.nom; }).length + '</td><td>' + (fmtDate(t.dr) || '—') + '</td><td>' + esc(t.com) + '</td></tr>';
    }).join('');
    return h + head + '<div class="card rep"><h1>' + esc(site) + '</h1><div class="meta">' + meta + '</div>' +
      '<p>Contrôle mensuel : <b>' + (fmtDate(so.dm) || 'jamais') + '</b>' + (so.mpar ? ' par ' + esc(so.mpar) : '') + ' · Contrôle annuel : <b>' + (fmtDate(so.da) || 'jamais') + '</b>' + (so.apar ? ' par ' + esc(so.apar) : '') +
      '<br>' + plural(l.length, 'bloc', 'blocs') + ' · ' + (l.length - bad - none) + ' OK · <b>' + bad + ' en défaut</b> · ' + none + ' jamais contrôlés</p>' + defBreak(l) +
      '<div class="tablewrap"><table><thead><tr><th>Bâtiment</th><th>Étage</th><th>Réf bloc</th><th>Zone</th><th>Type</th><th>Télécommande</th><th>Dernier contrôle</th><th>État</th><th>Non-conformité</th><th>Dernier remplacement</th><th>Commentaire</th><th>' + (REPFULL ? 'Historique complet' : 'Dernier défaut réparé') + '</th></tr></thead><tbody>' + tr + '</tbody></table></div>' +
      (tt ? '<h3 style="margin:16px 0 6px">Télécommandes</h3><div class="tablewrap"><table><thead><tr><th>Télécommande</th><th>Blocs</th><th>Dernier remplacement</th><th>Commentaire</th></tr></thead><tbody>' + tt + '</tbody></table></div>' : '') + '</div>';
  }

  function defBreak(l) {
    var c = {}; l.forEach(function (e) { if (isDef(e)) c[e.res] = (c[e.res] || 0) + 1; });
    var k = Object.keys(c); if (!k.length) return '';
    return '<p>' + k.map(function (x) { return esc(x) + ' : <b>' + c[x] + '</b>'; }).join(' · ') + '</p>';
  }
  function exportCsv() {
    var site = curSite(), all = REPALL;
    var cols = ['Site', 'Bâtiment', 'Étage', 'Réf bloc', 'Zone', 'Type', 'Télécommande', 'Remplacement télécommande', 'Dernier contrôle', 'État', 'Non-conformité', 'Dernier remplacement', 'Commentaire', 'Commentaire de lieu', 'Dernier défaut réparé'];
    var lines = [cols.join(';')];
    (all ? view().emp : empOf(site)).slice().sort(function (a, b) { return a.site.localeCompare(b.site, 'fr') || cmpTree(a, b); }).forEach(function (e) {
      var t = e.tel && telObj(e.tel);
      lines.push([e.site, e.bat, e.etage, e.ref, e.zone, e.type, e.tel, t ? fmtDate(t.dr) : '', fmtDate(e.dc), etatText(e), isDef(e) ? e.res : '', fmtDate(e.dr), e.cq, e.lc, histText(e, false)].map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"'; }).join(';'));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'controle-' + (all ? 'tous-sites' : site.replace(/[^\w-]+/g, '_')) + '-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---------- Fenêtres du bas ---------- */
  var shownM = null;
  function openModal(m) { M = m; renderModal(true); }
  function closeModal() { M = null; renderModal(); }

  function lnm(k, v) { return '<div class="ln"><span class="k">' + k + '</span><span class="v">' + (v ? esc(v) : '&nbsp;') + '</span></div>'; }
  function empInfo(e) {
    var st = stateOf(e), t = e.tel && telObj(e.tel);
    return '<h2 class="rfbig">' + esc(nom(e)) + '</h2>' +
      '<div class="fiche">' + lnm('Site', e.site) + lnm('Bâtiment', e.bat) + lnm('Étage', e.etage) + lnm('Type', e.type) +
      lnm('Zone', e.zone ? e.zone + ' (' + plural(zoneCount(e.site, e.zone), 'bloc', 'blocs') + ')' : '') +
      lnm('Télécommande', e.tel ? e.tel + (t && t.dr ? ' · remplacée le ' + fmtDate(t.dr) : '') : '') + lnm('Commentaire de lieu', e.lc) + '</div>' +
      '<div style="margin-top:8px"><span class="pill ' + st.c + '">' + st.t + '</span> <span class="muted" style="font-size:14px">' + (e.dc ? 'contrôlé le ' + fmtDate(e.dc) : '') + (e.dr ? ' · remplacé le ' + fmtDate(e.dr) : '') + '</span></div>' + histHtml(e);
  }
  function resolBtns(e) {
    var k = Object.keys(RESOL).filter(function (k) { return RESOL[k].from === e.res; })[0];
    return k ? '<button class="btn ok" data-act="resol" data-v="' + k + '">✔ ' + RESOL[k].btn + '</button>' : '<p class="muted" style="margin:10px 0 0">Ce bloc est à remplacer : le statut reste jusqu’au remplacement (bouton ci-dessous).</p>';
  }
  // Historique affiché : un défaut corrigé disparaît, seule la réparation reste.
  function histVisible(e) {
    var lst = (e.h || []).slice();
    Object.keys(RESOL).forEach(function (k) {
      var r = RESOL[k];
      for (var i = 0; i < lst.length; i++) {
        if ((lst[i].split(' | ')[1] || '') !== r.label) continue;
        for (var j = i - 1; j >= 0; j--) if ((lst[j].split(' | ')[1] || '') === r.from) { lst.splice(j, 1); i--; break; }
      }
    });
    return lst;
  }
  function histHtml(e) {
    var hv = histVisible(e);
    if (!hv.length) return '';
    return '<div class="group" style="padding:12px 0 4px">Historique depuis le dernier remplacement</div><ul style="margin:0;padding-left:18px;font-size:14px">' + hv.map(function (x) {
      var p = x.split(' | '); return '<li>' + esc(fmtDate(p[0])) + ' : ' + esc(p[1] || '') + (p[2] ? ' <span class="muted">(' + esc(p[2]) + ')</span>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function defBtns(e) {
    return Object.keys(DEFKEY).filter(function (k) { return DEFKEY[k] !== e.res; }).map(function (k) {
      return '<button class="btn bad" data-act="ctl" data-v="' + k + '" style="font-size:16px">' + DEFKEY[k] + '</button>';
    }).join('');
  }

  // Zone et télécommande : listes propres au site choisi
  function szFields(site, zoneCur, telCur) {
    var zs = zonesOf(site), ts = telsOf(site);
    return '<label class="lab" for="m-zone">Zone</label><select class="in" id="m-zone" data-act="zonesel"><option value="">— aucune —</option>' +
      zs.map(function (z) { return '<option value="' + esc(z) + '"' + (z === zoneCur ? ' selected' : '') + '>' + esc(z) + ' (' + zoneCount(site, z) + ')</option>'; }).join('') + '<option value="__new">+ Nouvelle zone…</option></select>' +
      '<input class="in" id="m-zone-new" placeholder="Nom de la nouvelle zone" maxlength="60" style="margin-top:8px" hidden>' +
      '<label class="lab" for="m-tel">Télécommande</label><select class="in" id="m-tel" data-act="telsel"><option value="">— aucune —</option>' +
      ts.map(function (t) { return '<option value="' + esc(t.nom) + '"' + (t.nom === telCur ? ' selected' : '') + '>' + esc(t.nom) + '</option>'; }).join('') + '<option value="__new">+ Nouvelle télécommande…</option></select>' +
      '<input class="in" id="m-tel-new" placeholder="Nom de la nouvelle télécommande" maxlength="60" style="margin-top:8px" hidden>';
  }
  function readZone() {
    var s = $('#m-zone'); if (!s) return '';
    return s.value === '__new' ? ($('#m-zone-new').value || '').trim() : s.value;
  }
  // Télécommande choisie : { name, create } ou { err }
  function readTel(site) {
    var s = $('#m-tel'); if (!s) return { name: '' };
    if (s.value !== '__new') return { name: s.value };
    var n = ($('#m-tel-new').value || '').trim();
    if (!n) return { err: 'Saisissez le nom de la nouvelle télécommande.' };
    var ex = view().tel.filter(function (t) { return t.nom.toLowerCase() === n.toLowerCase(); })[0];
    if (ex) return ex.site === site ? { name: ex.nom } : { err: 'La télécommande « ' + ex.nom + ' » existe déjà sur le site ' + ex.site + '.' };
    return { name: n, create: true };
  }
  function refTaken(site, ref, exceptId) {
    var k = ref.toLowerCase();
    return empOf(site).some(function (e) { return e.id !== exceptId && e.ref.toLowerCase() === k; });
  }
  function fiche(e, mode) {
    var st = S.sticky, sl = sites(), site = e ? e.site : (sl.indexOf(M.site || st.site) !== -1 ? (M.site || st.site) : curSite());
    var bat = e ? e.bat : (M.bat || st.bat || ''), etage = e ? e.etage : (M.etage || st.etage || '');
    return '<label class="lab" for="m-site">Site</label><select class="in" id="m-site" data-act="msite">' + sl.map(function (s) { return '<option' + (s === site ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select>' +
      '<div class="row2"><div><label class="lab" for="m-bat">Bâtiment</label><input class="in" id="m-bat" maxlength="60" value="' + esc(bat) + '"></div>' +
      '<div><label class="lab" for="m-etage">Étage</label><input class="in" id="m-etage" maxlength="20" value="' + esc(etage) + '"></div></div>' +
      '<label class="lab" for="m-ref">Réf bloc</label><input class="in" id="m-ref" maxlength="60" value="' + esc(e ? e.ref : '') + '" placeholder="Ex. B12">' +
      '<label class="lab" for="m-mat">Type de matériel</label><input class="in" id="m-mat" list="types" maxlength="60" value="' + esc(e ? e.type : (M.mat || st.mat || '')) + '"><datalist id="types">' + typesAll().map(function (t) { return '<option value="' + esc(t) + '">'; }).join('') + '</datalist>' +
      '<label class="lab" for="m-lc">Commentaire de lieu</label><input class="in" id="m-lc" maxlength="300" value="' + esc(e ? e.lc : '') + '" placeholder="Ex. hall, couloir nord…">' +
      '<div id="m-sz">' + szFields(site, e ? e.zone : (M.zone !== undefined ? M.zone : (st.zone || '')), e ? e.tel : (M.tel || '')) + '</div>';
  }

  function renderModal(force) {
    var el = $('#modal');
    if (!M || !S.me) { shownM = null; el.hidden = true; el.innerHTML = ''; return; }
    if (!force && shownM === M && !el.hidden) return;   // ne pas reconstruire une fenêtre ouverte (texte saisi, boutons)
    shownM = M;
    var d = view(), h = '', e = M.id ? d.byId[M.id] : null;
    if (M.k === 'ctl' && e) {
      h = empInfo(e) + '<label class="lab" for="m-com">Commentaire</label><textarea class="in" id="m-com" rows="2" maxlength="300" placeholder="Facultatif">' + esc(e.cq) + '</textarea>' +
        (isDef(e) ? resolBtns(e) : '<button class="btn ok" data-act="ctl" data-v="OK">OK</button>') +
        '<div class="group" style="padding:12px 0 0">Signaler un défaut</div><div class="defs">' + defBtns(e) + '</div>' +
        '<div class="row2"><button class="btn sec" data-act="repl">Remplacer le bloc</button><button class="btn sec" data-act="edit">Modifier la fiche</button></div>' +
        '<button class="btn sec" data-act="close">Fermer</button>';
    } else if (M.k === 'maint' && e) {
      h = '<h2 class="rfbig">' + esc(nom(e)) + '</h2><p style="font-size:18px;margin:0 0 4px"><b>Opération de maintenance à faire</b> : choisissez dans la liste.</p>' +
        (isDef(e) ? '<p class="muted" style="margin:4px 0 0">Statut actuel : ' + esc(e.res) + (e.res === SIG ? ' (par le niveau 1) : précisez le problème ci-dessous, ou levez le signalement avec le bouton vert.' : '.') + '</p>' : '') +
        '<label class="lab" for="m-com">Commentaire</label><input class="in" id="m-com" maxlength="300" placeholder="Facultatif" value="' + esc(e.cq) + '">' +
        '<div class="defs" style="margin-top:12px">' + defBtns(e) + '</div><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'ack' && e) {
      var rk = Object.keys(RESOL).filter(function (k) { return RESOL[k].from === e.res; })[0];
      h = '<h2 class="rfbig">' + esc(nom(e)) + '</h2>';
      if (rk) h += '<p style="font-size:18px">Confirmez-vous : <b>' + RESOL[rk].label + '</b> ? Le bloc repasse « OK » à la date d’aujourd’hui et l’opération reste dans l’historique.</p>' +
        '<label class="lab" for="m-com">Commentaire</label><input class="in" id="m-com" maxlength="300" placeholder="Facultatif">' +
        '<button class="btn ok" data-act="resol" data-v="' + rk + '">Oui, ' + RESOL[rk].label.toLowerCase() + '</button><button class="btn sec" data-act="close">Annuler</button>';
      else if (isDef(e)) h += '<p style="font-size:18px">Ce bloc est <b>à remplacer</b> : ce statut ne se lève que par un remplacement.</p><button class="btn" data-act="repl">Remplacer le bloc</button><button class="btn sec" data-act="close">Annuler</button>';
      else h += '<p style="font-size:18px">Confirmez-vous un <b>nouveau contrôle OK</b> à la date d’aujourd’hui (' + fmtDate(new Date().toISOString()) + ') ?</p>' + (e.dc ? '<p class="muted" style="margin:0">Dernier contrôle : ' + fmtDate(e.dc) + '.</p>' : '') +
        '<label class="lab" for="m-com">Commentaire</label><input class="in" id="m-com" maxlength="300" placeholder="Facultatif" value="' + esc(e.cq) + '">' +
        '<button class="btn ok" data-act="ctl" data-v="OK">Oui, contrôle OK</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'sigone' && e) {
      h = '<h2 class="rfbig">' + esc(nom(e)) + '</h2><div class="muted">' + esc(e.bat) + ' · étage ' + esc(e.etage) + (e.zone ? ' · zone ' + esc(e.zone) : '') + '</div>' +
        (e.res === SIG ? '<p style="font-size:18px">Cet appareil est signalé en défaut. Signalé par erreur ?</p><button class="btn" data-act="annsig" data-v="' + esc(e.id) + '">Annuler le signalement</button><button class="btn sec" data-act="close">Fermer</button>' :
        isDef(e) ? '<p style="font-size:18px">Cet appareil est déjà en défaut : la maintenance s’en occupe.</p><button class="btn sec" data-act="close">Fermer</button>' :
        '<p style="font-size:18px">Signaler cet appareil en défaut ?</p><button class="btn bad" data-act="sigok" data-v="' + esc(e.id) + '">⚠ Oui, signaler en défaut</button><button class="btn sec" data-act="close">Annuler</button>');
    } else if (M.k === 'defect' && e) {
      h = empInfo(e) + (isDef(e) ? '<p class="muted" style="margin:10px 0 0">Déjà signalé : ' + esc(e.res) + '.</p>' : '') +
        '<div class="group" style="padding:12px 0 0">Signaler un défaut</div><div class="defs">' + defBtns(e) + '</div><button class="btn sec" data-act="close">Fermer</button>';
    } else if (M.k === 'new') {
      h = '<h2>Ajouter un bloc</h2>' + fiche(null) + '<div class="err" id="m-err" role="alert"></div>' +
        '<button class="btn" data-act="newgo">Créer</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'edit' && e) {
      h = '<h2>Modifier la fiche</h2>' + fiche(e) +
        '<label style="display:flex;gap:10px;align-items:center;margin-top:14px"><input type="checkbox" id="m-reset" style="width:22px;height:22px"> Réemploi : autre matériel ou autre endroit, remettre le contrôle à zéro</label>' +
        '<div class="err" id="m-err" role="alert"></div><button class="btn" data-act="editgo">Enregistrer</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'repl' && e) {
      h = '<h2>Remplacer le bloc</h2><div class="muted">Actuellement : ' + esc(nom(e)) + ' · ' + esc(e.type) + '</div>' +
        '<label class="lab" for="m-ref">Réf du nouveau bloc</label><input class="in" id="m-ref" maxlength="60" value="' + esc(e.ref) + '">' +
        '<label class="lab" for="m-mat">Type du nouveau matériel</label><input class="in" id="m-mat" list="types" maxlength="60" value="' + esc(e.type) + '"><datalist id="types">' + typesAll().map(function (t) { return '<option value="' + esc(t) + '">'; }).join('') + '</datalist>' +
        '<p class="muted" style="margin:10px 0 0">Le bâtiment, l’étage, la zone et la télécommande sont conservés. L’état passe à « OK » à la date du jour et l’historique repart à zéro.</p>' +
        '<div class="err" id="m-err" role="alert"></div><button class="btn" data-act="replgo">Confirmer le remplacement</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'telzones') {
      var zl = zonesOf(M.site);
      h = '<h2>Affecter ' + esc(M.nom) + ' à des zones</h2><div class="muted">' + esc(M.site) + '</div>' +
        '<p style="margin:10px 0 0">Cochez les zones : tous leurs blocs seront commandés par cette télécommande.</p>' +
        (zl.length ? zl.map(function (z, k) {
          var bl = empOf(M.site).filter(function (x) { return x.zone === z; }), ja = bl.filter(function (x) { return x.tel === M.nom; }).length, aut = bl.filter(function (x) { return x.tel && x.tel !== M.nom; }).length;
          return '<label style="display:flex;gap:10px;align-items:center;margin-top:12px;font-size:17px"><input type="checkbox" class="zchk" data-z="' + esc(z) + '" style="width:24px;height:24px"> <span><b>' + esc(z) + '</b> · ' + plural(bl.length, 'bloc', 'blocs') +
            (ja ? '<br><span class="muted" style="font-size:14px">' + ja + ' déjà sur ' + esc(M.nom) + '</span>' : '') + (aut ? '<br><span class="muted" style="font-size:14px">' + plural(aut, 'bloc quitte', 'blocs quittent') + ' une autre télécommande</span>' : '') + '</span></label>';
        }).join('') : '<div class="card muted" style="margin-top:10px">Aucune zone définie sur ce site.</div>') +
        '<div class="err" id="m-err" role="alert"></div><button class="btn" data-act="telzgo">Affecter</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'telnew') {
      h = '<h2>Nouvelle télécommande</h2><div class="muted">' + esc(M.site) + '</div>' +
        '<label class="lab" for="m-nom">Nom / numéro</label><input class="in" id="m-nom" maxlength="60" placeholder="Ex. TC-01">' +
        '<div class="err" id="m-err" role="alert"></div><button class="btn" data-act="telnewgo">Créer</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'telremp') {
      var t = telObj(M.nom) || {};
      h = '<h2>Télécommande « ' + esc(M.nom) + ' » remplacée</h2><div class="muted">Dernier remplacement enregistré : ' + (t.dr ? fmtDate(t.dr) : 'aucun') + '</div>' +
        '<label class="lab" for="m-date">Date du remplacement</label><input class="in" id="m-date" type="date" value="' + today() + '" max="' + today() + '">' +
        '<label class="lab" for="m-com">Commentaire</label><input class="in" id="m-com" maxlength="200" placeholder="Facultatif">' +
        '<div class="err" id="m-err" role="alert"></div><button class="btn" data-act="telrempgo">Enregistrer</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'monthly' || M.k === 'annual') {
      var mo = M.k === 'monthly';
      h = '<h2>' + (mo ? 'Contrôle mensuel fait' : 'Contrôle annuel terminé') + '</h2><div class="muted">' + esc(M.site) + '</div>' +
        '<label class="lab" for="m-nom">Votre nom</label><input class="in" id="m-nom" maxlength="60" autocomplete="name" value="' + esc(S.nom || S.me.nom) + '">' +
        (mo ? '' : (function () { var ns = empOf(M.site).filter(function (x) { return x.res === SIG; }).length; return ns ? '<p style="margin:10px 0 0;font-size:16px"><b>' + plural(ns, 'appareil signalé', 'appareils signalés') + '</b> par le niveau 1 à acquitter (bouton vert dans Zones).</p>' : ''; })()) +
        (mo ? '' : '<label class="lab" for="m-date">Date du contrôle</label><input class="in" type="date" id="m-date" value="' + today() + '" max="' + today() + '">') +
        '<label class="lab" for="m-com">Commentaire</label><textarea class="in" id="m-com" rows="3" maxlength="300" placeholder="Facultatif"></textarea><div class="err" id="m-err" role="alert"></div>' +
        '<button class="btn" data-act="mago">Valider</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'zoneok') {
      var l = empOf(M.site).filter(function (x) { return x.zone === M.zone; }), bad = l.filter(isDef).length, okn = l.length - bad;
      h = '<h2>Valider la zone « ' + esc(M.zone) + ' »</h2><p style="font-size:18px">Voulez-vous valider les <b>' + plural(okn, 'bloc', 'blocs') + '</b> de la zone « OK » à la date d’aujourd’hui' +
        (bad ? ', <b>sauf ' + plural(bad, 'bloc', 'blocs') + '</b> en défaut (' + plural(bad, 'garde', 'gardent') + ' leur statut : à remplacer, batterie, alimentation ou télécommande)' : '') + ' ?</p>' +
        '<p class="muted" style="margin:0">La zone compte ' + plural(l.length, 'bloc', 'blocs') + ' au total.</p>' +
        '<label class="lab" for="m-com">Commentaire</label><input class="in" id="m-com" maxlength="200" placeholder="Facultatif">' +
        '<button class="btn ok" data-act="zogo"' + (okn ? '' : ' disabled') + '>Oui, valider ' + plural(okn, 'bloc', 'blocs') + '</button><button class="btn sec" data-act="close">Annuler</button>';
    } else if (M.k === 'rej') {
      h = '<h2>Opérations refusées</h2><p class="muted">Le serveur a refusé ces opérations. Elles ne seront pas renvoyées.</p><div class="list">' + S.rejected.map(function (r) {
        return '<div class="item"><span class="l"><span class="n">' + esc(r.name || opName(r.op)) + '</span><br><span class="s">' + esc(r.error) + '</span></span></div>';
      }).join('') + '</div><button class="btn" data-act="rejclear">Effacer la liste</button><button class="btn sec" data-act="close">Fermer</button>';
    } else if (M.k === 'quit') {
      h = '<h2>Quitter ?</h2><p>' + plural(S.outbox.length, 'saisie n’est pas encore envoyée', 'saisies ne sont pas encore envoyées') + '. Elles restent sur ce téléphone et partiront à la prochaine connexion, mais seront enregistrées sous le nom du prochain utilisateur.</p>' +
        '<button class="btn sec" data-act="sync">Envoyer maintenant</button><button class="btn bad" data-act="quitgo">Quitter quand même</button><button class="btn sec" data-act="close">Rester</button>';
    } else if (M.k === 'msg') {
      h = '<h2>' + esc(M.t) + '</h2><p>' + esc(M.m) + '</p><button class="btn" data-act="close">Fermer</button>';
    } else { M = null; shownM = null; el.hidden = true; return; }
    el.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + h + '</div>';
    el.hidden = false;
  }
  function opName(op) {
    var n = { controle: 'Contrôle', commentaire: 'Commentaire', creation: 'Création', remplacement: 'Remplacement', zone: 'Changement de zone', resolution: 'Acquittement', annulsig: 'Annulation de signalement', modifier: 'Modification de fiche', zoneok: 'OK de zone', mensuel: 'Contrôle mensuel', annuel: 'Contrôle annuel', telcreation: 'Nouvelle télécommande', telremp: 'Remplacement de télécommande' }[op.type] || op.type;
    var e = op.eid && S.server && S.server.emp.filter(function (x) { return x.id === op.eid; })[0];
    return n + ' ' + (op.ref || (e && (e.ref || e.qr)) || op.nom || op.site || '') + ' (' + fmtDate(iso(op.ts)) + ')';
  }

  /* ---------- Actions ---------- */
  function val(id) { var e = $('#' + id); return e ? e.value.trim() : ''; }
  function setErr(t) { var e = $('#m-err'); if (e) e.textContent = t; if (t) toast(t); }

  // Valide le formulaire de fiche ; renvoie null (erreur affichée) ou les champs
  function readFiche(exceptId) {
    var f = { site: val('m-site'), bat: val('m-bat'), etage: val('m-etage'), ref: val('m-ref'), lc: val('m-lc'), mat: val('m-mat'), zone: readZone() };
    if (!f.site || !f.ref || !f.bat || !f.etage || !f.mat) { setErr('Réf bloc, bâtiment, étage et type sont obligatoires.'); return null; }
    if ($('#m-zone') && $('#m-zone').value === '__new' && !f.zone) { setErr('Saisissez le nom de la nouvelle zone.'); return null; }
    if (refTaken(f.site, f.ref, exceptId)) { setErr('La réf « ' + f.ref + ' » existe déjà sur ce site.'); return null; }
    var t = readTel(f.site);
    if (t.err) { setErr(t.err); return null; }
    f.tel = t.name; f.telCreate = !!t.create;
    return f;
  }

  var ACT = {
    login: function () { login(val('code')); },
    sync: function () { if (M && M.k === 'quit') M = null; sync(true); renderModal(); },
    quit: function () { if (S.outbox.length) openModal({ k: 'quit' }); else { forget(); render(); } },
    quitgo: function () { forget(); M = null; render(); },
    bopen: function (el) { go('zones', { site: curSite(), bat: el.getAttribute('data-v') }); },
    zopen: function (el) { go('zones', { site: curSite(), bat: ZN ? ZN.bat : '', zone: el.getAttribute('data-v') }); },
    up: function () { var p = parentOf(); if (HDEPTH > 0) { try { history.back(); return; } catch (e) {} } SCR = p[0]; ZN = p[1]; render(); window.scrollTo(0, 0); },
    goscr: function (el) { go(el.getAttribute('data-v'), null); },
    repall: function () { REPALL = true; go('report', null); },
    sig: function () {
      var site = curSite(), toks = SIGTXT.split(/[\s,;]+/).filter(Boolean), list = empOf(site), n = 0, unk = [], dup = [];
      SIGMSG = '';
      if (!toks.length) { SIGMSG = 'Saisissez au moins un numéro.'; return render(); }
      toks.forEach(function (t) {
        var e = list.filter(function (x) { return String(x.ref).toLowerCase() === t.toLowerCase(); })[0];
        if (!e) unk.push(t); else if (isDef(e)) dup.push(e.ref); else { enqueue({ type: 'controle', eid: e.id, result: SIG }); n++; }
      });
      SIGTXT = unk.join(', ');
      var m = [];
      if (unk.length) m.push('Numéro inconnu sur ce site : ' + esc(unk.join(', ')) + '.');
      if (dup.length) m.push('Déjà signalé : ' + esc(dup.join(', ')) + '.');
      SIGMSG = m.join(' ');
      if (n) toast(plural(n, 'appareil signalé', 'appareils signalés'));
      render();
    },
    repfull: function (el) { REPFULL = el.checked; render(); },
    gosite: function (el) { S.site = el.getAttribute('data-v'); REPALL = false; save(); go('site', null); },
    fzone: function (el) { F.zone = el.value; render(); },
    fetat: function (el) { F.etat = el.value; render(); },
    emp: function (el) { openModal({ k: isN1() ? 'sigone' : 'ctl', id: el.getAttribute('data-v') }); },
    annsig: function (el) { var e = view().byId[el.getAttribute('data-v')]; if (!e) return closeModal(); var label = nom(e); closeModal(); enqueue({ type: 'annulsig', eid: e.id }); toast('Signalement annulé : ' + label); },
    sigok: function (el) { var e = view().byId[el.getAttribute('data-v')]; if (!e) return closeModal(); var label = nom(e); closeModal(); enqueue({ type: 'controle', eid: e.id, result: SIG }); toast('Signalé en défaut : ' + label); },
    close: function () { closeModal(); },
    maint: function (el) { openModal({ k: isN1() ? 'sigone' : 'maint', id: el.getAttribute('data-v') }); },
    ack: function (el) { openModal({ k: 'ack', id: el.getAttribute('data-v') }); },
    ctl: function (el) {
      var e = view().byId[M.id], k = el.getAttribute('data-v'), res = k === 'OK' ? OKR : DEFKEY[k];
      var op = { type: 'controle', eid: e.id, result: res };
      if (!isN1()) op.comment = val('m-com');
      var label = nom(e); closeModal(); enqueue(op); toast(res + ' : ' + label);
    },
    resol: function (el) {
      var e = view().byId[M.id], k = el.getAttribute('data-v'), op = { type: 'resolution', eid: e.id, kind: k, comment: val('m-com') };
      var label = nom(e); closeModal(); enqueue(op); toast(RESOL[k].label + ' : ' + label);
    },
    zonesel: function (el) { var n = $('#m-zone-new'); if (n) { n.hidden = el.value !== '__new'; if (!n.hidden) n.focus(); } },
    telsel: function (el) { var n = $('#m-tel-new'); if (n) { n.hidden = el.value !== '__new'; if (!n.hidden) n.focus(); } },
    msite: function (el) {   // le site change : zones et télécommandes proposées changent aussi
      var box = $('#m-sz'); if (box) box.innerHTML = szFields(el.value, '', '');
    },
    newzone: function () {
      var l = empOf(ZN.site).filter(function (e) { return e.zone === ZN.zone; });
      function top(k, pref) { var c = {}, best = '', n = 0; l.forEach(function (e) { var v = e[k]; if (!v) return; c[v] = (c[v] || 0) + (pref && pref(e) ? 2 : 1); if (c[v] > n) { n = c[v]; best = v; } }); return best; }
      var inB = function (e) { return e.bat === ZN.bat; };
      openModal({ k: 'new', site: ZN.site, bat: ZN.bat || top('bat'), etage: top('etage', inB), zone: ZN.zone, tel: top('tel', inB), mat: top('type', inB) });
    },
    newbloc: function () { openModal({ k: 'new' }); },
    newin: function (el) { openModal({ k: 'new', site: curSite(), bat: el.getAttribute('data-bat'), etage: el.getAttribute('data-etage') }); },
    newgo: function () {
      var f = readFiche(''); if (!f) return;
      S.sticky = { site: f.site, bat: f.bat, etage: f.etage, mat: f.mat, zone: f.zone }; S.site = f.site;
      closeModal();
      if (f.telCreate) enqueue({ type: 'telcreation', nom: f.tel, site: f.site });
      enqueue({ type: 'creation', eid: 'E-' + uid(), site: f.site, bat: f.bat, etage: f.etage, ref: f.ref, lc: f.lc, mat: f.mat, zone: f.zone, tel: f.tel });
      toast('Bloc créé : ' + f.ref);
    },
    edit: function () { openModal({ k: 'edit', id: M.id }); },
    editgo: function () {
      var e = view().byId[M.id], f = readFiche(e.id); if (!f) return;
      var rs = $('#m-reset') && $('#m-reset').checked;
      closeModal();
      if (f.telCreate) enqueue({ type: 'telcreation', nom: f.tel, site: f.site });
      enqueue({ type: 'modifier', eid: e.id, site: f.site, bat: f.bat, etage: f.etage, ref: f.ref, lc: f.lc, mat: f.mat, zone: f.zone, tel: f.tel, reset: !!rs });
      toast('Fiche modifiée : ' + f.ref);
    },
    repl: function () { openModal({ k: 'repl', id: M.id }); },
    replgo: function () {
      var e = view().byId[M.id], ref = val('m-ref'), mat = val('m-mat');
      if (!ref || !mat) return setErr('Réf et type sont obligatoires.');
      if (ref.toLowerCase() !== e.ref.toLowerCase() && refTaken(e.site, ref, e.id)) return setErr('La réf « ' + ref + ' » existe déjà sur ce site.');
      closeModal(); enqueue({ type: 'remplacement', eid: e.id, ref: ref, mat: mat }); toast('Remplacé : ' + ref);
    },
    telnew: function () { openModal({ k: 'telnew', site: curSite() }); },
    telnewgo: function () {
      var n = val('m-nom'); if (!n) return setErr('Saisissez un nom.');
      var ex = view().tel.filter(function (t) { return t.nom.toLowerCase() === n.toLowerCase(); })[0];
      if (ex) return setErr(ex.site === M.site ? 'Cette télécommande existe déjà.' : 'Cette télécommande existe déjà sur le site ' + ex.site + '.');
      var site = M.site; closeModal(); enqueue({ type: 'telcreation', nom: n, site: site }); toast('Télécommande créée : ' + n);
    },
    telzones: function (el) { openModal({ k: 'telzones', nom: el.getAttribute('data-v'), site: curSite() }); },
    telzgo: function () {
      var zs = Array.prototype.slice.call(document.querySelectorAll('.zchk')).filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-z'); });
      if (!zs.length) return setErr('Cochez au moins une zone.');
      var nom0 = M.nom, site = M.site, todo = empOf(site).filter(function (e) { return zs.indexOf(e.zone) !== -1 && e.tel !== nom0; });
      closeModal();
      todo.forEach(function (e) { enqueue({ type: 'modifier', eid: e.id, site: e.site, bat: e.bat, etage: e.etage, ref: e.ref, lc: e.lc, mat: e.type, zone: e.zone, tel: nom0, reset: false }); });
      toast(todo.length ? plural(todo.length, 'bloc affecté', 'blocs affectés') + ' à ' + nom0 : 'Rien à changer : déjà affectés.');
    },
    telremp: function (el) { openModal({ k: 'telremp', nom: el.getAttribute('data-v') }); },
    telrempgo: function () {
      var dt = val('m-date'); if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return setErr('Indiquez la date.');
      var op = { type: 'telremp', nom: M.nom, date: dt, comment: val('m-com') }; closeModal(); enqueue(op); toast('Remplacement enregistré : ' + op.nom);
    },
    monthly: function () { openModal({ k: 'monthly', site: curSite() }); },
    annual: function () { openModal({ k: 'annual', site: curSite() }); },
    mago: function () {
      var nom = val('m-nom'); if (nom.length < 2) return setErr('Indiquez votre nom.');
      var op = { type: M.k === 'monthly' ? 'mensuel' : 'annuel', site: M.site, nom: nom, comment: val('m-com') };
      if (M.k === 'annual') {
        var dv = val('m-date'); if (!dv) return setErr('Indiquez la date du contrôle.');
        if (dv > today()) return setErr('La date ne peut pas être dans le futur.');
        if (dv !== today()) op.ts = new Date(dv + 'T12:00:00').getTime();
      }
      var mo2 = M.k === 'monthly'; S.nom = nom; closeModal(); enqueue(op); toast(mo2 ? 'Contrôle mensuel enregistré' : 'Contrôle annuel enregistré');
    },
    zoneok: function (el) { openModal({ k: 'zoneok', site: curSite(), zone: el.getAttribute('data-v') }); },
    zogo: function () {
      var op = { type: 'zoneok', site: M.site, zone: M.zone, comment: val('m-com') }; closeModal(); enqueue(op); toast('Zone validée : ' + op.zone);
    },
    rej: function () { openModal({ k: 'rej' }); },
    rejclear: function () { S.rejected = []; save(); closeModal(); render(); },
    print: function () { window.print(); },
    csv: exportCsv
  };

  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
    if (el.disabled) return;
    var f = ACT[el.getAttribute('data-act')]; if (f) f(el);
  });
  document.addEventListener('change', function (e) {
    var el = e.target, a = el.getAttribute && el.getAttribute('data-act');
    if (a && (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type === 'checkbox')) && ACT[a]) ACT[a](el);
  });
  document.addEventListener('input', function (e) { if (e.target.id === 'fq') { F.q = e.target.value; render(); } else if (e.target.id === 'sig') SIGTXT = e.target.value; });
  document.addEventListener('toggle', function (e) { var t = e.target, k = t.getAttribute && t.getAttribute('data-k'); if (k) TREE[k] = t.open; }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'code') ACT.login();
    else if (e.target.id === 'sig') ACT.sig();
    else if (e.target.classList && e.target.classList.contains('tile')) ACT.emp(e.target);
  });

  window.addEventListener('online', function () { netFail = false; renderHeader(); sync(); });
  window.addEventListener('offline', function () { renderHeader(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && S.me) { renderHeader(); sync(); } });
  setInterval(function () { if (S.me && navigator.onLine) { if (S.outbox.length || Date.now() - Date.parse(S.last || 0) > 600000) sync(); } }, 60000);

  /* ---------- Démarrage ---------- */
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  try { history.replaceState({ scr: 'sites', zn: null, d: 0 }, ''); } catch (e) {}
  save();
  render();
  if (S.code && S.me) sync();
  window.__cqr = { S: function () { return S; }, view: view, sync: sync };
})();
