// Revisa la página ya construida (dist/): enlaces, SEO, accesibilidad, CSP, fechas y peso.
// Recorre todas las páginas que encuentre: una nueva queda cubierta sin tocar este archivo.
//
//   npm run verificar          construye y corre todas las pruebas
//   DIST=otra/carpeta npm test revisa otra construcción
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import analitica from '../config/analitica.json' with { type: 'json' };
import temporada from '../config/temporada.json' with { type: 'json' };
import { CSP } from '../infra/cloudfront.mjs';

const DIST = resolve(import.meta.dirname, '..', process.env.DIST || 'dist');
const SITIO = 'https://voidarcadecy.com';
const KB = 1024;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// Pesos máximos. Si una foto o un clip se pasa, comprímelo; no subas el número.
const MAX_PORTADA = 40 * KB; // HTML + CSS + JS de la portada, comprimidos
const MAX_VIDEO = 400 * KB;
const MAX_IMAGEN = 150 * KB; // incluye og.jpg y los iconos

// Google Analytics 4: el ID (vacío = no carga) y lo mínimo que su CSP debe dejar pasar.
const GA4 = analitica.ga4.trim();
const ORIGENES_GA = {
  'script-src': ['https://www.googletagmanager.com'],
  'connect-src': ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com'],
  'img-src': ['https://*.google-analytics.com', 'https://www.googletagmanager.com'],
};

const hay = existsSync(join(DIST, 'index.html'));
const archivos = hay
  ? readdirSync(DIST, { recursive: true }).filter((f) => statSync(join(DIST, f)).isFile()).map((f) => f.split(sep).join('/'))
  : [];
const leer = (f) => readFileSync(join(DIST, f), 'utf8');
const peso = (f) => statSync(join(DIST, f)).size;
const kb = (n) => `${(n / KB).toFixed(1)} KB`;

// ── Lectura del HTML (el de Astro es regular: basta con expresiones) ───────

const decodificar = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function leerPagina(archivo) {
  const html = leer(archivo).replace(/<!--[\s\S]*?-->/g, '');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([, a, cuerpo]) => ({ a: atributos(a), cuerpo }));
  // Sin el contenido de los <script>, para no confundirlo con etiquetas.
  const limpio = html.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/g, '$1</script>');
  const etiquetas = [...limpio.matchAll(/<([a-z][\w-]*)((?:\s+[^\s=>"'/]+(?:=(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/gi)]
    .map(([, nombre, a]) => ({ nombre: nombre.toLowerCase(), a: atributos(a) }));
  const de = (nombre) => etiquetas.filter((e) => e.nombre === nombre).map((e) => e.a);
  const meta = (clave) => de('meta').find((m) => m.name === clave || m.property === clave)?.content;
  return {
    archivo,
    ruta: `/${archivo.replace(/(^|\/)index\.html$/, '$1')}`,
    limpio,
    scripts,
    etiquetas,
    de,
    meta,
    titulo: decodificar(/<title>([^<]*)<\/title>/.exec(limpio)?.[1] ?? ''),
    ids: etiquetas.flatMap((e) => (e.a.id ? [e.a.id] : [])),
    indexable: !/noindex/.test(meta('robots') ?? ''),
    texto: decodificar(limpio.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' '),
  };
}

function atributos(s) {
  const r = {};
  for (const [, k, v1, v2, v3] of s.matchAll(/([^\s=>"'/]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    r[k.toLowerCase()] = decodificar(v1 ?? v2 ?? v3 ?? '');
  }
  return r;
}

const paginas = archivos.filter((f) => f.endsWith('.html')).map(leerPagina);
const indexables = paginas.filter((p) => p.indexable);
const js = archivos.filter((f) => f.endsWith('.js'));
const redirecciones = new Map(
  (archivos.includes('_redirects') ? leer('_redirects') : '')
    .split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(/\s+/)),
);

/** Por qué no sirve un enlace propio, o null si está bien (o si va a otro sitio). */
function problema(enlace, desde = '/') {
  let u;
  try { u = new URL(enlace, SITIO + desde); } catch { return 'no es una dirección válida'; }
  if (u.origin !== SITIO || u.pathname.startsWith('/api/')) return null;
  const ruta = decodeURIComponent(u.pathname);
  if (redirecciones.has(ruta)) return null;
  const archivo = ruta.slice(1) + (ruta.endsWith('/') ? 'index.html' : '');
  if (!archivos.includes(archivo)) {
    return archivos.includes(`${archivo}/index.html`) ? 'le falta la barra final' : 'no existe';
  }
  // "#/..." no es un ancla: son las pantallas del panel (scripts/staff.js).
  if (!u.hash || u.hash.startsWith('#/') || !archivo.endsWith('.html')) return null;
  const id = decodeURIComponent(u.hash.slice(1));
  return paginas.find((p) => p.archivo === archivo).ids.includes(id) ? null : `la página no tiene id="${id}"`;
}

/** Los .js que carga una página: sus <script>, sus modulepreload y lo que estos importan. */
function jsDe(p) {
  const carga = new Set();
  for (const l of p.de('link')) if (l.rel === 'modulepreload') carga.add(l.href.slice(1));
  for (const s of p.scripts) if (s.a.src) carga.add(s.a.src.slice(1));
  // El Set crece mientras se recorre.
  for (const f of carga) {
    for (const [, u] of leer(f).matchAll(/(?:from|import)\s*\(?["'](\.[^"']+)["']/g)) carga.add(new URL(u, `${SITIO}/${f}`).pathname.slice(1));
  }
  return carga;
}

/** Falla una sola vez con la lista completa, para arreglar todo de una. */
const sinFallas = (fallas) => { if (fallas.length) assert.fail(`\n  - ${fallas.join('\n  - ')}`); };
const porPagina = (lista, fn) => sinFallas(lista.flatMap((p) => fn(p).map((t) => `${p.ruta}: ${t}`)));

// ── Pruebas ────────────────────────────────────────────────────────────────

describe('sitio construido', { skip: hay ? false : `No hay página construida en ${DIST}. Corre: npm run verificar` }, () => {
  test('enlaces, anclas, fotos, videos, scripts y estilos existen', () => {
    porPagina(paginas, (p) => {
      const refs = p.etiquetas.flatMap(({ a }) => [
        a.href, a['xlink:href'], a.src, a.poster, a.action, a['data-clip'],
        ...(a.srcset ?? a.imagesrcset ?? '').split(',').map((s) => s.trim().split(/\s+/)[0]),
      ]);
      refs.push(p.meta('og:image'));
      return [...new Set(refs.filter(Boolean))].flatMap((r) => {
        const que = problema(r, p.ruta);
        return que ? [`${r} ${que}`] : [];
      });
    });
  });

  test('archivos que piden el CSS, el JS y el manifiesto existen; las redirecciones llegan', () => {
    const fallas = [];
    const ver = (ref, desde) => { const que = problema(ref, `/${desde}`); if (que) fallas.push(`${desde}: ${ref} ${que}`); };
    for (const f of archivos.filter((x) => x.endsWith('.css'))) {
      for (const [, , u] of leer(f).matchAll(/url\((["']?)([^"')]+)\1\)/g)) if (!/^(data:|#)/.test(u)) ver(u, f);
    }
    for (const f of js) {
      for (const [u] of leer(f).matchAll(/\/(?:img|video|assets|docs)\/[\w./-]+\.\w+/g)) ver(u, f);
      for (const [, u] of leer(f).matchAll(/(?:from|import)\s*\(?["'](\.[^"']+)["']/g)) ver(u, f);
    }
    if (archivos.includes('site.webmanifest')) {
      const m = JSON.parse(leer('site.webmanifest'));
      for (const u of [m.start_url, ...m.icons.map((i) => i.src)]) ver(u, 'site.webmanifest');
    }
    for (const destino of redirecciones.values()) ver(destino, '_redirects');
    sinFallas(fallas);
  });

  test('cada página tiene idioma, título, descripción y un solo h1', () => {
    porPagina(paginas, (p) => {
      const f = [];
      if (p.de('html')[0]?.lang !== 'es-CO') f.push('falta lang="es-CO"');
      if (!p.titulo.trim()) f.push('falta el título');
      if (p.limpio.split('<title>').length !== 2) f.push('debe haber un solo <title>');
      if (!p.meta('description')?.trim()) f.push('falta la descripción');
      // El panel muestra una pantalla a la vez: se cuenta un h1 por pantalla.
      const partes = p.ruta === '/staff/' ? p.limpio.split(/(?=<section class="(?:gate|page)")/) : [p.limpio];
      const h1 = partes.map((t) => t.split('<h1').length - 1);
      if (Math.max(...h1) !== 1) f.push(`tiene ${Math.max(...h1)} h1`);
      return f;
    });
  });

  test('páginas para Google: canónica, datos para redes, título y descripción propios', () => {
    assert.ok(indexables.length, 'No hay ninguna página indexable');
    porPagina(indexables, (p) => {
      const f = [];
      const canonicas = p.de('link').filter((l) => l.rel === 'canonical').map((l) => l.href);
      if (canonicas.length !== 1 || canonicas[0] !== SITIO + p.ruta) f.push(`canónica: ${canonicas.join(', ') || 'falta'}`);
      for (const m of ['og:title', 'og:description', 'og:url', 'og:image']) if (!p.meta(m)) f.push(`falta ${m}`);
      for (const otra of indexables) {
        if (otra === p) continue;
        if (otra.titulo === p.titulo) f.push(`mismo título que ${otra.ruta}`);
        if (otra.meta('description') === p.meta('description')) f.push(`misma descripción que ${otra.ruta}`);
      }
      return f;
    });
  });

  test('fotos con alt, width y height; ids sin repetir y bien referidos', () => {
    porPagina(paginas, (p) => {
      const f = p.de('img').flatMap((a) =>
        ['alt', 'width', 'height'].filter((k) => !(k in a) || (k !== 'alt' && !(Number(a[k]) > 0))).map((k) => `${a.src}: falta ${k}`));
      for (const id of new Set(p.ids.filter((x, i) => p.ids.indexOf(x) !== i))) f.push(`id="${id}" repetido`);
      for (const { a } of p.etiquetas) {
        for (const k of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls']) {
          for (const id of (a[k] ?? '').split(/\s+/).filter(Boolean)) if (!p.ids.includes(id)) f.push(`${k}="${id}" no existe`);
        }
      }
      return f;
    });
  });

  test('Google Analytics: las páginas públicas lo cargan con el ID de config/analitica.json; /staff/ nunca', (t) => {
    assert.match(GA4, /^(G-[A-Z0-9]+)?$/, 'config/analitica.json: "ga4" va vacío o como G-XXXXXXXXXX');
    assert.ok(paginas.some((p) => p.ruta === '/staff/'), 'falta /staff/ en la construcción');
    porPagina(paginas, (p) => {
      const f = [];
      const carga = [...jsDe(p)].some((js) => leer(js).includes('googletagmanager.com/gtag/js'));
      const meta = p.meta('ga4');
      if (p.ruta.startsWith('/staff/')) {
        // El panel muestra nombres, teléfonos e Instagram: ahí no corre nada de afuera.
        if (carga) f.push('el panel no debe cargar scripts/analitica.js');
        if (meta !== undefined) f.push('el panel no debe llevar <meta name="ga4">');
        return f;
      }
      if (!carga) f.push('no carga scripts/analitica.js');
      if (meta !== (GA4 || undefined)) f.push(`<meta name="ga4"> dice "${meta ?? 'nada'}" y config/analitica.json "${GA4}"`);
      return f;
    });
    // Lo que dice /privacidad/ depende de si Google Analytics está activo.
    const privacidad = paginas.find((p) => p.ruta === '/privacidad/');
    if (GA4) {
      assert.match(privacidad.texto, /Google Analytics/, '/privacidad/ debe contar que se usa Google Analytics');
      assert.ok(privacidad.de('a').some((a) => a.href?.startsWith('https://tools.google.com/dlpage/gaoptout')), '/privacidad/: falta cómo bloquearlo');
      assert.doesNotMatch(privacidad.texto, /Sin cookies para ti/);
    } else {
      t.diagnostic('config/analitica.json sin ID: Google Analytics no carga en ninguna página');
      assert.doesNotMatch(privacidad.texto, /Google Analytics/);
    }
  });

  test('conteo de clics: toda página pública con enlaces que se cuentan carga landing.js', () => {
    // Lo que landing.js cuenta: teléfono, WhatsApp, Maps, redes y el Pase desde otra página.
    const cuenta = (href, ruta) => /^tel:/.test(href) || /^https:\/\/(wa\.me|maps\.app\.goo\.gl|(www\.)?(instagram|tiktok|facebook)\.com)\//.test(href)
      || (href === '/pase/' && ruta !== '/pase/');
    porPagina(paginas.filter((p) => !p.ruta.startsWith('/staff/')), (p) => {
      const medibles = p.de('a').filter((a) => cuenta(a.href ?? '', p.ruta));
      if (!medibles.length) return [];
      const carga = [...jsDe(p)].some((f) => leer(f).includes('/api/evento'));
      return carga ? [] : [`tiene ${medibles.length} enlace(s) que se cuentan (${medibles[0].href}) y no carga scripts/landing.js`];
    });
    // "Califícanos" usa el mismo enlace de Maps que "Cómo llegar": lo distingue su marca.
    const portada = paginas.find((p) => p.ruta === '/');
    const resena = portada.de('a').filter((a) => a['data-clic'] === 'resena');
    assert.equal(resena.length, 1, 'la portada debe tener un enlace con data-clic="resena" (Califícanos)');
    assert.match(resena[0].href, /^https:\/\/maps\.app\.goo\.gl\//);
  });

  test('nada en línea: la CSP lo bloquearía', () => {
    porPagina(paginas, (p) => {
      const f = [];
      for (const { a } of p.scripts) if (!a.src && a.type !== 'application/ld+json') f.push('<script> en línea');
      if (p.de('style').length) f.push('<style> en línea');
      for (const { nombre, a } of p.etiquetas) {
        for (const k of Object.keys(a)) if (k === 'style' || /^on[a-z]+$/.test(k)) f.push(`<${nombre}> con ${k}=""`);
        if (/^javascript:/i.test(a.href ?? '')) f.push(`<${nombre}> con javascript:`);
      }
      return f;
    });
    sinFallas(js.filter((f) => /<[^<>]*\sstyle=|setAttribute\(["'`]style/.test(leer(f))).map((f) => `${f}: escribe atributos style=""`));
  });

  test('los datos para Google (JSON-LD) se leen y sus enlaces existen', () => {
    porPagina(paginas, (p) => p.scripts.filter((s) => s.a.type === 'application/ld+json').flatMap(({ cuerpo }) => {
      let datos;
      try { datos = JSON.parse(cuerpo); } catch (e) { return [`JSON-LD dañado: ${e.message}`]; }
      const f = datos['@context'] === 'https://schema.org' ? [] : ['JSON-LD sin @context'];
      // Los @id son identificadores, no enlaces: no tienen que existir como ancla.
      JSON.stringify(datos, (k, v) => {
        if (k !== '@id' && typeof v === 'string' && v.startsWith(`${SITIO}/`)) {
          const que = problema(v);
          if (que) f.push(`JSON-LD: ${v} ${que}`);
        }
        return v;
      });
      return f;
    }));
  });

  test('sitemap: todas las páginas indexables y nada más; /staff oculta', () => {
    assert.ok(archivos.includes('sitemap.xml'), 'Falta sitemap.xml');
    assert.ok(archivos.includes('robots.txt'), 'Falta robots.txt');
    assert.match(leer('robots.txt'), new RegExp(`^Sitemap: ${SITIO}/sitemap\\.xml$`, 'm'));
    assert.doesNotMatch(leer('robots.txt'), /Disallow/, 'robots.txt no bloquea nada: /staff/ se oculta con noindex');
    const enMapa = [...leer('sitemap.xml').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
    assert.deepEqual(enMapa.toSorted(), indexables.map((p) => SITIO + p.ruta).toSorted());
    const staff = paginas.find((p) => p.ruta === '/staff/');
    assert.ok(staff && !staff.indexable, '/staff/ debe existir y llevar noindex');
    assert.ok(!paginas.find((p) => p.ruta === '/404.html')?.indexable, 'La 404 debe existir y llevar noindex');
  });

  test('/enlaces/ existe, no sale en Google y conserva los 10 accesos', () => {
    const p = paginas.find((x) => x.ruta === '/enlaces/');
    assert.ok(p && !p.indexable, '/enlaces/ debe existir y llevar noindex');
    const botones = p.de('a').filter((a) => /\btree__item\b/.test(a.class)).map((a) => a.href);
    assert.equal(new Set(botones).size, 10);
    for (const red of ['wa.me', 'instagram.com', 'tiktok.com', 'facebook.com']) assert.ok(botones.some((h) => h.includes(red)), `falta ${red}`);
  });

  test('la portada abre con el titular, el lema y sus accesos', () => {
    const p = paginas.find((x) => x.ruta === '/');
    const hero = p.limpio.slice(p.limpio.indexOf('id="top"'), p.limpio.indexOf('</header>'));
    for (const t of ['<h1', 'Facatativá', 'href="#reservas"', 'href="#tarifas"', 'href="https://maps', 'href="/enlaces/"']) assert.ok(hero.includes(t), `al inicio le falta ${t}`);
    for (const id of ['top', 'nosotros', 'horarios', 'temporada', 'countdown', 'galeria', 'tarifas', 'menu', 'fiestas', 'reservas', 'ubicacion']) assert.ok(p.ids.includes(id), `falta id="${id}"`);
  });

  test('entradillas: en letra pixelada solo las de 20 palabras o menos y sin cifras', () => {
    porPagina(paginas, (p) => [...p.limpio.matchAll(/<p class="lead">([\s\S]*?)<\/p>/g)]
      .map(([, t]) => decodificar(t.replace(/<[^>]+>/g, ' ')).trim())
      .filter((t) => /\d/.test(t) || t.split(/\s+/).length > 20)
      .map((t) => `usa class="lead lead--texto" en "${t.slice(0, 50)}…"`));
  });

  test('styles.css va primero: las secciones ajustan sobre la base', () => {
    porPagina(paginas, (p) => {
      const [base] = p.de('link').filter((l) => l.rel === 'stylesheet');
      return base && leer(base.href.slice(1)).includes('--c-accent:') ? [] : ['la primera hoja de estilos no es la base'];
    });
  });

  test('lo que la gente busca: "videojuegos" y "cumpleaños", sin pasarse de largo', () => {
    porPagina(indexables, (p) => [
      ...(p.titulo.length > 60 ? [`título de ${p.titulo.length} letras (máximo 60)`] : []),
      ...(p.meta('description').length > 155 ? [`descripción de ${p.meta('description').length} letras (máximo 155)`] : []),
      ...(!['/pase/', '/privacidad/'].includes(p.ruta) && !(/videojuegos/i.test(p.meta('description')) && /videojuegos/i.test(p.texto)) ? ['no dice "videojuegos" en la descripción y en el texto'] : []),
    ]);
    const de = (ruta) => paginas.find((p) => p.ruta === ruta);
    assert.match(de('/').titulo, /videojuegos/i);
    for (const t of [de('/').texto, de('/').meta('description'), de('/fiestas/').titulo, de('/fiestas/').meta('description')]) assert.match(t, /cumpleaños/i);
    for (const ruta of ['/', '/fiestas/']) assert.ok(de(ruta).texto.includes('Sala de juegos y simuladores en Facatativá'), `${ruta}: falta el lema`);
  });

  test('teléfono visible, privacidad enlazada y movimiento que se puede pausar', () => {
    porPagina(paginas.filter((p) => p.ruta !== '/staff/'), (p) => {
      const f = [];
      const tel = p.de('a').some((a) => a.href === 'tel:+573103420856');
      if (p.ruta !== '/404.html' && !(tel && p.texto.includes('310 342 0856'))) f.push('falta el teléfono visible con tel:');
      if (p.indexable && p.ruta !== '/privacidad/' && !p.de('a').some((a) => a.href === '/privacidad/')) f.push('falta el enlace a /privacidad/');
      // El aviso para imprimir no tiene nada que se mueva.
      if (p.ruta !== '/privacidad/aviso/' && p.de('input').filter((a) => a.id === 'quieto' && a.type === 'checkbox').length !== 1) f.push('falta el interruptor para pausar el movimiento');
      return f;
    });
  });

  test('privacidad: vigencia, fecha tope de borrado y aviso para caja que dice lo mismo', () => {
    const [politica, aviso] = ['/privacidad/', '/privacidad/aviso/'].map((r) => paginas.find((p) => p.ruta === r));
    assert.ok(aviso && !aviso.indexable, '/privacidad/aviso/ debe existir y llevar noindex');
    assert.ok(aviso.de('img').some((a) => a.src === '/img/qr-privacidad.svg'), 'al aviso le falta el QR');
    const fechas = (p) => ['igente desde el', 'a más tardar el'].map((t) => new RegExp(`${t} (\\d+) de ([a-z]+) de (\\d{4})`).exec(p.texto)?.slice(1));
    assert.ok(fechas(politica).every(Boolean), 'a /privacidad/ le falta la vigencia o la fecha tope de borrado');
    assert.deepEqual(fechas(aviso), fechas(politica));
    // La última hora gratis por historia vence 7 días después del cierre: borrar antes la quitaría.
    const [d, m, a] = fechas(politica)[1];
    const tope = Date.UTC(a, MESES.indexOf(m), d);
    assert.ok(tope > Date.parse(temporada.fin) + 7 * 864e5, 'legal.borradoMaximo (web/data/negocio.ts) debe ir más de 7 días después del fin de la temporada');
    assert.match(politica.texto, /ni las fechas de tus sellos\. Sí se ve cuándo vence tu tarjeta/);
  });

  // La política no puede decir que rige desde antes de existir (README → "Datos personales"). Aquí
  // queda la huella del texto publicado junto a su fecha: si cambia el texto (o los datos que muestra,
  // como la temporada o el responsable), esta prueba falla hasta que se pongan los dos al día.
  test('privacidad: si cambia el texto, cambia la fecha de vigencia', () => {
    const POLITICA = { vigenteDesde: '2026-12-18', huella: 'd6280644bb748e14' };
    const { texto } = paginas.find((p) => p.ruta === '/privacidad/');
    const [inicio, fin] = [texto.indexOf('Tus datos son tuyos'), texto.indexOf('Esta política está vigente desde el')];
    assert.ok(inicio >= 0 && fin > inicio, 'no se encontró el texto de /privacidad/');
    const huella = createHash('sha256').update(texto.slice(inicio, fin)).digest('hex').slice(0, 16);
    const [a, m, d] = POLITICA.vigenteDesde.split('-').map(Number);
    assert.ok(texto.includes(`vigente desde el ${d} de ${MESES[m - 1]} de ${a}`),
      `/privacidad/ no dice "vigente desde el ${d} de ${MESES[m - 1]} de ${a}": legal.vigenteDesde (web/data/negocio.ts) y POLITICA.vigenteDesde (aquí) deben ser la misma fecha`);
    assert.equal(huella, POLITICA.huella,
      'cambió el texto de /privacidad/. Pon legal.vigenteDesde (web/data/negocio.ts) y POLITICA.vigenteDesde (aquí) en el día en que se publica, ' +
      'POLITICA.huella en el valor de arriba, y reimprime el aviso de caja (lleva la fecha)');
  });

  test('negocio para Google: pin de Maps, fotos del local y ningún código postal inventado', () => {
    const p = paginas.find((x) => x.ruta === '/');
    const n = JSON.parse(p.scripts.find((s) => s.a.type === 'application/ld+json').cuerpo)['@graph'].find((x) => x['@id'].endsWith('#negocio'));
    assert.deepEqual([n.geo.latitude, n.geo.longitude], [4.8097623, -74.3523867]);
    assert.ok(n.image.length >= 2 && n.image.every((u) => /\/img\/(fotos|sitio)\//.test(u)), 'image: solo fotos reales');
    assert.ok(!('postalCode' in n.address));
  });

  test('menú: la portada y /menu/ muestran lo mismo, y Google recibe cada plato con su precio y lo que trae', () => {
    const lista = (p) => [...p.limpio.matchAll(/<span class="menu-list__name">([^<]*)(?:<span class="menu-list__detalle">([^<]*)<\/span>)?\s*<\/span>\s*<span class="menu-list__price">([^<]*)<\/span>/g)]
      .map(([, nombre, detalle, precio]) => ({ nombre: decodificar(nombre).trim(), detalle: detalle && decodificar(detalle), precio: Number(precio.replace(/\D/g, '')) }));
    const [portada, menu] = ['/', '/menu/'].map((r) => paginas.find((p) => p.ruta === r));
    const visibles = lista(menu);
    assert.ok(visibles.length, '/menu/ no muestra productos');
    assert.deepEqual(lista(portada), visibles);
    const carta = JSON.parse(menu.scripts.find((s) => s.a.type === 'application/ld+json').cuerpo)['@graph'].find((x) => x['@type'] === 'Menu');
    const items = carta.hasMenuSection.flatMap((s) => s.hasMenuItem);
    sinFallas(visibles.filter((v) => !items.some((i) => i.name === v.nombre && i.offers.price === v.precio && i.description === v.detalle))
      .map((v) => `"${v.nombre}" no llega igual a los datos para Google`));
  });

  test('reserva: nombre, fecha y hora obligatorios, sin topes que bloqueen la Party LAN', () => {
    const campos = paginas.find((p) => p.ruta === '/').de('input');
    for (const n of ['nombre', 'fecha', 'hora']) assert.ok('required' in campos.find((c) => c.name === n), `${n} debe ser obligatorio`);
    // Las horas las revisa scripts/reservas.js según el servicio: un max="23:00" dejaría por fuera la LAN.
    assert.ok(!('max' in campos.find((c) => c.name === 'hora')));
  });

  test('la palabra "cyber" no aparece en ningún texto', () => {
    const mala = /\bcyber\b/i;
    porPagina(paginas, (p) => [
      ...(mala.test(`${p.titulo} ${p.texto}`) ? ['el texto dice "cyber"'] : []),
      ...p.etiquetas.flatMap(({ a }) => ['content', 'alt', 'aria-label', 'title', 'placeholder'].filter((k) => mala.test(a[k] ?? '')).map((k) => `${k}="${a[k]}"`)),
      ...(p.scripts.some((s) => mala.test(s.cuerpo)) ? ['los datos para Google dicen "cyber"'] : []),
    ]);
    sinFallas(archivos.filter((f) => /\.(txt|xml|webmanifest)$/.test(f) && mala.test(leer(f))));
  });

  test('las fechas del Pase son las de config/temporada.json', () => {
    const larga = (iso) => { const [a, m, d] = iso.split('-').map(Number); return `${d} de ${MESES[m - 1]} de ${a}`; };
    const rango = `${larga(temporada.inicio)} al ${larga(temporada.fin)}`;
    assert.ok(temporada.inicio <= temporada.fin, 'La temporada termina antes de empezar');

    const fallas = [];
    for (const ruta of ['/', '/pase/']) {
      const p = paginas.find((x) => x.ruta === ruta);
      if (!p?.texto.includes(rango)) fallas.push(`${ruta}: no dice "${rango}"`);
      if (!p?.etiquetas.some(({ a }) => (a['data-start'] ?? a['data-inicio']) && (a['data-end'] ?? a['data-fin']))) fallas.push(`${ruta}: sin data-inicio y data-fin`);
    }
    // Texto visible, descripciones, JSON-LD y llms.txt. Vale con el primer año o sin él.
    const valen = [rango, rango.replace(/ de \d{4} al/, ' al')];
    for (const f of archivos.filter((x) => /\.(html|txt)$/.test(x))) {
      for (const [r] of leer(f).matchAll(/\d{1,2} de [a-z]+(?: de \d{4})? al \d{1,2} de [a-z]+ de \d{4}/g)) if (!valen.includes(r)) fallas.push(`${f}: dice "${r}"`);
    }
    for (const p of paginas) {
      for (const { a } of p.etiquetas) {
        for (const [k, fecha] of [['data-start', temporada.inicio], ['data-inicio', temporada.inicio], ['data-end', temporada.fin], ['data-fin', temporada.fin]]) {
          if (k in a && a[k].slice(0, 10) !== fecha) fallas.push(`${p.ruta}: ${k}="${a[k]}"`);
        }
      }
    }
    for (const f of js) for (const [d] of leer(f).matchAll(/\b20\d\d-\d\d-\d\d\b/g)) fallas.push(`${f}: fecha fija ${d}`);
    sinFallas(fallas);
  });

  test(`peso: portada hasta ${kb(MAX_PORTADA)}, videos hasta ${kb(MAX_VIDEO)}, imágenes hasta ${kb(MAX_IMAGEN)}`, (t) => {
    const portada = paginas.find((p) => p.ruta === '/');
    const carga = new Set(['index.html', ...jsDe(portada)]);
    for (const l of portada.de('link')) if (l.rel === 'stylesheet') carga.add(l.href.slice(1));
    const total = [...carga].reduce((n, f) => n + gzipSync(readFileSync(join(DIST, f))).length, 0);
    t.diagnostic(`portada: ${kb(total)} comprimidos en ${carga.size} archivos`);

    const fallas = total > MAX_PORTADA ? [`portada: ${kb(total)} comprimidos`] : [];
    for (const f of archivos) {
      const max = /\.(mp4|webm|mov)$/i.test(f) ? MAX_VIDEO : /\.(webp|avif|png|jpe?g|gif|svg|ico)$/i.test(f) ? MAX_IMAGEN : Infinity;
      if (peso(f) > max) fallas.push(`${f}: ${kb(peso(f))}`);
    }
    sinFallas(fallas);
  });
});

// No depende de la construcción: lee infra/web.yaml (CloudFront) y public/_headers (Cloudflare).
describe('CSP', () => {
  // La del panel /staff/: solo su propio dominio. Es la misma de antes de Google Analytics.
  const CSP_PANEL = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; "
    + "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

  test('la del sitio deja pasar Google Analytics; la del panel no abre nada de afuera; nada en línea', () => {
    const headers = readFileSync(join(import.meta.dirname, '..', 'public', '_headers'), 'utf8');
    const fallas = [];
    for (const cual of ['sitio', 'staff']) {
      const directivas = Object.fromEntries(CSP[cual].split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
      if (cual === 'sitio') {
        for (const [k, origenes] of Object.entries(ORIGENES_GA)) {
          for (const o of origenes) if (!directivas[k]?.includes(o)) fallas.push(`${cual}: falta ${o} en ${k}`);
        }
      } else if (CSP[cual] !== CSP_PANEL) {
        // El panel solo habla con su propio dominio: ni Google ni ningún otro. Se compara entera
        // para que tampoco pase una dirección sin https:// (cdn.example.com, *.example.com).
        fallas.push(`${cual}: la CSP del panel cambió; debe ser exactamente: ${CSP_PANEL}`);
      }
      if (/'unsafe-(inline|eval)'/.test(CSP[cual])) fallas.push(`${cual}: no use 'unsafe-inline' ni 'unsafe-eval'`);
      if (!headers.includes(`  Content-Security-Policy: ${CSP[cual]}\n`)) fallas.push(`${cual}: public/_headers no tiene la misma CSP de infra/web.yaml`);
    }
    sinFallas(fallas);
  });
});

// No depende de la construcción: corre web/scripts/analitica.js con un navegador de mentira y
// mira lo que le llega a Google (window.dataLayer).
describe('analitica.js: una sola vista por carga y a Google nunca le llega el código del Pase', () => {
  const codigo = readFileSync(join(import.meta.dirname, '..', 'web', 'scripts', 'analitica.js'), 'utf8');

  /** Corre analitica.js en `href`, llegando desde `referrer`. Devuelve lo que se mandó a Google. */
  function correr(href, referrer = '', { readyState = 'interactive', guardado = {} } = {}) {
    const u = new URL(href);
    const sesion = new Map();
    const local = new Map(Object.entries(guardado));
    const agregados = [];
    const alCargar = [];
    // La barra de direcciones: replaceState la cambia como en el navegador, y queda anotado cuándo
    // (cuántas cosas había en la capa de datos y si ya se había pedido gtag.js).
    const barra = [];
    const contexto = {
      location: { href: u.href, hostname: u.hostname, pathname: u.pathname, search: u.search, hash: u.hash },
      history: {
        state: null,
        replaceState: (_estado, _titulo, dir) => {
          const n = new URL(dir, contexto.location.href);
          Object.assign(contexto.location, { href: n.href, pathname: n.pathname, search: n.search, hash: n.hash });
          barra.push({ dir: n.href, gtagPedido: agregados.length > 0 });
        },
      },
      document: {
        title: 'Pase VOID | Void Arcade',
        referrer,
        readyState,
        addEventListener: (tipo, fn) => { if (tipo === 'DOMContentLoaded') alCargar.push(fn); },
        querySelector: (s) => (s === 'meta[name="ga4"]' ? { content: 'G-PRUEBA1' } : null),
        querySelectorAll: () => [],
        createElement: () => ({}),
        head: { appendChild: (e) => agregados.push(e.src) },
      },
      sessionStorage: { getItem: (k) => sesion.get(k) ?? null, setItem: (k, v) => sesion.set(k, v), removeItem: (k) => sesion.delete(k) },
      localStorage: { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, v), removeItem: (k) => local.delete(k) },
      URL,
      URLSearchParams,
      Date,
    };
    contexto.window = contexto;
    runInNewContext(codigo, contexto);
    // gtag() guarda el objeto arguments: se pasa a arreglo para comparar.
    const capa = (contexto.dataLayer ?? []).map((a) => Array.from(a));
    return { capa, agregados, alCargar, local, barra, voidAnalitica: contexto.voidAnalitica, contexto, u, referrer };
  }

  /**
   * Lo que gtag.js manda a Google (peticiones g/collect) con esa capa de datos. Dos comportamientos:
   * - "medido": el de esta propiedad en dic. 2026. La vista sale sola al procesar gtag('js'), con lo
   *   puesto con set ANTES del js o, si no, con la dirección y el origen reales; gtag('config')
   *   se ignora entero (también send_page_view: false).
   * - "clásico": el documentado. config manda la vista salvo send_page_view: false.
   * En los dos, gtag('event') lleva lo puesto con set más sus parámetros.
   */
  function enviados({ contexto, u, referrer }, modo) {
    const capa = (contexto.dataLayer ?? []).map((a) => Array.from(a));
    const hits = [];
    let globales = {};
    for (const [que, a, b] of capa) {
      if (que === 'set') globales = { ...globales, ...a };
      if (que === 'js' && modo === 'medido') {
        hits.push({ en: 'page_view', page_location: u.href, page_referrer: referrer, ...globales });
      }
      if (que === 'config' && modo === 'clasico' && b?.send_page_view !== false) {
        hits.push({ en: 'page_view', page_location: u.href, page_referrer: referrer, ...globales, ...b });
      }
      if (que === 'event') hits.push({ ...globales, ...b, en: a });
    }
    return hits;
  }
  const vistas = (r, modo) => enviados(r, modo).filter((h) => h.en === 'page_view');

  for (const modo of ['medido', 'clasico']) {
    test(`exactamente una vista de página por carga, limpia (gtag.js ${modo})`, () => {
      const r = correr(
        'https://voidarcadecy.com/pase/?q=V-0001&utm_source=instagram&fbclid=abc&interno=1#resultado',
        'https://voidarcadecy.com/pase/?q=V-0002&utm_source=tiktok#x',
      );
      const v = vistas(r, modo);
      assert.equal(v.length, 1, `salen ${v.length} vistas de página por carga; debe salir una`);
      assert.equal(v[0].page_location, 'https://voidarcadecy.com/pase/?utm_source=instagram', 'solo quedan las campañas');
      assert.equal(v[0].page_referrer, 'https://voidarcadecy.com/pase/', 'el origen va sin consulta ni ancla');
      assert.equal(v[0].page_title, 'Pase VOID | Void Arcade');
      assert.equal(v[0].allow_google_signals, false);
      assert.equal(v[0].allow_ad_personalization_signals, false);
      assert.doesNotMatch(JSON.stringify(enviados(r, modo)), /V-000|q=|interno|fbclid|#/, 'nada de la consulta sale hacia Google');
    });
  }

  test('lo que vale para la vista va en un set antes de gtag("js") y no hay vista a mano', () => {
    const { capa } = correr('https://voidarcadecy.com/');
    const js = capa.findIndex(([que]) => que === 'js');
    const set = capa.findIndex(([que]) => que === 'set');
    assert.ok(set >= 0 && set < js, 'gtag.js manda la vista al procesar "js": solo lee lo puesto antes');
    assert.equal(capa.filter(([que, evento]) => que === 'event' && evento === 'page_view').length, 0, 'una vista a mano sale repetida');
    const config = capa.find(([que]) => que === 'config');
    assert.equal(config[1], 'G-PRUEBA1');
    assert.notEqual(config[2].send_page_view, false, 'si Google vuelve a respetar config, la vista debe salir de ahí');
    assert.deepEqual(config[2], capa[set][1], 'config lleva lo mismo que el set');
  });

  test('los demás eventos usan la misma dirección limpia', () => {
    const r = correr('https://voidarcadecy.com/?q=V-0001&gclid=g1');
    r.voidAnalitica.medir('clic_contacto', { tipo: 'whatsapp' });
    const [clic] = enviados(r, 'medido').filter((h) => h.en === 'clic_contacto');
    assert.equal(clic.page_location, 'https://voidarcadecy.com/?gclid=g1');
    assert.equal(clic.tipo, 'whatsapp');
  });

  // gtag.js cuenta como otra vista un cambio de dirección hecho después de cargar: debe llegar
  // cuando pase.js ya borró el ?q= de la barra.
  test('gtag.js se carga después de DOMContentLoaded, cuando ya corrieron los scripts de la página', () => {
    const { agregados, alCargar } = correr('https://voidarcadecy.com/pase/?q=V-0001', '', { readyState: 'loading' });
    assert.equal(agregados.length, 0, 'mientras la página carga no se pide gtag.js');
    assert.equal(alCargar.length, 1);
    alCargar[0]();
    assert.equal(agregados.length, 1, 'se pide al terminar de cargar');
    assert.match(agregados[0], /^https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-PRUEBA1$/);
  });

  test('en otro dominio no carga nada', () => {
    const { capa, agregados, voidAnalitica, contexto, local } = correr('https://prueba.example.com/pase/?q=V-0001&interno=1');
    assert.deepEqual([capa, agregados], [[], []]);
    voidAnalitica.medir('consulta_pase', { resultado: 'ok' });
    assert.equal(contexto.dataLayer, undefined, 'medir() sin Google no manda nada');
    assert.equal(typeof voidAnalitica.medirStaff, 'undefined', 'el panel ya no mide nada');
    assert.equal(local.size, 0);
  });

  test('con ?ga_debug=1 carga en cualquier dominio, en modo depuración, limpio y como interno', () => {
    const r = correr('http://localhost:4321/pase/?ga_debug=1&q=V-0001', 'http://localhost:4321/?q=V-0003');
    assert.equal(r.agregados.length, 1);
    const [v] = vistas(r, 'medido');
    assert.equal(v.debug_mode, true);
    assert.equal(v.traffic_type, 'internal', 'una prueba fuera del dominio nunca es un cliente');
    assert.equal(v.page_location, 'http://localhost:4321/pase/');
    assert.equal(v.page_referrer, 'http://localhost:4321/');
    assert.doesNotMatch(JSON.stringify(r.capa), /V-000/);
  });

  describe('aparatos del equipo (traffic_type internal)', () => {
    const interno = (r) => vistas(r, 'medido')[0].traffic_type;

    test('un cliente no va marcado', () => {
      assert.equal(interno(correr('https://voidarcadecy.com/')), undefined);
      assert.equal(interno(correr('https://voidarcadecy.com/?ga_debug=1')), undefined, 'ga_debug en el dominio no marca');
    });

    test('?interno=1 marca el aparato para siempre y ?interno=0 lo desmarca', () => {
      const r = correr('https://voidarcadecy.com/?interno=1');
      assert.equal(interno(r), 'internal');
      assert.equal(r.local.get('void-interno'), '1', 'queda guardado en el aparato');
      const guardado = Object.fromEntries(r.local);
      assert.equal(interno(correr('https://voidarcadecy.com/menu/', '', { guardado })), 'internal', 'la siguiente visita sigue marcada');
      const quita = correr('https://voidarcadecy.com/?interno=0', '', { guardado });
      assert.equal(interno(quita), undefined);
      assert.equal(quita.local.has('void-interno'), false);
    });

    // Si ?interno=1 se quedara en la barra, el dueño podría copiar esa dirección y compartirla: cada
    // cliente que la abra quedaría marcado como del equipo para siempre y saldría de los informes.
    test('?interno y ?ga_debug se borran de la barra después de leerlos; lo demás queda', () => {
      const r = correr('https://voidarcadecy.com/pase/?interno=1&q=V-0001&utm_source=instagram&ga_debug=1#resultado', '', { readyState: 'loading' });
      assert.equal(interno(r), 'internal', 'se leyó antes de borrarlo');
      assert.equal(r.barra.length, 1, 'un solo cambio de dirección');
      assert.equal(r.contexto.location.href, 'https://voidarcadecy.com/pase/?q=V-0001&utm_source=instagram#resultado',
        'el ?q= (lo borra pase.js), las campañas y el ancla quedan');
      assert.equal(r.barra[0].gtagPedido, false, 'se borra antes de pedir gtag.js: si no, cuenta como otra vista');

      const enOtroDominio = correr('https://prueba.example.com/?interno=1');
      assert.equal(enOtroDominio.contexto.location.href, 'https://prueba.example.com/', 'también sin Google');

      const quita = correr('https://voidarcadecy.com/?interno=0', '', { guardado: { 'void-interno': '1' } });
      assert.equal(quita.contexto.location.href, 'https://voidarcadecy.com/');
      assert.equal(quita.local.has('void-interno'), false);

      assert.equal(correr('https://voidarcadecy.com/?utm_source=tiktok').barra.length, 0, 'sin esos parámetros no toca la barra');
    });

    test('el panel marca el aparato con la misma clave que lee analitica.js', () => {
      const staff = readFileSync(join(import.meta.dirname, '..', 'web', 'scripts', 'staff.js'), 'utf8');
      const clave = /const INTERNO = '([^']+)'/.exec(staff)?.[1];
      assert.ok(clave, 'staff.js: falta la constante INTERNO');
      assert.match(staff, /async function signedIn\([^)]*\) \{[^}]*writeLocal\(INTERNO, '1'\)/, 'staff.js: al entrar debe marcar el aparato');
      assert.equal(interno(correr('https://voidarcadecy.com/', '', { guardado: { [clave]: '1' } })), 'internal');
    });
  });
});

// No depende de la construcción: corre web/scripts/landing.js con una página de mentira, toca
// enlaces y mira qué le llega a Google (medir) y a nuestro conteo (/api/evento).
describe('landing.js: clics de contacto, del Pase y de redes', () => {
  const codigo = readFileSync(join(import.meta.dirname, '..', 'web', 'scripts', 'landing.js'), 'utf8');

  function abrir(pagina = 'https://voidarcadecy.com/') {
    const oyentes = {};
    const medidos = [];
    const contados = [];
    const lugar = new URL(pagina);
    const contexto = {
      location: { host: lugar.host, pathname: lugar.pathname },
      document: {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: (tipo, fn) => { (oyentes[tipo] ??= []).push(fn); },
      },
      navigator: { sendBeacon: (ruta, blob) => contados.push([ruta, JSON.parse(blob.partes.join('')), blob.type]) },
      Blob: class { constructor(partes, o) { this.partes = partes; this.type = o.type; } },
      matchMedia: () => ({ matches: false }),
      voidAnalitica: { medir: (evento, datos) => medidos.push([evento, JSON.parse(JSON.stringify(datos ?? {}))]) },
      JSON,
    };
    contexto.window = contexto;
    runInNewContext(codigo, contexto);
    /** Toca un enlace a `href`, con atributos opcionales (data-clic). */
    const tocar = (href, attrs = {}) => {
      const u = new URL(href, lugar);
      const a = { protocol: u.protocol, hostname: u.hostname, host: u.host, pathname: u.pathname, getAttribute: (k) => attrs[k] ?? null };
      a.closest = (s) => (s === 'a[href]' ? a : null);
      for (const fn of oyentes.click) fn({ target: a });
    };
    const avisar = (tipo) => { for (const fn of oyentes['void:evento']) fn({ detail: tipo }); };
    return { tocar, avisar, medidos, contados };
  }

  test('cada enlace manda su evento y el mismo tipo al conteo propio', () => {
    const p = abrir();
    const casos = [
      ['https://wa.me/573001234567', {}, 'clic_contacto', { tipo: 'whatsapp' }, 'whatsapp'],
      ['tel:+573001234567', {}, 'clic_contacto', { tipo: 'llamar' }, 'llamar'],
      ['https://maps.app.goo.gl/abc', {}, 'clic_contacto', { tipo: 'llegar' }, 'llegar'],
      ['https://maps.app.goo.gl/abc', { 'data-clic': 'resena' }, 'clic_contacto', { tipo: 'resena' }, 'resena'],
      ['/pase/', {}, 'clic_pase', {}, 'pase'],
      ['https://www.instagram.com/voidarcadecy/', {}, 'clic_red', { tipo: 'instagram' }, 'instagram'],
      ['https://www.tiktok.com/@voidarcadecy', {}, 'clic_red', { tipo: 'tiktok' }, 'tiktok'],
      ['https://www.facebook.com/profile.php?id=1', {}, 'clic_red', { tipo: 'facebook' }, 'facebook'],
    ];
    for (const [href, attrs] of casos) p.tocar(href, attrs);
    assert.deepEqual(p.medidos, casos.map(([, , evento, datos]) => [evento, datos]));
    assert.deepEqual(p.contados, casos.map(([, , , , tipo]) => ['/api/evento', { tipo }, 'application/json']));
  });

  test('la reserva (aviso de reservas.js) es contacto', () => {
    const p = abrir();
    p.avisar('reserva');
    assert.deepEqual(p.medidos, [['clic_contacto', { tipo: 'reserva' }]]);
    assert.deepEqual(p.contados, [['/api/evento', { tipo: 'reserva' }, 'application/json']]);
  });

  test('lo demás no se cuenta', () => {
    const p = abrir('https://voidarcadecy.com/pase/');
    p.tocar('/pase/');                          // ya está en /pase/
    p.tocar('/menu/');
    p.tocar('/#tarifas');
    p.tocar('https://otro.example.com/pase/');
    p.tocar('https://maps.app.goo.gl/abc', { 'data-clic': 'inventado' });
    p.avisar('otro');
    assert.deepEqual([p.medidos, p.contados], [[], []]);
  });

  test('todo tipo que manda la página lo acepta /api/evento, y nada más', async () => {
    const { TIPOS } = await import('../infra/evento.mjs');
    // Las dos direcciones: todo tipo de TIPOS se cuenta, y nada que landing.js pueda contar falta en
    // TIPOS. Para lo segundo se prueba cada texto entre comillas del conteo de clics (CONTACTO, los
    // valores de REDES, 'pase', lo que devuelve tipoDe…): lo que landing.js acepte debe estar en TIPOS.
    const conteo = codigo.slice(codigo.indexOf('---------- 5. Conteo de clics'), codigo.indexOf('---------- 6. Clips de video'));
    const textos = [...conteo.matchAll(/'([^'\\]*)'/g)].map((m) => m[1]);
    assert.ok(textos.includes('instagram') && textos.includes('resena'), 'no se encontró el conteo de clics en landing.js');
    const p = abrir();
    for (const tipo of new Set([...TIPOS, ...textos, 'otro'])) p.avisar(tipo);
    const contados = p.contados.map(([, c]) => c.tipo);
    assert.deepEqual(contados.filter((t) => !TIPOS.includes(t)), [], 'landing.js cuenta tipos que infra/evento.mjs (TIPOS) rechaza');
    assert.deepEqual(TIPOS.filter((t) => !contados.includes(t)), [], 'infra/evento.mjs (TIPOS) acepta tipos que landing.js no cuenta');
    assert.equal(contados.length, TIPOS.length, 'landing.js y infra/evento.mjs deben tener la misma lista');
  });
});
