// Datos del negocio. ÚNICO lugar donde se cambian: páginas, datos para Google,
// sitemap, llms.txt y enlaces de WhatsApp salen de aquí.
import temporadaJson from '../../config/temporada.json';

export const negocio = {
  nombre: 'Void Arcade',
  nombreLargo: 'Void Arcade Cyber y Sala de Juegos',
  url: 'https://voidarcadecy.com',
  telefono: '573103420856',
  direccion: { calle: 'Calle 4 #3-77', ciudad: 'Facatativá', departamento: 'Cundinamarca', pais: 'CO' },
  mapa: 'https://maps.app.goo.gl/v4W4zqx5ZFjjnoeG9',
  horario: { abre: '10:00', cierra: '21:00', texto: 'Todos los días, 10:00 a.m. a 9:00 p.m.' },
  pagos: ['Efectivo', 'Transferencia'],
  redes: {
    instagram: 'https://www.instagram.com/voidarcadecy/',
    tiktok: 'https://www.tiktok.com/@voidarcadecy',
    facebook: 'https://www.facebook.com/profile.php?id=61593139452561',
  },
} as const;

/** Fechas del Pase VOID, inclusive y en hora de Bogotá (config/temporada.json). */
export const temporada = temporadaJson;

/** Dirección de la API del Pase cuando vive en otro dominio. Vacía = mismo sitio. */
export const apiPase: string = import.meta.env.PUBLIC_API_PASE ?? '';

/** Enlace de WhatsApp, con mensaje opcional ya escrito. */
export function whatsapp(mensaje?: string): string {
  return `https://wa.me/${negocio.telefono}${mensaje ? `?text=${encodeURIComponent(mensaje)}` : ''}`;
}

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
