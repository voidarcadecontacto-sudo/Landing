// Preguntas frecuentes de cada página. Las cifras salen de los demás archivos de datos.
// Solo se responde lo que ya dice el sitio: nada de edades, capacidad ni promesas nuevas.
import { fechaLarga, negocio, pesos, rangoHorario, temporada } from './negocio';
import { estaciones, jugadorExtra, precioHora } from './tarifas';
import { categorias, cocina, especialidad, toppings } from './menu';
import { paquetes } from './fiestas';
import { torneos } from './torneos';
import { compraSelloComida } from './pase';

export interface Pregunta {
  pregunta: string;
  respuesta: string;
  enlace?: { texto: string; href: string };
}

/** ["a", "b", "c"] -> "a, b y c" */
const lista = (x: (string | number)[]) => [x.slice(0, -1).join(', '), x.at(-1)].filter(Boolean).join(' y ');
const { calle, ciudad, departamento } = negocio.direccion;
const { simulador, ...porHora } = estaciones;
const ultimo = torneos[0];

const donde: Pregunta = {
  pregunta: '¿Dónde queda y a qué hora abre?',
  respuesta: `En la ${calle} de ${ciudad}, ${departamento}. Abrimos todos los días, también domingos y festivos, de ${rangoHorario}`,
  enlace: { texto: 'Ver cómo llegar', href: negocio.mapa },
};
const pagos: Pregunta = {
  pregunta: '¿Cómo se paga?',
  respuesta: 'En efectivo o por transferencia. Todos los precios están en pesos colombianos.',
};

const cumpleanos = `Sí. Los paquetes traen el local privado, torneo de videojuegos y challenge del simulador, para hasta ${Math.max(...paquetes.map((p) => p.personas))} personas. La torta la pueden traer ustedes, y cada fiesta se cotiza.`;

export const preguntas = {
  inicio: [
    {
      pregunta: '¿Cuánto cuesta jugar en Void Arcade?',
      respuesta: `La hora vale ${lista(Object.values(porHora).map((e) => `${pesos(precioHora(e))} en ${e.nombre}`))}. El simulador de carreras cuesta ${lista(simulador.tiempos.map((t) => `${pesos(t.precio)} por ${t.minutos === 60 ? '1 hora' : `${t.minutos} minutos`}`))}. Cada jugador o control extra suma ${pesos(jugadorExtra.precio)} por hora.`,
    },
    {
      pregunta: '¿Dónde queda?',
      respuesta: `En la ${calle} de ${ciudad}, ${departamento}.`,
      enlace: donde.enlace,
    },
    {
      pregunta: '¿Qué horario tiene?',
      respuesta: `Abrimos todos los días, también domingos y festivos, de ${rangoHorario}`,
    },
    pagos,
    {
      pregunta: '¿Hay que reservar?',
      respuesta:
        'No hace falta: llegas, pagas tus horas y juegas. Para fines de semana y festivos es mejor apartar con anticipación, y para grupos grandes o torneos escríbenos antes por WhatsApp.',
      enlace: { texto: 'Aparta tu estación', href: '/#reservas' },
    },
    {
      pregunta: '¿Se puede celebrar un cumpleaños?',
      respuesta: cumpleanos,
      enlace: { texto: 'Ver los paquetes de fiesta', href: '/fiestas/' },
    },
    {
      pregunta: '¿Qué es el Pase VOID?',
      respuesta: `Es nuestra tarjeta virtual de 5 sellos, del ${fechaLarga(temporada.inicio)} al ${fechaLarga(temporada.fin)}. Ganas 1 sello por cada 2 horas pagadas y 1 por una comida de ${pesos(compraSelloComida)} o más. Con 3 sellos reclamas bebida y 1 hora; con 5, ramen y 2 horas, si al menos 2 son de comida.`,
      enlace: { texto: 'Consulta tus sellos', href: '/pase/' },
    },
  ],
  menu: [
    {
      pregunta: '¿Cuál es la especialidad de la casa?',
      respuesta: `El ${especialidad.nombre}, a ${pesos(especialidad.precio)}.`,
    },
    {
      pregunta: '¿Cuánto vale el ramen y qué le puedo poner?',
      respuesta: `${lista(cocina.productos.filter((p) => p.nombre.startsWith('Ramen')).map((p) => `${p.nombre}: ${pesos(p.precio)}`))}. Los toppings valen ${pesos(toppings.precio)} cada uno, menos las gyozas, que cuestan ${pesos(toppings.precioGyozas)}.`,
    },
    {
      pregunta: '¿Venden cerveza?',
      respuesta: `Sí, desde ${pesos(Math.min(...categorias.find((c) => c.id === 'cervezas')!.productos.map((p) => p.precio)))}, solo a mayores de 18 años.`,
    },
    {
      pregunta: '¿La comida suma para el Pase VOID?',
      respuesta: `Sí: una comida de ${pesos(compraSelloComida)} o más te da 1 sello durante la temporada, del ${fechaLarga(temporada.inicio)} al ${fechaLarga(temporada.fin)}.`,
      enlace: { texto: 'Cómo funciona el Pase', href: '/pase/#como-funciona' },
    },
    { ...pagos, respuesta: 'Pides en caja. Recibimos efectivo o transferencia, y los precios están en pesos colombianos.' },
    donde,
  ],
  simulador: [
    {
      pregunta: '¿Necesito reserva para el simulador?',
      respuesta:
        'No es obligatoria: puedes llegar, pagar tu tiempo y jugar. Si vienes un fin de semana o festivo, mejor apártalo con anticipación.',
    },
    {
      pregunta: '¿Cuándo queda confirmada la reserva?',
      respuesta: 'Cuando te respondamos por WhatsApp. El formulario solo arma el mensaje con tus datos para que lo envíes.',
    },
    {
      pregunta: '¿Puede estar en una fiesta?',
      respuesta: `Sí. Los paquetes ${lista(paquetes.map((p) => p.nombre))} traen challenge del simulador.`,
      enlace: { texto: 'Ver los paquetes de fiesta', href: '/fiestas/' },
    },
    pagos,
    donde,
  ],
  fiestas: [
    { pregunta: '¿Puedo celebrar un cumpleaños en Void Arcade?', respuesta: `${cumpleanos} Un anfitrión VOID dirige la fiesta de principio a fin.` },
    {
      pregunta: '¿Cuánto cuesta una fiesta?',
      respuesta: 'Cada evento se cotiza según el grupo, las horas y lo que quieras incluir. Escríbenos por WhatsApp y te pasamos el valor.',
    },
    {
      pregunta: '¿Para cuántas personas son los paquetes?',
      respuesta: `${lista(paquetes.map((p) => `${p.nombre} va hasta ${p.personas} personas (${p.horas} horas)`))}. Si ninguno te encaja, armamos una cotización a la medida.`,
    },
    {
      pregunta: '¿Podemos llevar la torta y la comida?',
      respuesta: 'Sí, normalmente las traen los anfitriones. También podemos gestionarlas y sumarlas a la cotización.',
    },
    {
      pregunta: '¿Se puede conocer el lugar antes?',
      respuesta: 'Sí. Escríbenos y coordinamos la visita para el día que te sirva.',
    },
    {
      pregunta: '¿Hacen eventos de noche?',
      respuesta: 'Sí: la Party LAN nocturna es después de las 11:00 p.m. Se agenda con anticipación y tiene un recargo por horario nocturno.',
    },
    donde,
  ],
  torneos: [
    {
      pregunta: '¿Cuándo es el próximo torneo?',
      respuesta: 'Lo anunciamos en Instagram. Si quieres que te avisemos, escríbenos por WhatsApp.',
      enlace: { texto: 'Síguenos en Instagram', href: negocio.redes.instagram },
    },
    {
      pregunta: '¿Cuánto cuesta inscribirse?',
      respuesta: `La inscripción del ${ultimo.nombre} (${ultimo.fechas}) fue de ${pesos(ultimo.inscripcion)}. La del próximo puede ser distinta: pregúntanos por WhatsApp.`,
    },
    {
      pregunta: '¿Qué se gana?',
      respuesta: 'Los premios dependen de la cantidad de participantes.',
    },
    {
      pregunta: '¿Puedo hacer un torneo privado con mi grupo?',
      respuesta: 'Sí. Todos los paquetes de fiesta incluyen torneo y el local privado. Si solo quieres venir con un grupo grande, escríbenos antes.',
      enlace: { texto: 'Ver los paquetes de fiesta', href: '/fiestas/' },
    },
    donde,
  ],
} satisfies Record<string, Pregunta[]>;
