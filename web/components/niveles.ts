// Nivel de los títulos de una sección. En la portada cada sección va en h2; en una
// página propia (p. ej. /menu/) se pasa nivel="h1" y los títulos de adentro suben también.
export type Nivel = 'h1' | 'h2';

/** Título que va `saltos` niveles por debajo del de la sección. */
export const bajo = (nivel: Nivel, saltos = 1) => `h${Number(nivel[1]) + saltos}` as 'h2' | 'h3' | 'h4';
