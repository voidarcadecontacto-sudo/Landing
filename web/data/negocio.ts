// Datos del negocio. ÚNICO lugar donde se cambian: páginas, datos para Google,
// sitemap, llms.txt y enlaces de WhatsApp salen de aquí.
import temporadaJson from '../../config/temporada.json';

export const negocio = {
  nombre: 'Void Arcade',
  nombreLargo: 'Void Arcade Sala de Juegos y Simuladores',
  lema: 'Sala de juegos y simuladores en Facatativá',
  url: 'https://voidarcadecy.com',
  telefono: '573103420856',
  direccion: { calle: 'Calle 4 #3-81', ciudad: 'Facatativá', departamento: 'Cundinamarca', pais: 'CO' },
  mapa: 'https://maps.app.goo.gl/v4W4zqx5ZFjjnoeG9',
  /** El pin de la ficha de Google Maps. */
  geo: { latitud: 4.8097623, longitud: -74.3523867 },
  horario: { abre: '09:00', cierra: '23:00', texto: 'Todos los días, 9:00 a.m. a 11:00 p.m.' },
  pagos: ['Efectivo', 'Transferencia'],
  redes: {
    instagram: 'https://www.instagram.com/voidarcadecy/',
    tiktok: 'https://www.tiktok.com/@voidarcadecy',
    facebook: 'https://www.facebook.com/profile.php?id=61593139452561',
  },
} as const;

/** Datos legales de /privacidad/. Los que estén vacíos no se muestran: llénalos solo con datos reales. */
export const legal: { razonSocial: string; nit: string; correoDatos: string } = {
  razonSocial: '',
  nit: '',
  correoDatos: '',
};

/** Fechas del Pase VOID, inclusive y en hora de Bogotá (config/temporada.json). */
export const temporada = temporadaJson;

/** Dirección de la API del Pase cuando vive en otro dominio. Vacía = mismo sitio. */
export const apiPase: string = import.meta.env.PUBLIC_API_PASE ?? '';

/** Enlace de WhatsApp, con mensaje opcional ya escrito. */
export function whatsapp(mensaje?: string): string {
  return `https://wa.me/${negocio.telefono}${mensaje ? `?text=${encodeURIComponent(mensaje)}` : ''}`;
}

/** "310 342 0856", como se escribe en Colombia (sin el 57). */
export const telefonoVisible = negocio.telefono.slice(2).replace(/(\d{3})(\d{3})(\d{4})/, '$1 $2 $3');
/** Enlace para llamar. */
export const llamar = `tel:+${negocio.telefono}`;

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/** "2026-12-03" -> "3 de diciembre de 2026" */
export function fechaLarga(iso: string, conAnio = true): string {
  const [a, m, d] = iso.split('-').map(Number);
  return `${d} de ${MESES[m - 1]}${conAnio ? ` de ${a}` : ''}`;
}

/** 12000 -> "$12.000" */
export const pesos = (n: number): string => `$${String(n).replace(/\B(?=(\d{3})+$)/g, '.')}`;

/** "23:00" -> "11:00 p.m." */
const hora12 = (h: string): string => {
  const [hh, mm] = h.split(':').map(Number);
  return `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'a.m.' : 'p.m.'}`;
};

/** "9:00 a.m. a 11:00 p.m." (sale de negocio.horario). */
export const rangoHorario = `${hora12(negocio.horario.abre)} a ${hora12(negocio.horario.cierra)}`;

/** Horas de atención al día. */
export const horasDiarias = parseInt(negocio.horario.cierra) - parseInt(negocio.horario.abre);

/** "tarifas" -> "#tarifas" en el inicio, "/#tarifas" en las demás páginas. Uso: ancla('tarifas', Astro.url.pathname) */
export const ancla = (id: string, ruta: string): string => (ruta === '/' ? `#${id}` : `/#${id}`);
