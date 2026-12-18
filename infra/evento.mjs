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

/** @param {Request} request @returns {Promise<Response>} 204 si se contó */
export async function recibirEvento(request) {
  if (request.method !== 'POST') return salida(405, 'Solo se admite POST.');
  // Exigir JSON impide que un formulario o una página de otro sitio infle los conteos.
  const esJson = (request.headers.get('content-type') || '').toLowerCase().startsWith('application/json');
  const texto = await request.text();
  let tipo;
  try { if (esJson && texto.length <= 100) tipo = JSON.parse(texto)?.tipo; } catch { /* no es JSON */ }
  // Se compara con la lista: al registro nunca llega un texto escrito por otro.
  if (!TIPOS.includes(tipo)) return salida(400, 'Evento no válido.');
  console.log(JSON.stringify({ evento: 'clic', tipo }));
  return salida(204);
}
