// Reglas del Pase VOID y de la Historia de Instagram (ver docs/pase-void.md).
// Todo aquí es lógica pura: sin base de datos, sin red, sin reloj implícito.
// Se prueba con `npm test` (test/reglas.test.js).

// ── Constantes del programa ────────────────────────────────────────────────
export const OFFSET_BOGOTA_MS = 5 * 60 * 60 * 1000; // Bogotá = UTC−5 todo el año
export const SELLOS_POR_TARJETA = 5;
export const MAX_SELLOS_HORAS = 3; // el premio de 5 exige 2 de comida
export const MIN_SELLOS_COMIDA = 2;
export const MAX_SELLOS_POR_VISITA = 2;
export const DIAS_VIGENCIA_TARJETA = 30;
export const DIAS_VIGENCIA_HORA_HISTORIA = 7;
export const HORAS_BLOQUEO_ESTACION = 4;

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

// ── Fechas (Bogotá) ────────────────────────────────────────────────────────

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const RE_FECHA_HORA_SIN_ZONA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;

/** true si `s` es una fecha real YYYY-MM-DD (rechaza 2026-02-30). */
export function esFechaValida(s) {
  if (typeof s !== 'string' || !RE_FECHA.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Convierte un valor de DEV_NOW / X-Dev-Now en Date.
 * - "2026-12-05"             → 12:00 del mediodía en Bogotá
 * - "2026-12-05T19:30"       → hora de Bogotá
 * - "2026-12-05T19:30:00Z"   → tal cual (con zona explícita)
 * Devuelve null si no es válido.
 */
export function parsearAhora(valor) {
  if (typeof valor !== 'string') return null;
  let v = valor.trim();
  if (RE_FECHA.test(v)) {
    if (!esFechaValida(v)) return null;
    v = `${v}T12:00:00-05:00`;
  } else if (RE_FECHA_HORA_SIN_ZONA.test(v)) {
    v = `${v}-05:00`;
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * "Ahora" del negocio. Solo si DEV_NOW está definida (pruebas locales) se usa ese
 * valor, y en ese caso la cabecera X-Dev-Now puede moverlo por petición.
 * En producción DEV_NOW no existe y la cabecera se ignora.
 * Devuelve null si DEV_NOW o la cabecera traen un valor inválido.
 */
export function resolverAhora(devNow, cabecera, real = new Date()) {
  if (!devNow) return real;
  return parsearAhora(cabecera || devNow);
}

/** Fecha calendario en Bogotá (YYYY-MM-DD) de un instante. */
export function fechaBogota(fecha) {
  return new Date(fecha.getTime() - OFFSET_BOGOTA_MS).toISOString().slice(0, 10);
}

/** Suma (o resta) días a una fecha YYYY-MM-DD. */
export function sumarDias(fecha, dias) {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Lunes de la semana (lunes–domingo) que contiene la fecha. */
export function lunesDe(fecha) {
  const dia = new Date(`${fecha}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return sumarDias(fecha, -((dia + 6) % 7));
}

/** Semana calendario de una fecha: { desde: lunes, hasta: domingo }. */
export function semanaDe(fecha) {
  const desde = lunesDe(fecha);
  return { desde, hasta: sumarDias(desde, 6) };
}

/** Instante UTC (ISO) en que empieza la fecha dada en Bogotá. */
export function inicioDiaBogotaUtc(fecha) {
  return new Date(`${fecha}T00:00:00-05:00`).toISOString();
}

/** "1 de diciembre de 2026". */
export function fechaLarga(fecha) {
  const [a, m, d] = fecha.split('-').map(Number);
  return `${d} de ${MESES[m - 1]} de ${a}`;
}

/** "1 de diciembre" (sin año). */
export function fechaCorta(fecha) {
  const [, m, d] = fecha.split('-').map(Number);
  return `${d} de ${MESES[m - 1]}`;
}

// ── Temporada ──────────────────────────────────────────────────────────────

export function enTemporada(hoy, inicio, fin) {
  return hoy >= inicio && hoy <= fin;
}

export function mensajeFueraDeTemporada(hoy, inicio, fin) {
  if (hoy < inicio) {
    return `El Pase VOID arranca el ${fechaLarga(inicio)}. Antes de esa fecha no se registran sellos, canjes ni historias.`;
  }
  return `La temporada del Pase VOID terminó el ${fechaLarga(fin)}. Ya no se registran jugadores, sellos, canjes ni historias.`;
}

// ── Normalización de datos de contacto ─────────────────────────────────────

/**
 * Teléfono colombiano → '57' + 10 dígitos. Acepta "+57 310 342 0856",
 * "310 342 0856", "573103420856", "0057...". Devuelve null si no es válido.
 */
export function normalizarTelefono(entrada) {
  if (entrada === null || entrada === undefined) return null;
  let d = String(entrada).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 12 && d.startsWith('57')) d = d.slice(2);
  if (d.length === 10 && /^[36]/.test(d)) return `57${d}`;
  return null;
}

/** Usuario de Instagram → minúsculas, sin @ ni URL. null si no es válido. */
export function normalizarIg(entrada) {
  if (entrada === null || entrada === undefined) return null;
  let s = String(entrada).trim().toLowerCase();
  s = s.replace(/^(https?:\/\/)?(www\.)?instagram\.com\//, '');
  s = s.replace(/[/?#].*$/, '');
  s = s.replace(/^@+/, '');
  return /^[a-z0-9._]{1,30}$/.test(s) ? s : null;
}

/** Código de jugador → 'V-0012'. Acepta "v-12", "V0012", "v 12". null si no es válido. */
export function normalizarCodigo(entrada) {
  if (entrada === null || entrada === undefined) return null;
  const m = /^v[-\s]?(\d{1,6})$/i.exec(String(entrada).trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return n > 0 ? codigoDesdeId(n) : null;
}

export function codigoDesdeId(id) {
  return `V-${String(id).padStart(4, '0')}`;
}

/**
 * Decide qué buscó la persona en la consulta pública.
 * Devuelve { tipo: 'telefono'|'ig'|'codigo', valor } (valor null si el formato no sirve)
 * o null si la consulta está vacía.
 */
export function clasificarConsulta(q) {
  const s = String(q ?? '').trim();
  if (!s) return null;
  if (s.startsWith('@')) return { tipo: 'ig', valor: normalizarIg(s) };
  const codigo = normalizarCodigo(s);
  if (codigo) return { tipo: 'codigo', valor: codigo };
  if (/^[+\d\s().-]+$/.test(s)) return { tipo: 'telefono', valor: normalizarTelefono(s) };
  return { tipo: 'ig', valor: normalizarIg(s) };
}

/** Estación de juego para mostrar: espacios limpios y en mayúsculas ("ps5 1" → "PS5 1"). */
export function normalizarEstacion(entrada) {
  if (entrada === null || entrada === undefined) return null;
  const s = String(entrada).trim().replace(/\s+/g, ' ').toUpperCase();
  return s && s.length <= 30 && claveEstacion(s) ? s : null;
}

/**
 * Clave para comparar estaciones (regla de 4 horas): solo letras y dígitos, sin
 * tildes. "PS5-1", "ps5 1" y "PS51" son la misma estación. null si queda vacía.
 */
export function claveEstacion(entrada) {
  if (entrada === null || entrada === undefined) return null;
  const k = String(entrada)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return k || null;
}

// ── Alias público ──────────────────────────────────────────────────────────

function capitalizar(p) {
  return p ? p.charAt(0).toLocaleUpperCase('es-CO') + p.slice(1) : '';
}

/** "David Ruiz Pérez" → "David R." · "David" → "David". */
export function nombreCorto(nombre) {
  const partes = String(nombre ?? '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return 'Jugador';
  const primero = capitalizar(partes[0]);
  if (partes.length === 1) return primero;
  return `${primero} ${partes[1].charAt(0).toLocaleUpperCase('es-CO')}.`;
}

/**
 * Alias para el ranking y la consulta pública. Nunca muestra datos completos.
 * Menores: "Jugador V-00**" (el código completo es su llave de consulta).
 * Con Instagram: "@dav***". Sin Instagram: "David R.".
 */
export function aliasPublico(jugador) {
  if (jugador.is_minor) return `Jugador ${String(jugador.code).slice(0, -2)}**`;
  if (jugador.ig) {
    const visibles = Math.min(3, Math.max(1, jugador.ig.length - 1));
    return `@${jugador.ig.slice(0, visibles)}***`;
  }
  return nombreCorto(jugador.name);
}

// ── Tarjetas ───────────────────────────────────────────────────────────────

/**
 * Último día de vigencia (inclusive) de una tarjeta entregada en `fechaInicio`:
 * 30 días, pero nunca después del fin de temporada (`finTemporada`), porque
 * después de esa fecha no se registran sellos ni canjes (regla 7).
 */
export function vencimientoTarjeta(fechaInicio, finTemporada = null) {
  const vence = sumarDias(fechaInicio, DIAS_VIGENCIA_TARJETA);
  return finTemporada && finTemporada < vence ? finTemporada : vence;
}

/** Vencimiento efectivo de una tarjeta: su expires_at, limitado al fin de temporada. */
export function venceEfectivo(tarjeta, finTemporada = null) {
  return finTemporada && finTemporada < tarjeta.expires_at ? finTemporada : tarjeta.expires_at;
}

/**
 * Fecha desde la que cuentan los 30 días: hoy, o el inicio de temporada si el
 * jugador se registró antes (así no pierde días por inscribirse temprano).
 */
export function inicioVigencia(hoy, inicioTemporada) {
  return hoy < inicioTemporada ? inicioTemporada : hoy;
}

/**
 * 'completada' | 'vencida' | 'activa'. `expires_at` es YYYY-MM-DD inclusive.
 * Con `finTemporada`, una tarjeta no completada queda vencida después del cierre
 * de la temporada aunque su expires_at sea posterior.
 */
export function estadoTarjeta(tarjeta, hoy, finTemporada = null) {
  if (tarjeta.completed_at) return 'completada';
  if (hoy > venceEfectivo(tarjeta, finTemporada)) return 'vencida';
  return 'activa';
}

/** Cuenta sellos no anulados por tipo. */
export function contarSellos(sellos) {
  let horas = 0;
  let comida = 0;
  for (const s of sellos) {
    if (s.voided_at) continue;
    if (s.kind === 'horas') horas += 1;
    else if (s.kind === 'comida') comida += 1;
  }
  return { total: horas + comida, horas, comida };
}

/** Estado de cada premio de una tarjeta. */
export function estadoPremios({ estado, total, comida, canjeado3, canjeado5 }) {
  const activa = estado === 'activa';
  const prize3 = canjeado3 ? 'canjeado' : activa && total >= 3 ? 'disponible' : 'bloqueado';
  const prize5 = canjeado5
    ? 'canjeado'
    : activa && total >= SELLOS_POR_TARJETA && comida >= MIN_SELLOS_COMIDA
      ? 'disponible'
      : 'bloqueado';
  return { prize3, prize5 };
}

function sellos(n) {
  return n === 1 ? '1 sello' : `${n} sellos`;
}

/** Texto para el cliente: qué le falta en su tarjeta actual. */
export function textoFaltante({ estado, total, horas, comida, prize3, prize5, expiresAt, temporadaCerrada = false, finTemporada = null }) {
  if (temporadaCerrada) {
    const fin = fechaCorta(finTemporada || expiresAt);
    return estado === 'completada' || prize5 === 'canjeado'
      ? `Completaste esta tarjeta. La temporada del Pase VOID terminó el ${fin}: gracias por jugar.`
      : `La temporada del Pase VOID terminó el ${fin}. Desde ese día ya no se registran sellos ni se canjean premios.`;
  }
  if (estado === 'vencida') {
    return `Esta tarjeta venció el ${fechaCorta(expiresAt)}. Con tu próximo sello te entregamos una tarjeta nueva.`;
  }
  if (estado === 'completada' || prize5 === 'canjeado') {
    return 'Completaste esta tarjeta. Con tu próximo sello arrancas una nueva.';
  }
  if (prize5 === 'disponible') {
    return prize3 === 'disponible'
      ? '¡Tarjeta llena! Reclama en caja tu premio de 3 y luego el de 5 (al canjear el de 5 la tarjeta se cierra).'
      : '¡Tarjeta llena! Reclama en caja tu premio de 5: ramen + 2 horas.';
  }
  const faltan5 = SELLOS_POR_TARJETA - total;
  const comidaFaltante = Math.max(0, MIN_SELLOS_COMIDA - comida);
  let notaComida = '';
  if (comidaFaltante > 0) {
    let quien = comidaFaltante === 1 ? 'mínimo 1 debe' : `mínimo ${comidaFaltante} deben`;
    if (comidaFaltante === faltan5) quien = faltan5 === 1 ? 'ese debe' : 'todos deben';
    notaComida = ` (${quien} ser de comida de $20.000 o más)`;
  }
  const partes = [];
  if (total < 3 && prize3 !== 'canjeado') {
    partes.push(`Te ${total === 2 ? 'falta' : 'faltan'} ${sellos(3 - total)} para el premio de 3 y ${sellos(faltan5)} para el de 5${notaComida}.`);
  } else {
    if (prize3 === 'disponible') partes.push('Tu premio de 3 está listo para reclamar en caja.');
    partes.push(`Te ${faltan5 === 1 ? 'falta' : 'faltan'} ${sellos(faltan5)} para el premio de 5${notaComida}.`);
  }
  if (horas >= MAX_SELLOS_HORAS && comidaFaltante > 0) {
    partes.push('Ya tienes los 3 sellos de horas que admite la tarjeta.');
  }
  return partes.join(' ');
}

/**
 * Vista completa de una tarjeta (staff y público).
 * `sellosTarjeta` y `canjesTarjeta` son las filas de esa tarjeta.
 */
export function vistaTarjeta(tarjeta, sellosTarjeta, canjesTarjeta, hoy, finTemporada = null) {
  const estado = estadoTarjeta(tarjeta, hoy, finTemporada);
  const expiresAt = venceEfectivo(tarjeta, finTemporada);
  const temporadaCerrada = Boolean(finTemporada && hoy > finTemporada);
  const { total, horas, comida } = contarSellos(sellosTarjeta);
  const canjeado3 = canjesTarjeta.some((c) => Number(c.tier) === 3);
  const canjeado5 = canjesTarjeta.some((c) => Number(c.tier) === 5);
  const { prize3, prize5 } = estadoPremios({ estado, total, comida, canjeado3, canjeado5 });
  return {
    id: tarjeta.id,
    seq: tarjeta.seq,
    issuedAt: tarjeta.issued_at,
    expiresAt,
    completedAt: tarjeta.completed_at ?? null,
    status: estado,
    stamps: sellosTarjeta
      .filter((s) => !s.voided_at)
      .map((s) => ({ kind: s.kind, date: s.visit_date })), // la consulta pública quita la fecha
    total,
    comida,
    horas,
    prize3,
    prize5,
    missing: textoFaltante({ estado, total, horas, comida, prize3, prize5, expiresAt, temporadaCerrada, finTemporada }),
  };
}

// ── Elegibilidad (cada función devuelve { ok: true } o { ok: false, status, error }) ──

const OK = Object.freeze({ ok: true });
const rechazo = (status, error, extra) => ({ ok: false, status, error, ...extra });

/**
 * ¿Se pueden poner `count` sellos de `kind`?
 * sellosHoy: sellos no anulados del jugador en la fecha de hoy (todas sus tarjetas).
 * tarjeta: conteo { total, horas, comida } de la tarjeta activa.
 */
export function evaluarSellos({ kind, count, sellosHoy, tarjeta }) {
  const libresHoy = MAX_SELLOS_POR_VISITA - sellosHoy;
  if (count > libresHoy) {
    return rechazo(
      409,
      libresHoy <= 0
        ? 'Este jugador ya tiene 2 sellos hoy. El máximo es 2 por visita: el próximo sello va en su siguiente visita.'
        : 'Hoy solo le queda 1 sello a este jugador (máximo 2 por visita).',
    );
  }
  const libresTarjeta = SELLOS_POR_TARJETA - tarjeta.total;
  if (count > libresTarjeta) {
    return rechazo(
      409,
      libresTarjeta <= 0
        ? 'La tarjeta ya tiene 5 sellos. Canjea el premio de 5 para entregarle una tarjeta nueva.'
        : 'A esta tarjeta solo le cabe 1 sello más.',
    );
  }
  if (kind === 'horas' && tarjeta.horas + count > MAX_SELLOS_HORAS) {
    return rechazo(
      409,
      tarjeta.horas >= MAX_SELLOS_HORAS
        ? 'Esta tarjeta ya tiene 3 sellos de horas, que es el máximo. Los sellos que faltan deben ser de comida (compra de $20.000 o más).'
        : 'Solo cabe 1 sello de horas más en esta tarjeta (máximo 3). El resto debe ser de comida.',
    );
  }
  return OK;
}

/**
 * ¿Se puede canjear el premio `tier` (3 o 5) de la tarjeta?
 * historiaHoy: el jugador ya recibió premio de historia hoy (no acumulable).
 * Si se canjea el 5 sin haber canjeado el 3, se devuelve un aviso (la tarjeta se cierra).
 */
export function evaluarCanje({ tier, estado, total, comida, canjeado3, canjeado5, historiaHoy }) {
  if (estado === 'vencida') return rechazo(409, 'La tarjeta está vencida: ya no se pueden canjear sus premios.');
  if (estado === 'completada') return rechazo(409, 'Esta tarjeta ya está completada.');
  if (historiaHoy) {
    return rechazo(
      409,
      'Hoy ya recibió el premio de la historia de Instagram. El Pase VOID no es acumulable con la historia en la misma visita: puede canjear en su próxima visita.',
    );
  }
  if (tier === 3) {
    if (canjeado3) return rechazo(409, 'El premio de 3 de esta tarjeta ya se canjeó.');
    if (total < 3) return rechazo(409, `Faltan ${sellos(3 - total)} para el premio de 3.`);
    return OK;
  }
  if (canjeado5) return rechazo(409, 'El premio de 5 de esta tarjeta ya se canjeó.');
  if (total < SELLOS_POR_TARJETA) {
    return rechazo(409, `Faltan ${sellos(SELLOS_POR_TARJETA - total)} para el premio de 5.`);
  }
  if (comida < MIN_SELLOS_COMIDA) {
    return rechazo(
      409,
      `El premio de 5 exige mínimo 2 sellos de comida y esta tarjeta tiene ${comida}.`,
    );
  }
  if (!canjeado3) {
    return {
      ok: true,
      aviso: 'El premio de 3 de esta tarjeta no se canjeó. Al canjear el de 5 la tarjeta se cierra y el de 3 ya no se puede reclamar.',
    };
  }
  return OK;
}

/**
 * ¿Se puede registrar la historia de Instagram?
 * historiaSemana: la cuenta (o el jugador menor) ya tuvo historia esta semana.
 * estacionReciente: la estación tuvo premio de historia en las últimas 4 horas.
 * canjeHoy: el jugador vinculado ya canjeó un premio del Pase hoy.
 */
export function evaluarHistoria({ paidHourConfirmed, historiaSemana, estacionReciente, estacion, force, canjeHoy, proximoLunes }) {
  if (paidHourConfirmed !== true) {
    return rechazo(400, 'Confirma que pagó mínimo 1 hora: es requisito para el premio de la historia.');
  }
  if (historiaSemana) {
    return rechazo(
      409,
      `Esta cuenta ya recibió el premio de historia esta semana (de lunes a domingo). Puede volver a participar desde el lunes ${fechaCorta(proximoLunes)}.`,
    );
  }
  if (canjeHoy) {
    return rechazo(
      409,
      'Hoy ya canjeó un premio del Pase VOID. La historia no es acumulable con el Pase en la misma visita.',
    );
  }
  if (estacionReciente && !force) {
    return rechazo(
      409,
      `La estación ${estacion} ya tuvo premio de historia hace menos de 4 horas (1 premio por estación por visita). Si es otro grupo, confirma para registrarla de todas formas.`,
      { requiresForce: true },
    );
  }
  return OK;
}

/** Último día (inclusive) para usar la hora gratis de una historia. */
export function vencimientoHoraHistoria(fechaVisita) {
  return sumarDias(fechaVisita, DIAS_VIGENCIA_HORA_HISTORIA);
}

/**
 * Historia sin dueño: se borraron sus datos (el @ de alguien sin pase, o el jugador). Toda historia
 * nace con un jugador o con un @, así que sin ninguno de los dos ya nadie puede reclamar su hora.
 */
export function historiaSinDueno(historia) {
  return historia.player_id == null && historia.ig == null;
}

/**
 * 'usada' | 'borrada' | 'vencida' | 'pendiente'. 'borrada': sus datos se borraron antes de usar la
 * hora gratis; ya no cuenta como pendiente y no se puede marcar usada.
 */
export function estadoHistoria(historia, hoy) {
  if (historia.used_at) return 'usada';
  if (historiaSinDueno(historia)) return 'borrada';
  if (hoy > historia.expires_on) return 'vencida';
  return 'pendiente';
}

/**
 * ¿Anular un sello deja sin respaldo un premio ya entregado en su tarjeta? `validos`: sellos no
 * anulados de la tarjeta, contando este. `tiers`: premios canjeados en la tarjeta (3 y/o 5).
 * Si se entregó el de 5, la tarjeta no puede bajar de 5 sellos; si se entregó el de 3, de 3.
 */
export function evaluarAnulacionPremios({ validos, tiers }) {
  for (const tier of [5, 3]) {
    if (tiers.some((t) => Number(t) === tier) && validos - 1 < tier) {
      return rechazo(409, `No se puede anular: el premio de ${tier} sellos ya se entregó con este sello.`);
    }
  }
  return OK;
}

/**
 * ¿Se puede anular este sello? Admin siempre; cajero solo los suyos del mismo día. Nadie puede
 * dejar un premio canjeado sin los sellos que lo respaldan (`validos` y `tiers` de su tarjeta).
 */
export function evaluarAnulacion({ sello, staff, hoy, validos = null, tiers = [] }) {
  if (sello.voided_at) return rechazo(409, 'Este sello ya estaba anulado.');
  if (staff.role !== 'admin' && (sello.staff_id !== staff.id || sello.visit_date !== hoy)) {
    return rechazo(403, 'Solo puedes anular sellos que pusiste tú hoy. Para los demás, pídele a un admin.');
  }
  return validos === null ? OK : evaluarAnulacionPremios({ validos, tiers });
}

// ── Ranking y métricas ─────────────────────────────────────────────────────

/**
 * Ordena filas { playerId, stamps, reachedAt } y agrega `pos`.
 * Más sellos primero; en empate, quien llegó antes a ese total (reachedAt menor).
 */
export function ordenarRanking(filas) {
  return [...filas]
    .sort(
      (a, b) =>
        b.stamps - a.stamps ||
        String(a.reachedAt).localeCompare(String(b.reachedAt)) ||
        a.playerId - b.playerId,
    )
    .map((f, i) => ({ ...f, pos: i + 1 }));
}

/** Porcentaje con 1 decimal, o null si no hay base. */
export function porcentaje(parte, total) {
  if (!total) return null;
  return Math.round((parte / total) * 1000) / 10;
}

/** Promedio con 2 decimales, o 0 si no hay base. */
export function promedio(parte, total) {
  if (!total) return 0;
  return Math.round((parte / total) * 100) / 100;
}

// ── Validaciones de staff ──────────────────────────────────────────────────

/** PIN con el que se puede ingresar: 4 a 8 dígitos (los PIN viejos de 4 siguen sirviendo). */
export function pinValido(pin) {
  return typeof pin === 'string' && /^\d{4,8}$/.test(pin);
}

export const MENSAJE_PIN_NUEVO =
  'Elige otro PIN: de 6 a 8 dígitos, sin repetir (111111), sin secuencias (123456) y que no sea una fecha ni un patrón del teclado.';

// Los más usados que las reglas de abajo no atrapan.
const PIN_DEBILES = new Set([
  '102030', '10203040', '112358', '123457', '123465', '1234321', '12344321', '1234560', '135790', '142536',
  '147896', '14789632', '12369874', '246810', '314159',
]);
// Dos líneas del teclado, en cualquier sentido: 123789, 147258, 159753.
const PIN_TECLADO = /^(123|456|789|147|258|369|159|357|321|654|987|741|852|963|951|753){2}$/;
const PIN_GRUPOS = /^(?:(?:(\d)\1)+|(?:(\d)\2\2)+)$/; // 112233, 222333

const DD = '(0[1-9]|[12]\\d|3[01])';
const MM = '(0[1-9]|1[0-2])';
const AAAA = '(19|20)\\d\\d';
/** Fechas de 6 u 8 dígitos: DDMMAA, AAMMDD, MMAAAA, AAAAMM, DDMMAAAA y AAAAMMDD. */
const PIN_FECHA = new RegExp(
  `^(${DD}${MM}\\d\\d|\\d\\d${MM}${DD}|${MM}${AAAA}|${AAAA}${MM}|${DD}${MM}${AAAA}|${AAAA}${MM}${DD})$`,
);

/** PIN nuevo (setup, empleado nuevo, reset o reactivación): 6 a 8 dígitos y difícil de adivinar. */
export function pinNuevoValido(pin) {
  if (typeof pin !== 'string' || !/^\d{6,8}$/.test(pin)) return false;
  if (PIN_DEBILES.has(pin) || [PIN_FECHA, PIN_TECLADO, PIN_GRUPOS].some((r) => r.test(pin))) return false;
  if (/^(\d{1,4})\1+$/.test(pin)) return false; // 111111, 121212, 123123, 12341234
  if ([...pin].some((d) => pin.replaceAll(d, '').length === 1)) return false; // 000001, 100000
  // Mismo salto entre todos los dígitos: 123456, 654321, 890123.
  const salto = (i) => (pin[i] - pin[i - 1] + 10) % 10;
  return [...pin].some((_, i) => i > 1 && salto(i) !== salto(1));
}

export function normalizarIniciales(entrada) {
  if (typeof entrada !== 'string') return null; // llega de un formulario público: puede ser cualquier cosa
  const s = entrada.trim().toUpperCase();
  return /^[A-ZÁÉÍÓÚÑ]{1,4}$/.test(s) ? s : null;
}

/** Para comparar iniciales: sin mayúsculas ni tildes ("áp" = "AP"). null si no son válidas. */
export function claveIniciales(entrada) {
  const s = normalizarIniciales(entrada);
  return s && s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizarNombre(entrada) {
  const s = String(entrada ?? '').trim().replace(/\s+/g, ' ');
  return s.length >= 2 && s.length <= 60 ? s : null;
}
