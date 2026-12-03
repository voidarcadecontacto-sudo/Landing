// sitemap.xml: solo las páginas de data/paginas.ts.
// lastmod = fecha del último commit que tocó el contenido de la página; si hay cambios sin
// commit, la de hoy. Si git no lo sabe (sin repositorio o clon parcial), no se pone fecha.
import { execFileSync } from 'node:child_process';
import { negocio } from '../data/negocio';
import { paginas } from '../data/paginas';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function ultimaFecha(fuentes: string[]): string {
  try {
    if (git('rev-parse', '--is-shallow-repository') === 'true') return '';
    if (git('status', '--porcelain', '--', ...fuentes)) {
      return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    }
    return git('log', '-1', '--format=%cs', '--', ...fuentes);
  } catch {
    return '';
  }
}

export const GET = () => {
  const urls = Object.values(paginas).map((p) => {
    const fecha = ultimaFecha(p.fuentes);
    return `  <url>\n    <loc>${negocio.url}${p.ruta}</loc>\n${fecha && `    <lastmod>${fecha}</lastmod>\n`}  </url>`;
  });
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`,
  );
};
