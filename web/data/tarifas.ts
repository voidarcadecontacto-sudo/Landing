// Tarifas de juego. ÚNICO lugar donde se escriben: de aquí salen las tarjetas de
// la página, los textos que mencionan un precio y los datos para Google.
// Precios en pesos colombianos, enteros.

export interface Tiempo {
  minutos: 15 | 30 | 60;
  precio: number;
}

export interface Estacion {
  nombre: string;
  tiempos: Tiempo[];
}

const porHora = (nombre: string, precio: number): Estacion => ({ nombre, tiempos: [{ minutos: 60, precio }] });

export const estaciones = {
  xbox360: porHora('Xbox 360', 3000),
  xboxSeriesS: porHora('Xbox Series S', 7000),
  switch2: porHora('Nintendo Switch 2', 7000),
  pc1: porHora('PC Gamer 1', 7000),
  pc2: porHora('PC Gamer 2', 9000),
  simulador: {
    nombre: 'Simulador de carreras',
    tiempos: [
      { minutos: 15, precio: 4000 },
      { minutos: 30, precio: 7000 },
      { minutos: 60, precio: 12000 },
    ],
  },
} satisfies Record<string, Estacion>;

/** Por cada jugador o control adicional, por hora. */
export const jugadorExtra = { nombre: 'Jugador o control extra', precio: 1000 };

/** Precio sin consumo. Con consumo solo se paga lo que se consume. */
export const juegosMesa = { nombre: 'Juegos de mesa', precio: 15000 };

/** Precio de una hora en esa estación. */
export const precioHora = (e: Estacion): number => e.tiempos.find((t) => t.minutos === 60)!.precio;

/** La hora más barata: para los "desde $X la hora". */
export const horaDesde = Math.min(...Object.values(estaciones).map(precioHora));

/** Lo que se juega en Void (tira de texto debajo del inicio). */
export const juegos = [
  'Xbox Series S',
  'Xbox 360',
  'Nintendo Switch 2',
  'PC Gamer',
  'Simulador de carreras',
  'FC 26',
  'Mario Kart',
  'Gears of War',
  'GTA VI',
];
