// Torneos. Cuando haya uno nuevo, agrégalo de primero en la lista.

export interface Torneo {
  nombre: string;
  /** Tal como se anuncia, p. ej. "26 y 27 de septiembre". */
  fechas: string;
  /** Solo si ya hay fecha anunciada, año-mes-día ("2027-02-14"). Mientras no pase, Google lo recibe como evento. */
  inicio?: string;
  /** Último día, si dura más de uno. */
  fin?: string;
  estado: string;
  /** Inscripción en pesos. */
  inscripcion: number;
  foto: { base: string; alt: string };
}

export const torneos: Torneo[] = [
  {
    nombre: 'Torneo de FC 26',
    fechas: '26 y 27 de septiembre',
    estado: 'Ya se jugó',
    inscripcion: 15000,
    foto: {
      base: '/img/fotos/ganadores',
      alt: 'Cuatro finalistas de un torneo de Void Arcade posando con sus premios',
    },
  },
];
