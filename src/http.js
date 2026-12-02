// Respuestas JSON y errores de la API. Todo error sale como
// { "error": "mensaje en español listo para mostrar" } con su código HTTP.

const CABECERAS_BASE = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
};

/** Error que el router convierte en respuesta { error } con `status`. */
export class HttpError extends Error {
  constructor(status, message, extra = undefined) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Respuesta JSON. `cookies` es una lista de valores para Set-Cookie. */
export function json(data, status = 200, cookies = []) {
  const headers = new Headers(CABECERAS_BASE);
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorJson(status, message, extra = undefined) {
  return json({ error: message, ...(extra || {}) }, status);
}

/** Lanza el rechazo de una regla ({ ok:false, status, error, ...extra }). */
export function exigir(resultado) {
  if (resultado.ok) return resultado;
  const { ok, status, error, ...extra } = resultado;
  throw new HttpError(status, error, Object.keys(extra).length ? extra : undefined);
}

/**
 * Lee el cuerpo JSON. Toda escritura exige Content-Type: application/json:
 * así un formulario de otro sitio no puede disparar acciones del staff.
 */
export async function leerJson(request) {
  const tipo = (request.headers.get('content-type') || '').toLowerCase();
  if (!tipo.startsWith('application/json')) {
    throw new HttpError(400, 'La petición debe enviarse como JSON (Content-Type: application/json).');
  }
  const texto = await request.text();
  if (!texto.trim()) return {};
  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    throw new HttpError(400, 'El cuerpo de la petición no es JSON válido.');
  }
  if (datos === null || typeof datos !== 'object' || Array.isArray(datos)) {
    throw new HttpError(400, 'El cuerpo de la petición debe ser un objeto JSON.');
  }
  return datos;
}

/** Id numérico positivo de la URL o 404. */
export function idDeRuta(valor, que = 'registro') {
  const n = Number(valor);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(404, `No encontramos ese ${que}.`);
  return n;
}
