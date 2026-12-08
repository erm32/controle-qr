/* Serveur central : journal d'opérations ordonné + fichiers statiques. Aucune dépendance. */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

function createServer(opts = {}) {
  const DATA = opts.dataDir || process.env.DATA_DIR || path.join(__dirname, 'data');
  const PUB = path.join(__dirname, 'public');
  fs.mkdirSync(DATA, { recursive: true });
  const keyFile = path.join(DATA, 'access-key.txt');
  let KEY = opts.key || process.env.ACCESS_KEY;
  if (!KEY) {
    if (fs.existsSync(keyFile)) KEY = fs.readFileSync(keyFile, 'utf8').trim();
    else { KEY = crypto.randomBytes(9).toString('base64url'); fs.writeFileSync(keyFile, KEY + '\n', { mode: 0o600 }); }
  }
  const logFile = path.join(DATA, 'ops.jsonl');
  const ops = [], ids = new Set();
  if (fs.existsSync(logFile)) fs.readFileSync(logFile, 'utf8').split('\n').forEach(l => {
    if (!l.trim()) return; try { const o = JSON.parse(l); ops.push(o); ids.add(o.id); } catch (e) { /* ligne corrompue ignorée */ }
  });
  const fd = fs.openSync(logFile, 'a');

  const okKey = k => { const a = Buffer.from(String(k || '')), b = Buffer.from(KEY); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  const validOp = o => o && typeof o.id === 'string' && o.id.length < 80 && typeof o.type === 'string' && o.type.length < 40 && o.d && typeof o.d === 'object';

  function handleSync(body) {
    const incoming = Array.isArray(body.ops) ? body.ops : [];
    const acked = []; const lines = [];
    for (const o of incoming.slice(0, 1000)) {
      if (!validOp(o)) continue;
      acked.push(o.id);
      if (ids.has(o.id)) continue;                       // idempotent : renvoi après coupure réseau
      const rec = { seq: ops.length + 1, id: o.id, agent: o.agent || null, ts: o.ts, day: o.day, type: o.type, d: o.d };
      ops.push(rec); ids.add(o.id); lines.push(JSON.stringify(rec));
    }
    if (lines.length) { fs.writeSync(fd, lines.join('\n') + '\n'); fs.fsyncSync(fd); }
    const cursor = Math.max(0, parseInt(body.cursor, 10) || 0);
    const LIMIT = 4000;
    return { acked, ops: ops.slice(cursor, cursor + LIMIT), more: ops.length > cursor + LIMIT, total: ops.length };
  }

  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      const cors = opts.corsOrigin || process.env.CORS_ORIGIN;      // utile si l'application est servie par GitHub Pages
      if (cors) { res.setHeader('Access-Control-Allow-Origin', cors); res.setHeader('Access-Control-Allow-Headers', 'content-type,x-key'); if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); } }
      const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (url.pathname === '/api/ping') return okKey(req.headers['x-key']) ? json(200, { ok: true, total: ops.length }) : json(401, { error: 'cle' });
      if (url.pathname === '/api/sync' && req.method === 'POST') {
        let size = 0; const chunks = [];
        req.on('data', c => { size += c.length; if (size > 8e6) { req.destroy(); } else chunks.push(c); });
        req.on('end', () => {
          let body;
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return json(400, { error: 'requete' }); }
          if (!okKey(body.key || req.headers['x-key'])) return json(401, { error: 'cle' });   // la clé voyage dans le corps (text/plain, sans pré-vérification CORS)
          try { json(200, handleSync(body)); } catch (e) { json(400, { error: 'requete' }); }
        });
        return;
      }
      res.writeHead(404); return res.end();
    }
    let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[\/\\])+/, '');
    if (p === '/' || p === path.sep) p = '/index.html';
    const file = path.join(PUB, p);
    if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Introuvable'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': p === '/sw.js' ? 'no-cache' : 'no-cache' });
      res.end(buf);
    });
  });
  server.accessKey = KEY; server.opsCount = () => ops.length;
  server.on('close', () => { try { fs.closeSync(fd); } catch (e) { /* déjà fermé */ } });
  return server;
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  const s = createServer();
  s.listen(port, () => {
    console.log('Serveur BAES démarré sur le port ' + port);
    console.log('Clé d\'accès à saisir une fois sur chaque téléphone : ' + s.accessKey);
  });
}
module.exports = { createServer };
