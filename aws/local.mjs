// Servidor local de la versión AWS, sin AWS: la página + la API con varias "Lambdas"
// que comparten una base en memoria con las mismas reglas de S3 (If-Match).
//
//   node aws/local.mjs                          -> http://localhost:8788
//   PORT=8790 DEV_NOW=2026-12-01 SETUP_KEY=clave-smoke node aws/local.mjs   (para test/smoke.mjs)
//
// Guarda la base en .wrangler/aws-local.sqlite salvo que uses DEV_NOW (pruebas: solo memoria).
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { crearInstancia } from './base.mjs';

const RAIZ = new URL('..', import.meta.url).pathname.replace(/%20/g, ' ');
const PUBLICO = join(RAIZ, 'public');
const PUERTO = Number(process.env.PORT || 8788);
const DISCO = process.env.DEV_NOW ? null : join(RAIZ, '.wrangler', 'aws-local.sqlite');
const INSTANCIAS = Number(process.env.INSTANCIAS || 6);

let objeto = DISCO && existsSync(DISCO) ? { etag: 'v0', datos: readFileSync(DISCO) } : null;
let version = 0;
const pausa = () => new Promise((r) => setTimeout(r, Math.random() * 8)); // red simulada
const almacen = {
  async leer(etag) {
    await pausa();
    if (objeto && etag === objeto.etag) return { igual: true };
    return objeto && { ...objeto };
  },
  async guardar(datos, etag, commit) {
    await pausa();
    if ((objeto?.etag ?? null) !== etag) return null;
    objeto = { etag: `v${++version}`, datos, commit };
    if (DISCO) { mkdirSync(join(RAIZ, '.wrangler'), { recursive: true }); writeFileSync(DISCO, datos); }
    return objeto.etag;
  },
};

let { SETUP_KEY } = process.env;
if (!SETUP_KEY && existsSync(join(RAIZ, '.dev.vars'))) {
  SETUP_KEY = /^SETUP_KEY=(.*)$/m.exec(readFileSync(join(RAIZ, '.dev.vars'), 'utf8'))?.[1].trim();
}
const env = {
  SETUP_KEY,
  DEV_NOW: process.env.DEV_NOW,
  PROGRAM_START: process.env.PROGRAM_START || '2026-12-03',
  PROGRAM_END: process.env.PROGRAM_END || '2027-01-12',
};
const carpeta = mkdtempSync(join(tmpdir(), 'void-pase-'));
const libres = Array.from({ length: INSTANCIAS }, (_, i) =>
  crearInstancia({ almacen, env, archivo: join(carpeta, `${i}.sqlite`), migraciones: join(RAIZ, 'migrations') }));
const cola = [];
async function atender(req) {
  const inst = libres.pop() || (await new Promise((r) => cola.push(r)));
  try { return await inst(req); } finally {
    const sig = cola.shift();
    if (sig) sig(inst); else libres.unshift(inst);
  }
}

const TIPOS = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.xml': 'application/xml', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PUERTO}`);
    if (url.pathname.startsWith('/api/')) {
      const trozos = [];
      for await (const t of req) trozos.push(t);
      const r = await atender(new Request(url, {
        method: req.method, headers: req.headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(trozos),
      }));
      res.writeHead(r.status, { ...Object.fromEntries([...r.headers].filter(([k]) => k !== 'set-cookie')), 'set-cookie': r.headers.getSetCookie() });
      return res.end(await r.text());
    }
    if (/^\/docs\/menu-.*\.pdf$/.test(url.pathname)) { res.writeHead(302, { location: '/#menu' }); return res.end(); }
    let f = normalize(join(PUBLICO, decodeURIComponent(url.pathname)));
    if (f !== PUBLICO && !f.startsWith(PUBLICO + sep)) { res.writeHead(404); return res.end(); }
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    const esta = existsSync(f);
    if (!esta) f = join(PUBLICO, '404.html');
    res.writeHead(esta ? 200 : 404, { 'content-type': TIPOS[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(f));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(PUERTO, () => console.log(`Void Arcade (versión AWS, local): http://localhost:${PUERTO}`));
