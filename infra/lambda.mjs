// Entrada de la API en AWS: API Gateway (HTTP API, payload 2.0) -> api/worker.js, con la tabla
// de DynamoDB del entorno (DB_TABLA). Cada petición lee y escribe directo en la tabla.
import { timingSafeEqual } from 'node:crypto';
import { conRegistro } from '../api/mesa.js';
import worker from '../api/worker.js';
import { crearMesaDynamo } from './dynamo.mjs';
import { recibirEvento } from './evento.mjs';

const { DB_TABLA, ORIGEN_SECRETO, PROGRAM_START, PROGRAM_END, SETUP_KEY } = process.env;
// `cupos`: límites de la consulta pública, en la memoria de esta Lambda.
const mesa = crearMesaDynamo(DB_TABLA);
const cupos = new Map();

/** Corre la API. Las líneas de borrado solo se escriben si la respuesta salió bien y se borró algo. */
async function atender(peticion) {
  const avisos = [];
  const registro = conRegistro(mesa);
  const res = await worker.fetch(peticion, {
    PROGRAM_START, PROGRAM_END, SETUP_KEY, DB: { mesa: registro, cupos }, alGuardar: (aviso) => avisos.push(aviso),
  });
  if (res.ok && registro.escribio) for (const aviso of avisos) console.log(JSON.stringify(aviso));
  return res;
}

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

// Los clics solo cuentan si vienen de la página: del dominio propio o, en prueba (sin dominio), de la
// dirección con la que se abrió. Esa dirección la pone la función Ip de CloudFront (web.yaml) en
// x-host-visitante, encima de lo que mande el visitante.
function origenesClic(evento) {
  const host = evento.headers['x-host-visitante'];
  return host ? [...ORIGENES, `https://${host}`] : ORIGENES;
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
    const res = evento.rawPath === '/api/evento' ? await recibirEvento(peticion, origenesClic(evento)) : await atender(peticion);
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
