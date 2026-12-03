// Los accesos de /enlaces/ (la bio de Instagram). No cambies el orden ni los destinos sin el
// visto bueno del dueño. En `grupo: 'redes'` van seguidos: se muestran en una sola fila.
import { negocio, whatsapp } from './negocio';

export interface Enlace {
  texto: string;
  /** Icono de la hoja (components/Iconos.astro). */
  icono?: string;
  /** En lugar del icono, un dibujo de 48x48 de public/img/pixel. Estos botones van de a dos. */
  dibujo?: string;
  href: string;
  /** Clase del botón cuando se destaca. */
  clase?: 'btn--primary' | 'btn--ghost';
  grupo?: 'redes';
}

export const enlaces: Enlace[] = [
  { texto: 'Escríbenos por WhatsApp', icono: 'wa', href: whatsapp(), clase: 'btn--primary' },
  { texto: 'Pase VOID · consulta tus sellos', icono: 'ticket', href: '/pase/', clase: 'btn--ghost' },
  { texto: 'Tarifas de juego', dibujo: 'est-mando', href: '/#tarifas' },
  { texto: 'Menú de snacks y bebidas', dibujo: 'com-bubble', href: '/menu/' },
  { texto: 'Instagram', icono: 'ig', href: negocio.redes.instagram, grupo: 'redes' },
  { texto: 'TikTok', icono: 'tt', href: negocio.redes.tiktok, grupo: 'redes' },
  { texto: 'Facebook', icono: 'fb', href: negocio.redes.facebook, grupo: 'redes' },
  { texto: 'Fiestas y eventos privados', dibujo: 'com-dulce', href: '/fiestas/' },
  { texto: 'Reservar o alquilar el local', dibujo: 'est-silla', href: '/#reservas' },
  { texto: 'Cómo llegar y calificarnos', icono: 'pin', href: '/#ubicacion' },
];

/** Atributos de un enlace que sale del sitio. */
export const externo = (href: string) => (href.startsWith('http') ? { target: '_blank', rel: 'noopener' } : {});
