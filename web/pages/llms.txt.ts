// llms.txt: resumen corto del negocio para asistentes de IA. Todo sale de web/data.
import { negocio, pesos, rangoHorario } from '../data/negocio';
import { estaciones, jugadorExtra, juegosMesa } from '../data/tarifas';
import { paginas } from '../data/paginas';
import { preguntas } from '../data/preguntas';

const { calle, ciudad, departamento } = negocio.direccion;
const tarifas = Object.values(estaciones).map(
  (e) => `- ${e.nombre}: ${e.tiempos.map((t) => `${pesos(t.precio)} por ${t.minutos === 60 ? '1 hora' : `${t.minutos} minutos`}`).join(', ')}`,
);
const pase = preguntas.inicio.find((p) => p.pregunta.includes('Pase VOID'))!;

export const GET = () =>
  new Response(`# ${negocio.nombre}

> ${negocio.nombreLargo}: consolas, PC gamer y simulador de carreras por horas, con comida, snacks y bebidas, en ${ciudad}, ${departamento}, Colombia.

- Dirección: ${calle}, ${ciudad}, ${departamento}, Colombia (${negocio.mapa})
- Horario: todos los días, también domingos y festivos, de ${rangoHorario}
- WhatsApp: +${negocio.telefono}
- Pagos: ${negocio.pagos.join(' y ').toLowerCase()}. Precios en pesos colombianos (COP).
- Redes: ${Object.values(negocio.redes).join(' , ')}

## Tarifas de juego

${tarifas.join('\n')}
- ${jugadorExtra.nombre}: ${pesos(jugadorExtra.precio)} por hora
- ${juegosMesa.nombre}: ${pesos(juegosMesa.precio)} sin consumo; con consumo solo se paga lo que se consume

## Pase VOID

${pase.respuesta}

## Páginas

${Object.values(paginas).map((p) => `- [${p.nombre}](${negocio.url}${p.ruta}): ${p.resumen}`).join('\n')}
`);
