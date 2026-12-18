// Lee de web.yaml la función Rutas y las CSP de CloudFront, para que el servidor local
// (local.mjs) y la revisión (revisar.mjs) usen exactamente lo mismo que producción.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const yaml = readFileSync(join(import.meta.dirname, 'web.yaml'), 'utf8');
const bloque = (nombre) => yaml.split(new RegExp(`^  ${nombre}:\\n`, 'm'))[1].split(/^  [\w#]/m)[0];
const csp = (nombre) => /ContentSecurityPolicy: "(.+)"/.exec(bloque(nombre))[1];

export const CSP = { sitio: csp('CabecerasSitio'), staff: csp('CabecerasStaff'), api: csp('CabecerasApi') };

/** La CSP que le toca a una ruta, según los comportamientos de la distribución. */
export function cspDe(ruta) {
  if (ruta.startsWith('/api/')) return CSP.api;
  return ruta.startsWith('/staff') ? CSP.staff : CSP.sitio;
}

/** El handler de una función de CloudFront de web.yaml (Rutas, Ip), con el dominio puesto. */
export function funcionDe(nombre, dominio = '') {
  const codigo = bloque(nombre).split(/FunctionCode: (?:!Sub )?\|\n/)[1].split(/^      \w/m)[0];
  return new Function(`'use strict';${codigo.replaceAll('${Dominio}', dominio)}\nreturn handler;`)();
}

/** La función Rutas tal como corre en CloudFront: (url, host) -> { redirige } | { archivo }. */
export function crearRutas(dominio = '') {
  const handler = funcionDe('Rutas', dominio);
  return ({ pathname, search }, host = '') => {
    const r = handler({
      request: { uri: pathname, rawQueryString: () => search.slice(1) || undefined, headers: { host: { value: host } } },
    });
    return r.statusCode ? { estado: r.statusCode, redirige: r.headers.location.value } : { archivo: r.uri };
  };
}
