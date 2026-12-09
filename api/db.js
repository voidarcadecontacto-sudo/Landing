// Datos del Pase VOID sobre una tabla clave-valor (DynamoDB en AWS, MesaMemoria en local; ver
// api/mesa.js). `db` es { mesa, cupos }: la tabla y los cupos de uso de esta instancia.
//
// Cómo se cumplen las reglas sin SQL: se lee el estado, se valida la regla y se escribe con la
// condición de que nada cambió. Cada jugador tiene un número `ver` que sube con cada cambio
// suyo (sellos, canjes, historias, tarjetas). Si dos cajas escriben a la vez, la segunda recibe
// un Conflicto y repite todo con los datos nuevos (conReintentos): así nadie se pasa de 2 sellos
// por día ni canjea dos veces el mismo premio. Lo que debe ser único (teléfono, Instagram, una
// historia por semana) tiene su propio elemento en la partición UNICO, que solo se crea si no existe.
//
// Partición (pk)           sk                    Qué es
// STAFF                    000001                empleado
// JUGADORES                00000012              jugador (con su `ver` y el resumen para el ranking)
// J#12                     T#0001 / S#… / C#…    tarjetas, sellos y canjes de ese jugador
// HISTORIAS                00000003              historia de Instagram
// ESTACION                 PS51                  último premio de historia en esa estación
// UNICO                    tel#… ig#… semana#…   guardas de unicidad
// CONTADOR                 staff / jugador / …   consecutivos (V-0012 sale del de jugador)
// SESION, APARATO, INTENTO (api/auth.js)          sesiones, aparatos conocidos e intentos de ingreso

import { HttpError } from './http.js';
import { conReintentos, Conflicto, errorUnico, escribirEnTandas, sinRepetir } from './mesa.js';
import {
  aliasPublico,
  claveEstacion,
  claveIniciales,
  estadoHistoria,
  estadoTarjeta,
  evaluarAnulacionPremios,
  historiaSinDueno,
  inicioDiaBogotaUtc,
  inicioVigencia,
  MAX_SELLOS_HORAS,
  MAX_SELLOS_POR_VISITA,
  MIN_SELLOS_COMIDA,
  ordenarRanking,
  porcentaje,
  promedio,
  SELLOS_POR_TARJETA,
  sumarDias,
  vencimientoTarjeta,
  vistaTarjeta,
} from './reglas.js';

const pad = (n, w) => String(n).padStart(w, '0');
// Los ids siguen siendo números (la API y el panel no cambian) y dicen de qué jugador son.
const ID_TARJETA = 10_000; // tarjeta = jugador × 10.000 + n.º de tarjeta
const ID_SELLO = 1_000_000; // sello o canje = jugador × 1.000.000 + consecutivo del jugador

export const K = {
  staff: (id) => ({ pk: 'STAFF', sk: pad(id, 6) }),
  contador: (nombre) => ({ pk: 'CONTADOR', sk: nombre }),
  jugador: (id) => ({ pk: 'JUGADORES', sk: pad(id, 8) }),
  partida: (id) => `J#${id}`,
  tarjeta: (pid, seq) => ({ pk: `J#${pid}`, sk: `T#${pad(seq, 4)}` }),
  sello: (pid, n) => ({ pk: `J#${pid}`, sk: `S#${pad(n, 6)}` }),
  canje: (pid, n) => ({ pk: `J#${pid}`, sk: `C#${pad(n, 6)}` }),
  unico: (que) => ({ pk: 'UNICO', sk: que }),
  historia: (id) => ({ pk: 'HISTORIAS', sk: pad(id, 8) }),
  estacion: (k) => ({ pk: 'ESTACION', sk: k }),
};
const guardaTel = (phone) => K.unico(`tel#${phone}`);
const guardaIg = (ig) => K.unico(`ig#${ig}`);
const guardaSemanaIg = (semana, ig) => K.unico(`semana#${semana}#ig#${ig}`);
const guardaSemanaJugador = (semana, pid) => K.unico(`semana#${semana}#p#${pid}`);

const porSk = (a, b) => (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0);
const textoAsc = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Siguiente consecutivo y la op que lo reserva (va en la misma escritura). */
async function contador(db, nombre) {
  const c = await db.mesa.leer('CONTADOR', nombre);
  const n = (c?.n ?? 0) + 1;
  return { n, op: { poner: { ...K.contador(nombre), n, ver: (c?.ver ?? 0) + 1 }, si: c ? { ver: c.ver } : 'nuevo' } };
}

/**
 * Escribe; si falló una guarda de unicidad es un dato repetido (409), si no, un cruce (se repite).
 * Si la guarda que falló ya es del mismo jugador (`propio`), otra caja hizo el mismo cambio a la vez:
 * también es un cruce, y al repetir con los datos nuevos ya no hay nada que cambiar. Lo mismo si la
 * guarda ya no existe (alguien la soltó entre tanto).
 */
async function escribirConUnicos(db, ops, guardas, que, propio = null) {
  try {
    await db.mesa.escribir(ops);
  } catch (err) {
    if (!(err instanceof Conflicto)) throw err;
    const fallidas = err.fallos.filter((i) => guardas.includes(i));
    if (!fallidas.length) throw err;
    const duenos = await db.mesa.leerVarios(fallidas.map((i) => ({ pk: ops[i].poner.pk, sk: ops[i].poner.sk })));
    if (duenos.some((g) => g.id !== propio)) throw errorUnico(que);
    throw err;
  }
}

/** Agrega `op` a `ops` y devuelve su índice. */
const agregar = (ops, op) => ops.push(op) - 1;

// ── Staff ──────────────────────────────────────────────────────────────────

async function todoElStaff(db) {
  return db.mesa.consultar('STAFF');
}

async function inicialesDelStaff(db) {
  return new Map((await todoElStaff(db)).map((s) => [s.id, s.initials]));
}

export async function contarStaff(db) {
  return (await todoElStaff(db)).length;
}

/**
 * Empleados activos con esas iniciales. Debería ser uno; si la base vieja las tiene
 * repetidas son varios y el PIN decide quién entra.
 */
export async function staffConIniciales(db, iniciales) {
  const clave = claveIniciales(iniciales);
  return (await todoElStaff(db)).filter((s) => s.active && claveIniciales(s.initials) === clave);
}

export async function staffPorId(db, id) {
  return db.mesa.leer('STAFF', pad(id, 6));
}

export async function listarStaff(db) {
  const lista = await todoElStaff(db);
  return lista.sort((a, b) => b.active - a.active || textoAsc(a.name, b.name)).map(vistaStaff);
}

export function vistaStaff(s) {
  return {
    id: s.id,
    name: s.name,
    initials: s.initials,
    role: s.role,
    active: Boolean(s.active),
    createdAt: s.created_at,
  };
}

/**
 * Crea un empleado. Con `primero` (configuración inicial) solo lo crea si todavía no hay
 * nadie y devuelve null si otro se adelantó. Las iniciales no se pueden repetir entre activos.
 * Todos los cambios del equipo pasan por el contador `staff`: dos admins a la vez no se cruzan.
 */
export async function crearStaff(db, { name, initials, role, hash, salt, ahoraIso, primero = false }) {
  return conReintentos(async () => {
    // El contador (con su `ver`) antes que la lista: ver cargarJugador.
    const { n: id, op } = await contador(db, 'staff');
    const lista = await todoElStaff(db);
    if (primero && lista.length) return null;
    const clave = claveIniciales(initials);
    if (lista.some((s) => s.active && claveIniciales(s.initials) === clave)) throw errorUnico('staff.initials');
    const fila = {
      ...K.staff(id), id, name, initials, role, pin_hash: hash, pin_salt: salt, active: 1, created_at: ahoraIso, ver: 1,
    };
    await db.mesa.escribir([op, { poner: fila, si: 'nuevo' }]);
    return fila;
  });
}

export async function contarAdminsActivos(db) {
  return (await todoElStaff(db)).filter((s) => s.active && s.role === 'admin').length;
}

/**
 * Aplica cambios { active?, role?, initials?, hash?, salt? } a `actual`. Si se desactiva o cambia
 * el PIN, cierra sus sesiones y olvida sus aparatos conocidos, salvo el que hace el cambio
 * (`equipo`). Vuelve a exigir, sobre los datos de ese momento, que las iniciales no se repitan
 * y que quede al menos un admin activo.
 */
export async function actualizarStaff(db, actual, cambios, equipo = null) {
  const { id } = actual;
  await conReintentos(async () => {
    const cont = await db.mesa.leer('CONTADOR', 'staff'); // primero: ver cargarJugador
    const [lista, sesiones, aparatos, intentos] = await Promise.all([
      todoElStaff(db),
      db.mesa.consultar('SESION'),
      db.mesa.consultar('APARATO'),
      cambios.hash !== undefined ? db.mesa.consultar('INTENTO') : [],
    ]);
    const fila = lista.find((s) => s.id === id);
    if (!fila) return;
    const nueva = { ...fila, ver: fila.ver + 1 };
    if (cambios.active !== undefined) nueva.active = cambios.active ? 1 : 0;
    if (cambios.role !== undefined) nueva.role = cambios.role;
    if (cambios.initials !== undefined) nueva.initials = cambios.initials;
    if (cambios.hash !== undefined) Object.assign(nueva, { pin_hash: cambios.hash, pin_salt: cambios.salt });

    const otros = lista.filter((s) => s.id !== id);
    const revisarIniciales = cambios.initials !== undefined || cambios.hash !== undefined || (nueva.active && !fila.active);
    if (revisarIniciales && nueva.active && otros.some((s) => s.active && claveIniciales(s.initials) === claveIniciales(nueva.initials))) {
      throw errorUnico('staff.initials');
    }
    const eraAdmin = fila.active && fila.role === 'admin';
    const sigueAdmin = nueva.active && nueva.role === 'admin';
    if (eraAdmin && !sigueAdmin && !otros.some((s) => s.active && s.role === 'admin')) {
      throw new HttpError(409, 'Debe quedar al menos un admin activo.');
    }

    const ops = [
      { poner: { ...K.contador('staff'), n: cont?.n ?? id, ver: (cont?.ver ?? 0) + 1 }, si: cont ? { ver: cont.ver } : 'nuevo' },
      { poner: nueva, si: { ver: fila.ver } },
    ];
    const limpieza = [];
    if (cambios.active === false || cambios.hash !== undefined) {
      for (const x of sesiones) if (x.staff_id === id) limpieza.push({ borrar: { pk: x.pk, sk: x.sk } });
      const salvo = cambios.active === false ? null : equipo;
      for (const d of aparatos) if (d.staff_id === id && d.token_hash !== salvo) limpieza.push({ borrar: { pk: d.pk, sk: d.sk } });
    }
    if (cambios.hash !== undefined) {
      // Los fallos de esta cuenta eran contra el PIN viejo; también los de aparatos nuevos: la caja
      // quedaría frenada por fallos ajenos. Los de otras cuentas siguen sumando para los topes.
      const cuentas = [claveIniciales(fila.initials), claveIniciales(nueva.initials)];
      for (const x of intentos) if (cuentas.includes(x.account)) limpieza.push({ borrar: { pk: x.pk, sk: x.sk } });
    }
    // Casi siempre cabe todo en una escritura atómica; si no, la limpieza va después.
    if (ops.length + limpieza.length <= 100) await db.mesa.escribir([...ops, ...limpieza]);
    else {
      await db.mesa.escribir(ops);
      await escribirEnTandas(db.mesa, limpieza);
    }
  });
}

// ── Jugadores ──────────────────────────────────────────────────────────────

export function vistaJugador(p) {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    phone: p.phone,
    ig: p.ig,
    isMinor: Boolean(p.is_minor),
    alias: aliasPublico(p),
    createdAt: p.created_at,
    consentAt: p.consent_at, // null = registrado antes de pedir la autorización
  };
}

/**
 * Jugador + todo lo de su partición (tarjetas por n.º, sellos y canjes en orden). Con
 * `historias`, también todas las historias. El jugador se lee PRIMERO y lo demás después: si
 * alguien escribe entre las dos lecturas, el `ver` leído ya es viejo y la escritura falla. Al
 * revés (o a la vez) podría validarse una regla con sellos viejos y un `ver` nuevo.
 */
async function cargarJugador(db, id, { historias = false } = {}) {
  const p = await db.mesa.leer('JUGADORES', pad(id, 8));
  if (!p) return null;
  const [items, todas] = await Promise.all([db.mesa.consultar(K.partida(id)), historias ? db.mesa.consultar('HISTORIAS') : null]);
  return {
    p,
    cards: items.filter((x) => x.sk.startsWith('T#')),
    stamps: items.filter((x) => x.sk.startsWith('S#')),
    reds: items.filter((x) => x.sk.startsWith('C#')),
    historias: todas,
  };
}

/** Op que guarda el jugador con `cambios` y sube su `ver`, solo si nadie lo cambió desde que se leyó. */
function opJugador(p, cambios = {}) {
  return { poner: { ...p, ...cambios, ver: p.ver + 1 }, si: { ver: p.ver } };
}

/**
 * Resumen para el ranking, guardado en el jugador: { 'YYYY-MM-DD': [sellos vigentes, último a las] }.
 * Así el ranking lee una sola partición y sigue filtrando por las fechas de la temporada.
 */
function resumenVisitas(sellos) {
  const v = {};
  for (const s of sellos) {
    if (s.voided_at) continue;
    const e = (v[s.visit_date] ||= [0, '']);
    e[0] += 1;
    if (s.created_at > e[1]) e[1] = s.created_at;
  }
  return v;
}

function nuevaTarjeta(pid, seq, ahoraIso, vence, staffId) {
  return {
    ...K.tarjeta(pid, seq), id: pid * ID_TARJETA + seq, player_id: pid, seq,
    issued_at: ahoraIso, expires_at: vence, completed_at: null, issued_by: staffId,
  };
}

const activaHoy = (t, hoy) => !t.completed_at && t.expires_at >= hoy;

/** Un jugador con los datos borrados ya no existe para la API: solo quedan sus conteos. */
export async function jugadorPorId(db, id) {
  const p = await db.mesa.leer('JUGADORES', pad(id, 8));
  return p && !p.deleted_at ? p : null;
}

export async function jugadorPorCampo(db, campo, valor) {
  if (!valor) return null;
  let id;
  if (campo === 'code') {
    const m = /^V-(\d+)$/.exec(valor);
    id = m ? Number(m[1]) : null;
  } else if (campo === 'phone' || campo === 'ig') {
    id = (await db.mesa.leer('UNICO', (campo === 'phone' ? guardaTel : guardaIg)(valor).sk))?.id ?? null;
  }
  if (!id) return null;
  const p = await jugadorPorId(db, id);
  return p && p[campo] === valor ? p : null;
}

/** Búsqueda del staff por nombre, teléfono, ig o código (máx. 20). */
export async function buscarJugadores(db, { texto, digitos, ig, codigo }) {
  const todos = (await db.mesa.consultar('JUGADORES')).filter((p) => !p.deleted_at);
  if (!texto) return todos.sort((a, b) => b.id - a.id).slice(0, 20);
  // Como el LIKE de antes: sin distinguir mayúsculas.
  const t = texto.toLowerCase();
  const d = digitos && digitos.length >= 3 ? digitos : '';
  const i = ig ? ig.toLowerCase() : '';
  const c = codigo || '';
  return todos
    .filter((p) =>
      p.name.toLowerCase().includes(t)
      || (d && p.phone && p.phone.includes(d))
      || (i && p.ig && p.ig.includes(i))
      || (c && p.code === c))
    .sort((a, b) => (b.code === c) - (a.code === c) || textoAsc(a.name, b.name))
    .slice(0, 20);
}

/** Historias sueltas con ese Instagram: pasan a ser del jugador (ops para la misma escritura). */
async function opsVincularHistorias(db, ig, id) {
  const ops = [];
  for (const h of await db.mesa.consultar('HISTORIAS')) {
    if (h.ig !== ig || h.player_id != null) continue;
    ops.push({ poner: { ...h, player_id: id, ver: h.ver + 1 }, si: { ver: h.ver } });
    ops.push({ poner: { ...guardaSemanaJugador(h.week_start, id), id: h.id } });
  }
  return ops;
}

/**
 * Crea jugador + tarjeta 1 de una vez y le asigna el código V-0000. Siempre se llama
 * con la autorización de datos ya dada: guarda cuándo y quién la registró.
 */
export async function crearJugador(db, { name, phone, ig, isMinor, staffId, ahoraIso, hoy, inicioTemporada, finTemporada }) {
  const vence = vencimientoTarjeta(inicioVigencia(hoy, inicioTemporada), finTemporada);
  return conReintentos(async () => {
    const { n: id, op } = await contador(db, 'jugador');
    const p = {
      ...K.jugador(id), id, code: `V-${pad(id, 4)}`, name, phone, ig, is_minor: isMinor ? 1 : 0,
      created_at: ahoraIso, created_by: staffId, consent_at: ahoraIso, consent_by: staffId,
      deleted_at: null, deleted_by: null, sec: 0, visitas: {}, tarjetas_completas: 0, ver: 1,
    };
    const ops = [op, { poner: p, si: 'nuevo' }, { poner: nuevaTarjeta(id, 1, ahoraIso, vence, staffId), si: 'nuevo' }];
    const guardas = [];
    if (phone) guardas.push(agregar(ops, { poner: { ...guardaTel(phone), id }, si: 'nuevo' }));
    if (ig) {
      guardas.push(agregar(ops, { poner: { ...guardaIg(ig), id }, si: 'nuevo' }));
      ops.push(...(await opsVincularHistorias(db, ig, id)));
    }
    await escribirConUnicos(db, ops, guardas, 'players');
    return id;
  });
}

export async function actualizarJugador(db, id, { name, phone, ig }) {
  if (name === undefined && phone === undefined && ig === undefined) return;
  await conReintentos(async () => {
    const p = await db.mesa.leer('JUGADORES', pad(id, 8));
    if (!p || p.deleted_at) return;
    const cambios = {};
    if (name !== undefined) cambios.name = name;
    if (phone !== undefined) cambios.phone = phone;
    if (ig !== undefined) cambios.ig = ig;
    const ops = [opJugador(p, cambios)];
    const guardas = [];
    if (phone !== undefined && phone !== p.phone) {
      if (p.phone) ops.push({ borrar: guardaTel(p.phone) });
      if (phone) guardas.push(agregar(ops, { poner: { ...guardaTel(phone), id }, si: 'nuevo' }));
    }
    if (ig !== undefined && ig !== p.ig) {
      if (p.ig) ops.push({ borrar: guardaIg(p.ig) });
      if (ig) guardas.push(agregar(ops, { poner: { ...guardaIg(ig), id }, si: 'nuevo' }));
    }
    if (ig) ops.push(...(await opsVincularHistorias(db, ig, id)));
    await escribirConUnicos(db, ops, guardas, 'players', id);
  });
}

/** Registra la autorización de un jugador creado antes de pedirla. No pisa una que ya exista. */
export async function registrarAutorizacion(db, id, { staffId, ahoraIso }) {
  await conReintentos(async () => {
    const p = await db.mesa.leer('JUGADORES', pad(id, 8));
    if (!p || p.consent_at) return;
    await db.mesa.escribir([opJugador(p, { consent_at: ahoraIso, consent_by: staffId })]);
  });
}

// La estación puede traer un nombre (opción "Otra") y ninguna métrica la usa.
// 'Borrada' no choca con una estación real: esas se guardan en mayúsculas.
const HISTORIA_BORRADA = { player_id: null, ig: null, station: 'Borrada', station_key: null };

/** Ops que dejan una historia sin cuenta ni jugador y quitan sus guardas de "1 por semana". */
function opsBorrarHistoria(h, conCondicion = true) {
  const ops = [{ poner: { ...h, ...HISTORIA_BORRADA, ver: h.ver + 1 }, ...(conCondicion && { si: { ver: h.ver } }) }];
  if (h.ig) ops.push({ borrar: guardaSemanaIg(h.week_start, h.ig) });
  if (h.player_id != null) ops.push({ borrar: guardaSemanaJugador(h.week_start, h.player_id) });
  return ops;
}

const JUGADOR_BORRADO = { name: 'Datos borrados', phone: null, ig: null, consent_at: null, consent_by: null };

/**
 * Borra los datos personales de un jugador (o de todos, con id null) y conserva los conteos:
 * las tarjetas, sellos y canjes quedan sin nombre, teléfono ni Instagram. También limpia lo que es
 * texto libre (la estación de las historias y los motivos de anulación) y, si se borra todo, la
 * IP de los ingresos fallidos. No se puede deshacer (salvo restaurando una copia: docs/pase-void.md).
 */
export async function borrarDatos(db, id, { staffId, ahoraIso }) {
  if (id === null) return borrarTemporada(db, { staffId, ahoraIso });
  return conReintentos(async () => {
    const c = await cargarJugador(db, id, { historias: true });
    if (!c || c.p.deleted_at) return { jugadores: 0, historias: 0 };
    const { historias } = c;
    const { p } = c;
    // También las historias sueltas con su Instagram. Sin jugador ni cuenta, la regla
    // "1 por semana" deja de aplicarles.
    const suyas = historias.filter((h) => h.player_id === id || (p.ig && h.ig === p.ig));
    const ops = [opJugador(p, { ...JUGADOR_BORRADO, deleted_at: ahoraIso, deleted_by: staffId })];
    if (p.phone) ops.push({ borrar: guardaTel(p.phone) });
    if (p.ig) ops.push({ borrar: guardaIg(p.ig) });
    for (const s of c.stamps) if (s.void_reason != null) ops.push({ poner: { ...s, void_reason: 'Texto borrado' } });
    // Una guarda puede salir en dos historias: una sola op por elemento. Si todo cabe en una
    // escritura, cada historia va con su `ver`: si otra caja marcó su hora gratis como usada
    // mientras tanto, se repite con los datos nuevos y no se pierde la marca.
    const resto = sinRepetir(suyas.flatMap((h) => opsBorrarHistoria(h)));
    if (ops.length + resto.length <= 100) await db.mesa.escribir([...ops, ...resto]);
    else {
      // No cabe en una: el jugador va primero y con condición. Sus historias van en tandas sin
      // condición: marcar usada una hora suya también sube su `ver` (marcarHistoriaUsada), así que
      // ya no puede pasar. Las sueltas con su @ no tocan a ningún jugador: van una por una con su
      // `ver`, releídas si otra caja las cambió, para no pisar una marca de "usada".
      const propias = suyas.filter((h) => h.player_id === id);
      const sueltas = suyas.filter((h) => h.player_id !== id);
      await db.mesa.escribir(ops);
      await escribirEnTandas(db.mesa, sinRepetir(propias.flatMap((h) => opsBorrarHistoria(h, false))));
      for (const h of sueltas) await borrarHistoriaReleida(db, h.pk, h.sk);
    }
    return { jugadores: 1, historias: suyas.length };
  });
}

/** Borra la cuenta de una historia con su `ver`. Si otra caja la cambió, la relee y repite. */
async function borrarHistoriaReleida(db, pk, sk) {
  await conReintentos(async () => {
    const h = await db.mesa.leer(pk, sk);
    if (!h || h.station === HISTORIA_BORRADA.station) return;
    await db.mesa.escribir(opsBorrarHistoria(h));
  });
}

/** Fin de temporada: sin nadie usando el panel, por eso va en tandas y sin condiciones. */
async function borrarTemporada(db, { staffId, ahoraIso }) {
  const todo = await db.mesa.recorrer();
  const ops = [];
  let jugadores = 0;
  let historias = 0;
  for (const x of todo) {
    if (x.pk === 'HISTORIAS' && x.station !== 'Borrada') {
      historias += 1;
      ops.push(...opsBorrarHistoria(x, false));
    } else if (x.pk === 'JUGADORES' && !x.deleted_at) {
      jugadores += 1;
      ops.push({ poner: { ...x, ...JUGADOR_BORRADO, deleted_at: ahoraIso, deleted_by: staffId, ver: x.ver + 1 } });
      if (x.phone) ops.push({ borrar: guardaTel(x.phone) });
      if (x.ig) ops.push({ borrar: guardaIg(x.ig) });
    } else if (x.pk.startsWith('J#') && x.sk.startsWith('S#') && x.void_reason != null && x.void_reason !== 'Texto borrado') {
      ops.push({ poner: { ...x, void_reason: 'Texto borrado' } });
    } else if (x.pk === 'INTENTO' && x.ip) {
      ops.push({ poner: { ...x, ip: '' } });
    }
  }
  // Una guarda puede salir dos veces (dos historias del mismo jugador): una sola op por elemento.
  const unicas = sinRepetir(ops);
  await escribirEnTandas(db.mesa, unicas);
  return { jugadores, historias };
}

/** Quita la cuenta de Instagram y la estación de una historia de alguien que no tiene pase. */
export async function borrarCuentaHistoria(db, id) {
  await conReintentos(async () => {
    const h = await db.mesa.leer('HISTORIAS', pad(id, 8));
    if (!h || h.player_id != null) return;
    await db.mesa.escribir(opsBorrarHistoria(h));
  });
}

/** Cuántos registros siguen con datos personales (para el aviso al terminar la temporada). */
export async function contarDatos(db, hoy) {
  const [jugadores, historias] = await Promise.all([db.mesa.consultar('JUGADORES'), db.mesa.consultar('HISTORIAS')]);
  const conDatos = historias.filter((h) => h.ig != null || h.player_id != null);
  return {
    jugadores: jugadores.filter((p) => !p.deleted_at).length,
    historias: conDatos.length,
    pendientes: conDatos.filter((h) => h.used_at == null && h.expires_on >= hoy).length,
  };
}

// ── Tarjetas, sellos y canjes ──────────────────────────────────────────────

/** Tarjeta activa (no completada y no vencida) o null. */
export async function tarjetaActiva(db, playerId, hoy) {
  const cards = await db.mesa.consultar(K.partida(playerId), 'T#');
  return cards.filter((t) => activaHoy(t, hoy)).pop() || null;
}

/**
 * Devuelve la tarjeta activa; si no hay, entrega una nueva. Va con el `ver` del jugador:
 * dos cajas a la vez no pueden entregarle dos tarjetas activas.
 */
export async function asegurarTarjeta(db, { playerId, ahoraIso, hoy, staffId, fin }) {
  return conReintentos(async () => {
    const c = await cargarJugador(db, playerId);
    if (!c) return null;
    const actual = c.cards.filter((t) => activaHoy(t, hoy)).pop();
    if (actual) return actual;
    const seq = Math.max(0, ...c.cards.map((t) => t.seq)) + 1;
    const card = nuevaTarjeta(playerId, seq, ahoraIso, vencimientoTarjeta(hoy, fin), staffId);
    await db.mesa.escribir([opJugador(c.p), { poner: card, si: 'nuevo' }]);
    return card;
  });
}

export async function sellosDeTarjeta(db, cardId) {
  const pid = Math.floor(cardId / ID_TARJETA);
  return (await db.mesa.consultar(K.partida(pid), 'S#')).filter((s) => s.card_id === cardId);
}

export async function canjesDeTarjeta(db, cardId) {
  const pid = Math.floor(cardId / ID_TARJETA);
  return (await db.mesa.consultar(K.partida(pid), 'C#')).filter((r) => r.card_id === cardId);
}

export async function sellosHoy(db, playerId, hoy) {
  const sellos = await db.mesa.consultar(K.partida(playerId), 'S#');
  return sellos.filter((s) => s.visit_date === hoy && !s.voided_at).length;
}

/**
 * Pone `count` sellos (1 o 2) SOLO si siguen valiendo las reglas 2, 3 y 6: la tarjeta sigue
 * activa, el jugador no pasa de 2 sellos hoy, la tarjeta no pasa de 5 ni de 3 de horas. Se
 * validan sobre lo último guardado y se escriben con el `ver` del jugador: dos cajas a la vez
 * no pueden pasarse del límite. Devuelve cuántos sellos puso (0 o `count`).
 */
export async function insertarSellos(db, { cardId, playerId, kind, count, hoy, staffId, ahoraIso }) {
  return conReintentos(async () => {
    const c = await cargarJugador(db, playerId);
    if (!c) return 0;
    const card = c.cards.find((t) => t.id === cardId && t.player_id === playerId && activaHoy(t, hoy));
    if (!card) return 0;
    const vigentes = c.stamps.filter((s) => !s.voided_at);
    const enTarjeta = vigentes.filter((s) => s.card_id === cardId);
    if (vigentes.filter((s) => s.visit_date === hoy).length + count > MAX_SELLOS_POR_VISITA) return 0;
    if (enTarjeta.length + count > SELLOS_POR_TARJETA) return 0;
    if (kind === 'horas' && enTarjeta.filter((s) => s.kind === 'horas').length + count > MAX_SELLOS_HORAS) return 0;

    let sec = c.p.sec ?? 0;
    const nuevos = [];
    for (let i = 0; i < count; i++) {
      sec += 1;
      nuevos.push({
        ...K.sello(playerId, sec), id: playerId * ID_SELLO + sec, card_id: cardId, player_id: playerId, kind,
        visit_date: hoy, staff_id: staffId, created_at: ahoraIso, voided_at: null, void_reason: null, voided_by: null,
      });
    }
    await db.mesa.escribir([
      opJugador(c.p, { sec, visitas: resumenVisitas([...c.stamps, ...nuevos]) }),
      ...nuevos.map((s) => ({ poner: s, si: 'nuevo' })),
    ]);
    return count;
  });
}

export async function selloPorId(db, id) {
  const pid = Math.floor(id / ID_SELLO);
  if (pid < 1) return null;
  return db.mesa.leer(K.partida(pid), K.sello(pid, id % ID_SELLO).sk);
}

/**
 * Anula un sello. Vuelve a exigir, sobre lo último guardado y con el `ver` del jugador, que no deje
 * sin respaldo un premio ya canjeado en su tarjeta (un canje a la vez no se cuela).
 */
export async function anularSello(db, { id, reason, staffId, ahoraIso }) {
  const pid = Math.floor(id / ID_SELLO);
  await conReintentos(async () => {
    const c = await cargarJugador(db, pid);
    const s = c?.stamps.find((x) => x.id === id);
    if (!s || s.voided_at) return;
    const premios = evaluarAnulacionPremios({
      validos: c.stamps.filter((x) => x.card_id === s.card_id && !x.voided_at).length,
      tiers: c.reds.filter((r) => r.card_id === s.card_id).map((r) => r.tier),
    });
    if (!premios.ok) throw new HttpError(premios.status, premios.error);
    const anulado = { ...s, voided_at: ahoraIso, void_reason: reason, voided_by: staffId };
    await db.mesa.escribir([
      opJugador(c.p, { visitas: resumenVisitas(c.stamps.map((x) => (x.id === id ? anulado : x))) }),
      { poner: anulado },
    ]);
  });
}

export async function hayCanjeHoy(db, playerId, hoy) {
  const canjes = await db.mesa.consultar(K.partida(playerId), 'C#');
  return canjes.some((r) => r.visit_date === hoy);
}

/**
 * Canje; si es el de 5 cierra la tarjeta y entrega una nueva (todo en una escritura). Solo
 * ocurre si siguen valiendo las reglas 4, 5, 6 y "no acumulable con la historia el mismo día",
 * validadas sobre lo último guardado. Devuelve true si el canje quedó registrado.
 */
export async function registrarCanje(db, { card, tier, hoy, staffId, ahoraIso, fin }) {
  const pid = card.player_id;
  return conReintentos(async () => {
    // Las historias del jugador también suben su `ver`: se leen después de él.
    const c = await cargarJugador(db, pid, { historias: true });
    if (!c) return false;
    const { historias } = c;
    const t = c.cards.find((x) => x.id === card.id);
    if (!t || !activaHoy(t, hoy)) return false;
    if (c.reds.some((r) => r.card_id === t.id && r.tier === tier)) return false;
    if (historias.some((h) => h.player_id === pid && h.visit_date === hoy)) return false;
    const vigentes = c.stamps.filter((s) => s.card_id === t.id && !s.voided_at);
    if (vigentes.length < tier) return false;
    if (tier === 5 && vigentes.filter((s) => s.kind === 'comida').length < MIN_SELLOS_COMIDA) return false;

    const sec = (c.p.sec ?? 0) + 1;
    const cambios = { sec };
    const ops = [{
      poner: {
        ...K.canje(pid, sec), id: pid * ID_SELLO + sec, card_id: t.id, player_id: pid, tier,
        visit_date: hoy, staff_id: staffId, created_at: ahoraIso,
      },
      si: 'nuevo',
    }];
    if (tier === 5) {
      ops.push({ poner: { ...t, completed_at: ahoraIso } });
      cambios.tarjetas_completas = (c.p.tarjetas_completas ?? 0) + 1;
      if (!c.cards.some((x) => x.id !== t.id && activaHoy(x, hoy))) {
        const seq = Math.max(...c.cards.map((x) => x.seq)) + 1;
        ops.push({ poner: nuevaTarjeta(pid, seq, ahoraIso, vencimientoTarjeta(hoy, fin), staffId), si: 'nuevo' });
      }
    }
    await db.mesa.escribir([opJugador(c.p, cambios), ...ops]);
    return true;
  });
}

// ── Historias ──────────────────────────────────────────────────────────────

export async function hayHistoriaHoy(db, playerId, hoy) {
  return (await db.mesa.consultar('HISTORIAS')).some((h) => h.player_id === playerId && h.visit_date === hoy);
}

/** ¿Ya hubo historia esta semana para esa cuenta de IG o ese jugador? */
export async function hayHistoriaSemana(db, { ig, playerId, weekStart }) {
  const claves = [];
  if (ig) claves.push(guardaSemanaIg(weekStart, ig));
  if (playerId != null) claves.push(guardaSemanaJugador(weekStart, playerId));
  return claves.length > 0 && (await db.mesa.leerVarios(claves)).length > 0;
}

/** ¿La estación tuvo premio de historia después de `desdeIso`? Compara por clave canónica. */
export async function hayHistoriaEstacion(db, station, desdeIso) {
  const e = await db.mesa.leer('ESTACION', claveEstacion(station));
  return Boolean(e && e.ultimo > desdeIso);
}

/**
 * Registra la historia SOLO si siguen valiendo las reglas 3, 4 y 6: la cuenta no tiene
 * historia esta semana (guardas en UNICO), el jugador no canjeó premio del Pase hoy (con su
 * `ver`) y, salvo `force`, la estación no tuvo premio desde `desdeIso` (con el `ver` de la
 * estación). Devuelve el id, o null si alguna regla dejó de cumplirse.
 */
export async function crearHistoria(db, h) {
  const clave = claveEstacion(h.station);
  return conReintentos(async () => {
    const [est, c] = await Promise.all([
      db.mesa.leer('ESTACION', clave),
      h.playerId != null ? cargarJugador(db, h.playerId) : null,
    ]);
    if (!h.force && est && est.ultimo > h.desdeEstacionIso) return null;
    if (h.playerId != null && (!c || c.reds.some((r) => r.visit_date === h.visitDate))) return null;

    const { n: id, op } = await contador(db, 'historia');
    const fila = {
      ...K.historia(id), id, player_id: h.playerId ?? null, ig: h.ig ?? null, week_start: h.weekStart,
      visit_date: h.visitDate, station: h.station, station_key: clave, with_drink: h.withDrink ? 1 : 0,
      first_visit: h.firstVisit ? 1 : 0, expires_on: h.expiresOn, used_at: null, used_by: null,
      staff_id: h.staffId, created_at: h.ahoraIso, ver: 1,
    };
    const ultimo = est && est.ultimo > h.ahoraIso ? est.ultimo : h.ahoraIso;
    const ops = [
      op,
      { poner: fila, si: 'nuevo' },
      { poner: { ...K.estacion(clave), ultimo, ver: (est?.ver ?? 0) + 1 }, si: est ? { ver: est.ver } : 'nuevo' },
    ];
    const guardas = [];
    if (fila.ig) guardas.push(agregar(ops, { poner: { ...guardaSemanaIg(h.weekStart, fila.ig), id }, si: 'nuevo' }));
    if (c) {
      guardas.push(agregar(ops, { poner: { ...guardaSemanaJugador(h.weekStart, h.playerId), id }, si: 'nuevo' }));
      ops.push(opJugador(c.p));
    }
    try {
      await db.mesa.escribir(ops);
    } catch (err) {
      if (err instanceof Conflicto && err.fallos.some((i) => guardas.includes(i))) return null;
      throw err;
    }
    return id;
  });
}

/** Agrega a cada historia el nombre y código del jugador y las iniciales de quien la registró/usó. */
async function conNombres(db, historias) {
  const ids = [...new Set(historias.map((h) => h.player_id).filter((x) => x != null))];
  const [jugadores, iniciales] = await Promise.all([
    ids.length ? db.mesa.leerVarios(ids.map(K.jugador)) : [],
    inicialesDelStaff(db),
  ]);
  const porId = new Map(jugadores.map((p) => [p.id, p]));
  return historias.map((h) => ({
    ...h,
    player_name: porId.get(h.player_id)?.name ?? null,
    player_code: porId.get(h.player_id)?.code ?? null,
    staff_initials: iniciales.get(h.staff_id) ?? null,
    used_by_initials: iniciales.get(h.used_by) ?? null,
  }));
}

export async function historiaPorId(db, id) {
  const h = await db.mesa.leer('HISTORIAS', pad(id, 8));
  return h ? (await conNombres(db, [h]))[0] : null;
}

export async function historiasEntre(db, desde, hasta) {
  const filas = (await db.mesa.consultar('HISTORIAS'))
    .filter((h) => h.visit_date >= desde && h.visit_date <= hasta)
    .sort((a, b) => textoAsc(b.created_at, a.created_at) || b.id - a.id);
  return conNombres(db, filas);
}

/**
 * Marca usada la hora gratis. Devuelve true si la marcó; false si ya estaba usada o ya no tiene
 * dueño (se borraron sus datos). Si es de un jugador, también sube su `ver`: borrar sus datos al
 * mismo tiempo no puede dejar la marca a medias. Uno de los dos se repite con los datos nuevos.
 */
export async function marcarHistoriaUsada(db, { id, staffId, ahoraIso }) {
  return conReintentos(async () => {
    const h = await db.mesa.leer('HISTORIAS', pad(id, 8));
    if (!h || h.used_at || historiaSinDueno(h)) return false;
    const ops = [{ poner: { ...h, used_at: ahoraIso, used_by: staffId, ver: h.ver + 1 }, si: { ver: h.ver } }];
    if (h.player_id != null) {
      const p = await db.mesa.leer('JUGADORES', pad(h.player_id, 8));
      if (!p || p.deleted_at) return false;
      ops.push(opJugador(p));
    }
    await db.mesa.escribir(ops);
    return true;
  });
}

export function vistaHistoria(h, hoy) {
  return {
    id: h.id,
    playerId: h.player_id,
    playerName: h.player_name ?? null,
    playerCode: h.player_code ?? null,
    ig: h.ig,
    weekStart: h.week_start,
    visitDate: h.visit_date,
    station: h.station,
    withDrink: Boolean(h.with_drink),
    firstVisit: Boolean(h.first_visit),
    expiresOn: h.expires_on,
    usedAt: h.used_at,
    usedBy: h.used_by_initials ?? null,
    staff: h.staff_initials ?? null,
    createdAt: h.created_at,
    status: estadoHistoria(h, hoy),
  };
}

// ── Ranking ────────────────────────────────────────────────────────────────

/** Ranking completo de la temporada: sellos no anulados por jugador (una sola consulta). */
export async function ranking(db, { inicio, fin }) {
  const filas = [];
  for (const p of await db.mesa.consultar('JUGADORES')) {
    if (p.deleted_at) continue;
    let stamps = 0;
    let reachedAt = '';
    for (const [fecha, [n, ultimo]] of Object.entries(p.visitas || {})) {
      if (fecha < inicio || fecha > fin) continue;
      stamps += n;
      if (ultimo > reachedAt) reachedAt = ultimo;
    }
    if (!stamps) continue;
    filas.push({
      playerId: p.id,
      code: p.code,
      name: p.name,
      alias: aliasPublico(p),
      stamps,
      cardsCompleted: p.tarjetas_completas ?? 0,
      reachedAt,
    });
  }
  return ordenarRanking(filas);
}

// ── Detalle del jugador ────────────────────────────────────────────────────

/** Todo lo que el staff (y, filtrado, la consulta pública) necesita de un jugador. */
export async function detalleJugador(db, playerId, { hoy, inicio, fin }) {
  const c = await cargarJugador(db, playerId);
  if (!c || c.p.deleted_at) return null;
  const jugador = c.p;
  const [iniciales, todas, rank] = await Promise.all([
    inicialesDelStaff(db),
    db.mesa.consultar('HISTORIAS'),
    ranking(db, { inicio, fin }),
  ]);
  const cards = c.cards;
  const seqDe = new Map(cards.map((t) => [t.id, t.seq]));
  const stamps = c.stamps;
  const redemptions = c.reds;
  const stories = (await conNombres(db, todas.filter((h) => h.player_id === playerId))).sort((a, b) => b.id - a.id);

  const vistaDe = (card) =>
    vistaTarjeta(
      card,
      stamps.filter((s) => s.card_id === card.id),
      redemptions.filter((r) => r.card_id === card.id),
      hoy,
      fin,
    );
  const activa = cards.filter((t) => estadoTarjeta(t, hoy, fin) === 'activa').pop() || null;
  const ultima = cards[cards.length - 1] || null;
  const enRanking = rank.find((r) => r.playerId === playerId);
  const sellosDeHoy = stamps.filter((s) => s.visit_date === hoy && !s.voided_at).length;

  return {
    jugador,
    player: { ...vistaJugador(jugador), consentBy: jugador.consent_by ? iniciales.get(jugador.consent_by) ?? null : null },
    card: activa ? vistaDe(activa) : null,
    // Tarjeta a mostrar al cliente: la activa o, si no hay, la última (vencida/completada).
    currentCard: activa ? vistaDe(activa) : ultima ? vistaDe(ultima) : null,
    cards: cards.map((t) => {
      const v = vistaDe(t);
      return {
        id: t.id, seq: t.seq, issuedAt: t.issued_at, expiresAt: v.expiresAt, completedAt: t.completed_at,
        status: v.status, total: v.total, horas: v.horas, comida: v.comida, prize3: v.prize3, prize5: v.prize5,
      };
    }),
    stamps: stamps.map((s) => ({
      id: s.id, cardId: s.card_id, cardSeq: seqDe.get(s.card_id), kind: s.kind, visitDate: s.visit_date,
      createdAt: s.created_at, staff: iniciales.get(s.staff_id) ?? null, staffId: s.staff_id,
      voidedAt: s.voided_at, voidReason: s.void_reason, voidedBy: iniciales.get(s.voided_by) ?? null,
    })),
    redemptions: redemptions.map((r) => ({
      id: r.id, cardId: r.card_id, cardSeq: seqDe.get(r.card_id), tier: r.tier, visitDate: r.visit_date,
      createdAt: r.created_at, staff: iniciales.get(r.staff_id) ?? null,
    })),
    stories: stories.map((h) => vistaHistoria(h, hoy)),
    season: {
      stamps: enRanking ? enRanking.stamps : 0,
      cardsCompleted: cards.filter((t) => t.completed_at).length,
      rank: enRanking ? enRanking.pos : null,
    },
    today: {
      date: hoy,
      stampsToday: sellosDeHoy,
      remainingToday: Math.max(0, MAX_SELLOS_POR_VISITA - sellosDeHoy),
      storyToday: stories.some((h) => h.visit_date === hoy),
      redemptionToday: redemptions.some((r) => r.visit_date === hoy),
    },
    rawStories: stories,
  };
}

// ── Métricas ───────────────────────────────────────────────────────────────

/** Métricas de la semana que empieza en `lunes` (lunes a domingo, Bogotá). Lee toda la tabla. */
export async function metricasSemana(db, lunes) {
  const domingo = sumarDias(lunes, 6);
  const desdeUtc = inicioDiaBogotaUtc(lunes);
  const hastaUtc = inicioDiaBogotaUtc(sumarDias(lunes, 7));
  const enSemana = (x) => x.visit_date >= lunes && x.visit_date <= domingo;
  const todo = await db.mesa.recorrer();
  const historias = todo.filter((x) => x.pk === 'HISTORIAS' && enSemana(x));
  const sellos = todo.filter((x) => x.pk.startsWith('J#') && x.sk.startsWith('S#') && !x.voided_at && enSemana(x));
  const canjes = todo.filter((x) => x.pk.startsWith('J#') && x.sk.startsWith('C#') && enSemana(x));
  const tarjetas = todo.filter((x) => x.pk.startsWith('J#') && x.sk.startsWith('T#'));
  const f = {
    historias: historias.length,
    clientes_nuevos: historias.filter((h) => h.first_visit).length,
    horas_usadas: historias.filter((h) => h.used_at != null).length,
    bebidas: historias.filter((h) => h.with_drink).length,
    jugadores: new Set(sellos.map((s) => s.player_id)).size,
    visitas: new Set(sellos.map((s) => `${s.player_id}|${s.visit_date}`)).size,
    sellos_horas: sellos.filter((s) => s.kind === 'horas').length,
    sellos_comida: sellos.filter((s) => s.kind === 'comida').length,
    premios3: canjes.filter((r) => r.tier === 3).length,
    premios5: canjes.filter((r) => r.tier === 5).length,
    tarjetas_entregadas: tarjetas.filter((t) => t.issued_at >= desdeUtc && t.issued_at < hastaUtc).length,
    tarjetas_completadas: tarjetas.filter((t) => t.completed_at && t.completed_at >= desdeUtc && t.completed_at < hastaUtc).length,
  };
  return {
    semana: lunes,
    hasta: domingo,
    historias: f.historias,
    clientesNuevos: f.clientes_nuevos,
    // Cada historia entrega 1 hora gratis. Las horas de premios del Pase van en premios3/premios5.
    horasGratisEntregadas: f.historias,
    // De las historias de esta semana, cuántas horas gratis ya se usaron.
    horasGratisUsadas: f.horas_usadas,
    bebidasHistoria: f.bebidas,
    jugadoresConPase: f.jugadores,
    // Visitas con sello (jugador + día) / jugadores con sello en la semana.
    visitasPorJugador: promedio(f.visitas, f.jugadores),
    sellosHoras: f.sellos_horas,
    sellosComida: f.sellos_comida,
    premios3: f.premios3,
    premios5: f.premios5,
    tarjetasEntregadas: f.tarjetas_entregadas,
    tarjetasCompletadas: f.tarjetas_completadas,
    // Porcentaje (0–100, 1 decimal): completadas / entregadas en la semana. null si no se entregó ninguna.
    tasaCompletadas: porcentaje(f.tarjetas_completadas, f.tarjetas_entregadas),
  };
}
