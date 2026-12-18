// Páginas que pueden salir en Google. De aquí salen los títulos, las descripciones, la ruta
// de navegación, "Sigue por aquí", sitemap.xml y llms.txt. Si agregas una página, agrégala
// aquí y en CARPETAS de infra/web.yaml. Límites: título 60 letras, descripción 155.
import { fechaLarga, negocio, pesos, temporada } from './negocio';
import { estaciones, horaDesde, precioHora } from './tarifas';
import { cocina, especialidad } from './menu';
import { paquetes } from './fiestas';
import { torneos } from './torneos';

export interface Pagina {
  /** Ruta con barra final. */
  ruta: string;
  /** Nombre corto: enlaces y ruta de navegación. */
  nombre: string;
  titulo: string;
  descripcion: string;
  /** Una frase para las tarjetas de "Sigue por aquí". */
  resumen: string;
  /** Archivos con el contenido de la página: su última fecha en git es el lastmod del sitemap. */
  fuentes: string[];
}

const desde = (precios: number[]) => pesos(Math.min(...precios));
const { simulador } = estaciones;
/** "10, 14 o 18" */
export const grupos = paquetes.map((p) => p.personas).join(', ').replace(/, (\d+)$/, ' o $1');

export const paginas = {
  inicio: {
    ruta: '/',
    nombre: 'Inicio',
    titulo: 'Videojuegos y simuladores en Facatativá | Void Arcade',
    descripcion: `Videojuegos por horas en Facatativá: Xbox, Switch 2, PC gamer y simulador desde ${pesos(horaDesde)}. Torneos y fiestas de cumpleaños. Abierto todos los días.`,
    resumen: 'Tarifas de todas las estaciones, fotos del lugar, reservas y cómo llegar.',
    fuentes: ['web/pages/index.astro', 'web/components', 'web/data', 'config/temporada.json'],
  },
  menu: {
    ruta: '/menu/',
    nombre: 'Menú',
    titulo: 'Menú y precios: ramen, bubble tea y snacks | Void Arcade',
    descripcion: `Menú con precios de Void Arcade, sala de videojuegos en Facatativá: ${especialidad.nombre.toLowerCase()} a ${pesos(especialidad.precio)}, comida desde ${desde(cocina.productos.map((p) => p.precio))}, bebidas y snacks.`,
    resumen: 'Ramen, hamburguesa, picada de panceta, bubble tea, bebidas y snacks, con todos los precios.',
    fuentes: ['web/pages/menu', 'web/components/Menu.astro', 'web/data/menu.ts', 'web/data/preguntas.ts'],
  },
  simulador: {
    ruta: '/simulador/',
    nombre: 'Simulador',
    titulo: 'Simulador de carreras en Facatativá | Void Arcade',
    descripcion: `Maneja el simulador de Void Arcade, sala de videojuegos en Facatativá: ${simulador.tiempos.map((t) => `${t.minutos === 60 ? '1 hora' : `${t.minutos} min`} ${pesos(t.precio)}`).join(', ')}. Mira cómo apartarlo.`,
    resumen: `Por 15 minutos, media hora o una hora completa a ${pesos(precioHora(simulador))}.`,
    fuentes: ['web/pages/simulador', 'web/components/Reservas.astro', 'web/data/tarifas.ts', 'web/data/preguntas.ts'],
  },
  fiestas: {
    ruta: '/fiestas/',
    nombre: 'Fiestas',
    titulo: 'Fiestas de cumpleaños y eventos en Facatativá | Void Arcade',
    descripcion: `Tu cumpleaños con videojuegos en Facatativá: local privado para hasta ${grupos} personas, torneo y challenge del simulador. Pide tu cotización.`,
    resumen: 'Cumpleaños y eventos con el local privado, cotización a la medida y Party LAN nocturna.',
    fuentes: ['web/pages/fiestas', 'web/components/Fiestas.astro', 'web/data/fiestas.ts', 'web/data/preguntas.ts'],
  },
  torneos: {
    ruta: '/torneos/',
    nombre: 'Torneos',
    titulo: 'Torneos de videojuegos en Facatativá | Void Arcade',
    descripcion: `Torneos de videojuegos en Void Arcade, Facatativá. El último: ${torneos[0].nombre}, con inscripción de ${pesos(torneos[0].inscripcion)}. Entérate del próximo.`,
    resumen: 'Cómo son, cuánto valió la última inscripción y cómo enterarte del próximo.',
    fuentes: ['web/pages/torneos', 'web/components/Torneos.astro', 'web/data/torneos.ts', 'web/data/preguntas.ts'],
  },
  pase: {
    ruta: '/pase/',
    nombre: 'Pase VOID',
    titulo: 'Pase VOID: consulta tus sellos y el ranking | Void Arcade',
    descripcion: `Consulta tu Pase VOID con tu teléfono, @instagram o número de tarjeta: sellos, premios y ranking. Del ${fechaLarga(temporada.inicio, false)} al ${fechaLarga(temporada.fin)}.`,
    resumen: 'Tarjeta de sellos virtual: junta sellos en caja y cámbialos por premios.',
    fuentes: ['web/pages/pase', 'config/temporada.json'],
  },
  privacidad: {
    ruta: '/privacidad/',
    nombre: 'Privacidad',
    titulo: 'Privacidad y datos personales | Void Arcade',
    descripcion: 'Qué datos guarda Void Arcade en el Pase VOID, para qué los usa, dónde están y cómo pedir que los corrijan o los borren.',
    resumen: 'Qué datos guardamos, para qué y cómo pedir que los corrijamos o los borremos.',
    fuentes: ['web/pages/privacidad', 'web/data/negocio.ts', 'config/temporada.json'],
  },
} satisfies Record<string, Pagina>;
