// robots.txt: todos pueden leer el sitio, también los buscadores y modelos de IA.
// Van con nombre propio para que quede claro que es a propósito.
// /staff/ no se bloquea aquí: su noindex la saca de Google, y para verlo el buscador debe poder leerla.
import { negocio } from '../data/negocio';

const bots = [
  '*',
  // OpenAI (ChatGPT)
  'OAI-SearchBot', 'ChatGPT-User', 'GPTBot',
  // Anthropic (Claude)
  'Claude-SearchBot', 'Claude-User', 'ClaudeBot',
  // Perplexity
  'PerplexityBot', 'Perplexity-User',
  // Google y Apple: uso en IA (la búsqueda normal ya entra por *)
  'Google-Extended', 'Applebot-Extended',
  // Meta, Amazon y Common Crawl
  'meta-externalagent', 'Amazonbot', 'CCBot',
];

export const GET = () =>
  new Response(`# ${negocio.nombre}
${bots.map((b) => `User-agent: ${b}`).join('\n')}
Allow: /

Sitemap: ${negocio.url}/sitemap.xml
`);
