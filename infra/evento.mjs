// Medición mínima: cuenta clics que importan, sin cookies, sin IP y sin abrir la base.
// La página avisa con navigator.sendBeacon('/api/evento', <JSON {"tipo":"whatsapp"}>) y aquí
// solo se escribe una línea en el registro. Cómo ver los conteos: README.md, "Cuántos clics".
// Lo usan lambda.mjs (AWS) y local.mjs.

// La misma lista que web/scripts/landing.js (contacto, Pase y redes).
export const TIPOS = ['whatsapp', 'llamar', 'llegar', 'reserva', 'resena', 'pase', 'instagram', 'tiktok', 'facebook'];

const salida = (status, error) =>
  new Response(error ? JSON.stringify({ error }) : null, {
    status,
    headers: { 'cache-control': 'no-store', ...(error && { 'content-type': 'application/json; charset=utf-8' }) },
  });

/** El sitio que mandó la petición: Origin, o el de Referer si el navegador no puso Origin. */
function origenDe(request) {
  const origin = request.headers.get('origin');
  if (origin) return origin;
  try { return new URL(request.headers.get('referer')).origin; } catch { return null; }
}

/**
 * @param {Request} request
 * @param {string[]} origenes los sitios que pueden contar (p. ej. ['https://voidarcadecy.com'])
 * @returns {Promise<Response>} 204 si se contó
 */
export async function recibirEvento(request, origenes) {
  if (request.method !== 'POST') return salida(405, 'Solo se admite POST.');
  // Solo cuenta lo que llega desde la página misma: sendBeacon manda Origin (es un POST). Así una
  // página de otro sitio no infla los conteos. Un script puede inventar Origin; eso lo frena el
  // tope de peticiones de la ruta (web.yaml).
  if (!origenes.includes(origenDe(request))) return salida(403, 'Origen no permitido.');
  // Exigir JSON impide que un formulario de otro sitio infle los conteos.
  const esJson = (request.headers.get('content-type') || '').toLowerCase().startsWith('application/json');
  const texto = await request.text();
  let tipo;
  try { if (esJson && texto.length <= 100) tipo = JSON.parse(texto)?.tipo; } catch { /* no es JSON */ }
  // Se compara con la lista: al registro nunca llega un texto escrito por otro.
  if (!TIPOS.includes(tipo)) return salida(400, 'Evento no válido.');
  console.log(JSON.stringify({ evento: 'clic', tipo }));
  return salida(204);
}
