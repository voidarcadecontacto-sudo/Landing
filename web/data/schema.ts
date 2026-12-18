// Datos estructurados (schema.org) para Google. Todo se arma con los datos del sitio:
// aquí no se escribe ningún precio. Cada página pasa los nodos que necesita a <Base schema={[...]}>.
import { negocio } from './negocio';
import { estaciones, juegosMesa } from './tarifas';
import { especialidad, cocina, categorias, toppings, type Producto } from './menu';
import { paquetes } from './fiestas';
import type { Torneo } from './torneos';
import type { Pagina } from './paginas';
import type { Pregunta } from './preguntas';

type Nodo = Record<string, unknown>;

const url = `${negocio.url}/`;
export const idNegocio = `${url}#negocio`;
export const idSitio = `${url}#sitio`;

const oferta = (name: string, price: number): Nodo => ({ '@type': 'Offer', name, price, priceCurrency: 'COP' });

/** Estaciones de juego con su precio por tiempo. */
export const catalogoEstaciones = (): Nodo => ({
  '@type': 'OfferCatalog',
  name: 'Estaciones de juego por hora',
  itemListElement: [
    ...Object.values(estaciones).flatMap((e) =>
      e.tiempos.map((t) => oferta(`${e.nombre} · ${t.minutos === 60 ? '1 hora' : `${t.minutos} minutos`}`, t.precio)),
    ),
    oferta(`${juegosMesa.nombre} · sin consumo`, juegosMesa.precio),
  ],
});

/** Paquetes de fiesta (se cotizan, no llevan precio). */
export const catalogoFiestas = (): Nodo => ({
  '@type': 'OfferCatalog',
  name: 'Void Arcade Party — fiestas y eventos privados',
  itemListElement: paquetes.map((p) => ({
    '@type': 'Offer',
    name: `Paquete ${p.nombre} — hasta ${p.personas} personas, ${p.horas} horas`,
    description: p.descripcion,
    availability: 'https://schema.org/InStock',
  })),
});

const direccion: Nodo = {
  '@type': 'PostalAddress',
  streetAddress: negocio.direccion.calle,
  addressLocality: negocio.direccion.ciudad,
  addressRegion: negocio.direccion.departamento,
  addressCountry: negocio.direccion.pais,
};

/** El negocio. Mismo @id en todas las páginas; los catálogos completos solo van en la portada. */
export const nodoNegocio = (catalogos: Nodo[] = [catalogoEstaciones(), catalogoFiestas()]): Nodo => ({
  '@type': ['LocalBusiness', 'EntertainmentBusiness'],
  '@id': idNegocio,
  name: negocio.nombre,
  alternateName: negocio.nombreLargo,
  description:
    `${negocio.lema}. Consolas Xbox, Nintendo Switch 2, PC gamer, simulador de carreras, snacks y bebidas.`,
  url,
  logo: `${url}img/icon-512.png`,
  // Fotos reales del local: Google las prefiere a una ilustración.
  image: ['img/sitio/que-es-1200', 'img/fotos/evento-lleno-1200', 'img/fotos/consolas-800'].map((f) => `${url}${f}.webp`),
  telephone: `+${negocio.telefono}`,
  priceRange: '$',
  currenciesAccepted: 'COP',
  paymentAccepted: negocio.pagos.join(', '),
  address: direccion,
  geo: { '@type': 'GeoCoordinates', latitude: negocio.geo.latitud, longitude: negocio.geo.longitud },
  hasMap: negocio.mapa,
  openingHoursSpecification: [
    {
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      opens: negocio.horario.abre,
      closes: negocio.horario.cierra,
    },
  ],
  sameAs: Object.values(negocio.redes),
  ...(catalogos.length && { hasOfferCatalog: catalogos }),
});

/** El sitio web. */
export const nodoSitio = (): Nodo => ({
  '@type': 'WebSite',
  '@id': idSitio,
  url,
  name: negocio.nombre,
  inLanguage: 'es-CO',
  publisher: { '@id': idNegocio },
});

/** Página interior, con su ruta de navegación (Inicio > Página). */
export const nodoPagina = (p: Pagina): Nodo => ({
  '@type': 'WebPage',
  '@id': `${negocio.url}${p.ruta}#pagina`,
  url: `${negocio.url}${p.ruta}`,
  name: p.titulo,
  description: p.descripcion,
  inLanguage: 'es-CO',
  isPartOf: { '@id': idSitio },
  about: { '@id': idNegocio },
  breadcrumb: {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: url },
      { '@type': 'ListItem', position: 2, name: p.nombre, item: `${negocio.url}${p.ruta}` },
    ],
  },
});

/** Un servicio del negocio, con sus ofertas o su catálogo. */
export const nodoServicio = (ruta: string, name: string, serviceType: string, extra: Nodo): Nodo => ({
  '@type': 'Service',
  '@id': `${negocio.url}${ruta}#servicio`,
  url: `${negocio.url}${ruta}`,
  name,
  serviceType,
  provider: { '@id': idNegocio },
  areaServed: { '@type': 'City', name: negocio.direccion.ciudad },
  ...extra,
});

/** El simulador con su precio por tiempo. */
export const nodoSimulador = (ruta: string): Nodo =>
  nodoServicio(ruta, estaciones.simulador.nombre, 'Simulador de carreras por tiempo', {
    offers: estaciones.simulador.tiempos.map((t) => oferta(t.minutos === 60 ? '1 hora' : `${t.minutos} minutos`, t.precio)),
  });

/** Torneos con fecha (data/torneos.ts, `inicio`) que no han pasado. Hoy en Bogotá, al construir. */
export const nodosEventos = (torneos: Torneo[], ruta: string): Nodo[] => {
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  return torneos.flatMap((t) =>
    t.inicio && (t.fin ?? t.inicio) >= hoy
      ? [{
          '@type': 'Event',
          name: t.nombre,
          startDate: t.inicio,
          endDate: t.fin ?? t.inicio,
          eventStatus: 'https://schema.org/EventScheduled',
          eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
          image: `${negocio.url}${t.foto.base}-1200.webp`,
          location: { '@type': 'Place', name: negocio.nombre, address: direccion },
          organizer: { '@id': idNegocio },
          offers: { ...oferta('Inscripción', t.inscripcion), url: `${negocio.url}${ruta}` },
        }]
      : [],
  );
};

/** Las mismas preguntas que se ven en la página, palabra por palabra. */
export const nodoPreguntas = (preguntas: Pregunta[]): Nodo => ({
  '@type': 'FAQPage',
  '@id': `${url}#preguntas`,
  mainEntity: preguntas.map((p) => ({
    '@type': 'Question',
    name: p.pregunta,
    acceptedAnswer: { '@type': 'Answer', text: p.respuesta },
  })),
});

const seccionMenu = (name: string, productos: Producto[], description?: string): Nodo => ({
  '@type': 'MenuSection',
  name,
  description,
  hasMenuItem: productos.map((p) => ({
    '@type': 'MenuItem',
    name: p.nombre,
    description: p.detalle,
    offers: { '@type': 'Offer', price: p.precio, priceCurrency: 'COP' },
  })),
});

/** El menú completo, para la página del menú. */
export const nodoMenu = (ruta = '/menu/'): Nodo => ({
  '@type': 'Menu',
  '@id': `${negocio.url}${ruta}#carta`,
  url: `${negocio.url}${ruta}`,
  name: `Menú de ${negocio.nombre}`,
  inLanguage: 'es-CO',
  provider: { '@id': idNegocio },
  hasMenuSection: [
    seccionMenu('La especialidad de la casa', [especialidad]),
    seccionMenu(cocina.titulo, cocina.productos),
    seccionMenu(
      'Toppings para el ramen',
      toppings.lista.map((nombre) => ({ nombre, precio: nombre === 'Gyozas' ? toppings.precioGyozas : toppings.precio })),
    ),
    ...categorias.map((c) => seccionMenu(c.titulo, c.productos, c.soloAdultos ? 'Solo mayores de 18 años.' : undefined)),
  ],
});
