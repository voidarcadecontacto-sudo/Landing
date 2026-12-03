// Paquetes de Void Arcade Party. De aquí salen las tarjetas, la tabla comparativa,
// los mensajes de WhatsApp y los datos para Google. No tienen precio: se cotizan.

export interface Paquete {
  nombre: string;
  personas: number;
  horas: number;
  /** Lo que muestra la tarjeta. */
  incluye: string[];
  destacado?: boolean;
  /** Filas de la tabla comparativa. Sin valor = "No incluye". */
  torneo: string;
  bebidas?: string;
  snacks?: string;
  premios: string;
  fotos: string;
  /** Descripción para Google (schema.org). */
  descripcion: string;
}

export const paquetes: Paquete[] = [
  {
    nombre: 'Alfa',
    personas: 10,
    horas: 3,
    incluye: ['Mini torneo', 'Challenge del simulador', 'Fotos grupales', 'Premio de tiempo de juego'],
    torneo: 'Mini torneo',
    premios: 'Tiempo de juego',
    fotos: 'Fotos grupales',
    descripcion: 'Local privado, mini torneo, challenge del simulador y fotos grupales.',
  },
  {
    nombre: 'Beta',
    personas: 14,
    horas: 4,
    incluye: [
      'Torneo organizado',
      'Challenge del simulador',
      '1 bebida y 1 snack por persona',
      'Video resumen corto',
      'Premio de tiempo de juego + snacks',
    ],
    destacado: true,
    torneo: 'Torneo organizado',
    bebidas: '1 por persona',
    snacks: '1 por persona',
    premios: 'Tiempo de juego + snacks',
    fotos: 'Fotos y video resumen corto',
    descripcion:
      'Local privado, torneo organizado, challenge del simulador, bebida y snack por persona, video resumen.',
  },
  {
    nombre: 'Gamma',
    personas: 18,
    horas: 5,
    incluye: [
      'Torneo principal + mini torneo',
      'Challenge del simulador',
      '1 bebida y 2 snacks por persona',
      'Video resumen del evento',
      'Premio + pin o llavero',
    ],
    torneo: 'Torneo principal + mini torneo',
    bebidas: '1 por persona',
    snacks: '2 por persona',
    premios: 'Tiempo de juego + snack + pin o llavero',
    fotos: 'Fotos y video resumen del evento',
    descripcion:
      'Local privado, torneo principal y mini torneo, bebida y dos snacks por persona, video del evento y premio.',
  },
];

/** Lo que pedimos para una cotización a la medida. */
export const datosCotizacion = [
  'Cuántas personas o niños asistirían, y qué edades tienen',
  'Cuántas horas necesitan el espacio',
  'La fecha y la hora del evento',
  'Si lo quieren completamente privado',
  'Si desean torneo organizado, challenge del simulador, premios, música, fotos o video',
  'Cómo quieren la decoración',
  'Si ustedes llevan la torta, bebidas, snacks y comida, o prefieren que nos encarguemos',
];

export const mensajeFiesta = '¡Hola Void Arcade! Quiero cotizar una fiesta o evento privado.';
export const mensajeLan = '¡Hola Void Arcade! Quiero cotizar una Party LAN nocturna.';
