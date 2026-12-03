// Entrada de la API en AWS: API Gateway (HTTP API, payload 2.0) -> api/worker.js.
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { timingSafeEqual } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearInstancia } from './base.mjs';
import { recibirEvento } from './evento.mjs';

const s3 = new S3Client({});
const { DB_BUCKET: Bucket, ORIGEN_SECRETO, PROGRAM_START, PROGRAM_END, SETUP_KEY } = process.env;
const Key = 'pase.sqlite';

const almacen = {
  async leer(etag) {
    try {
      const r = await s3.send(new GetObjectCommand({ Bucket, Key, IfNoneMatch: etag || undefined }));
      return { etag: r.ETag, commit: r.Metadata?.commit, datos: await r.Body.transformToByteArray() };
    } catch (err) {
      if (err.$metadata?.httpStatusCode === 304) return { igual: true };
      if (err.name === 'NoSuchKey') return null; // primera vez: la base se crea sola
      throw err;
    }
  },
  async guardar(datos, etag, commit) {
    try {
      const r = await s3.send(
        new PutObjectCommand({
          Bucket, Key, Body: datos, Metadata: { commit }, ContentType: 'application/vnd.sqlite3',
          ...(etag ? { IfMatch: etag } : { IfNoneMatch: '*' }),
        }),
      );
      return r.ETag;
    } catch (err) {
      if ([409, 412].includes(err.$metadata?.httpStatusCode)) return null;
      throw err;
    }
  },
};

const atender = crearInstancia({
  almacen,
  archivo: join(tmpdir(), 'pase.sqlite'), // /tmp en la Lambda
  migraciones: join(import.meta.dirname, '../migrations'),
  env: { PROGRAM_START, PROGRAM_END, SETUP_KEY },
});

function secretoValido(valor) {
  const a = Buffer.from(String(valor || ''));
  const b = Buffer.from(ORIGEN_SECRETO || '');
  return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

// Puente: la página publicada en Cloudflare consulta la API pública desde otro dominio.
// Solo /api/pase/* y sin cookies: el panel del equipo nunca se abre a otros sitios.
const ORIGENES = ['https://voidarcadecy.com', 'https://www.voidarcadecy.com'];
function cors(evento) {
  const origen = evento.headers.origin;
  if (!evento.rawPath.startsWith('/api/pase/') || !ORIGENES.includes(origen)) return {};
  return {
    'access-control-allow-origin': origen,
    'access-control-allow-methods': 'GET, POST',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

const respuesta = (statusCode, error) => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify({ error }),
});

export async function handler(evento) {
  // Solo CloudFront conoce el secreto: nadie puede saltárselo e inventar su IP.
  if (!secretoValido(evento.headers['x-origen-secreto'])) return respuesta(401, 'No autorizado.');
  const permiso = cors(evento);
  const { method } = evento.requestContext.http;
  if (method === 'OPTIONS') return { statusCode: 204, headers: permiso };
  try {
    const headers = new Headers(evento.headers);
    if (evento.cookies?.length) headers.set('cookie', evento.cookies.join('; '));
    const conCuerpo = method !== 'GET' && method !== 'HEAD';
    const peticion = new Request(`https://pase.local${evento.rawPath}${evento.rawQueryString ? `?${evento.rawQueryString}` : ''}`, {
      method,
      headers,
      body: conCuerpo ? Buffer.from(evento.body || '', evento.isBase64Encoded ? 'base64' : 'utf8') : undefined,
    });
    // Los clics no pasan por la base.
    const res = evento.rawPath === '/api/evento' ? await recibirEvento(peticion) : await atender(peticion);
    const salida = Object.fromEntries([...res.headers].filter(([k]) => k !== 'set-cookie'));
    return {
      // CloudFront cambia los 403 por la página 404 (así responde S3 cuando falta un archivo).
      statusCode: res.status === 403 ? 422 : res.status,
      headers: { ...salida, ...permiso },
      cookies: res.headers.getSetCookie(),
      body: await res.text(),
    };
  } catch (err) {
    console.error('Error atendiendo la petición:', err);
    return respuesta(503, 'El sistema del Pase no respondió. Intenta de nuevo en un momento.');
  }
}
