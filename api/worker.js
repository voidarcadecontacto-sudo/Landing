// API del Pase VOID: recibe una Request y devuelve una Response. No sabe de AWS:
// la corre infra/lambda.mjs (con DynamoDB) o infra/local.mjs (con la tabla en memoria).
// env.DB es { mesa, cupos } (api/mesa.js); env.alGuardar anota líneas para el registro.

import {
  claseDeAparato,
  cerrarSesion,
  consumirCupo,
  cookieBorrada,
  cookieSesion,
  crearSesion,
  hashEquipo,
  hashPin,
  igualesSeguro,
  ipDe,
  liberarIntento,
  recordarEquipo,
  reservarIntento,
  staffConPin,
  staffDeSesion,
  verificarPin,
} from './auth.js';
import * as db from './db.js';
import { errorJson, exigir, HttpError, idDeRuta, json, leerJson } from './http.js';
import {
  claveIniciales,
  clasificarConsulta,
  contarSellos,
  enTemporada,
  esFechaValida,
  estadoHistoria,
  estadoTarjeta,
  evaluarAnulacion,
  evaluarCanje,
  evaluarHistoria,
  evaluarSellos,
  fechaBogota,
  fechaLarga,
  HORAS_BLOQUEO_ESTACION,
  lunesDe,
  MENSAJE_PIN_NUEVO,
  mensajeFueraDeTemporada,
  normalizarCodigo,
  normalizarEstacion,
  normalizarIg,
  normalizarIniciales,
  normalizarNombre,
  normalizarTelefono,
  pinNuevoValido,
  pinValido,
  resolverAhora,
  sumarDias,
  vencimientoHoraHistoria,
} from './reglas.js';

const AVISO_POS = 'Recuerda registrar el premio en caja (POS) como venta con 100% de descuento.';
const MENSAJE_CRUCE = 'Otro registro de este jugador se hizo al mismo tiempo. Recarga su ficha e intenta de nuevo.';

// Límites de uso (reloj real). La consulta pública: 30 por minuto por red.
const CONSULTAS_POR_MINUTO = 30;

// ── Contexto por petición ──────────────────────────────────────────────────

function programa(env) {
  const { PROGRAM_START: inicio, PROGRAM_END: fin } = env; // de config/temporada.json
  if (!esFechaValida(inicio) || !esFechaValida(fin)) {
    throw new HttpError(500, 'Las fechas de la temporada (PROGRAM_START / PROGRAM_END) están mal configuradas.');
  }
  return { inicio, fin };
}

function crearContexto(request, env, params) {
  if (!env.DB) throw new HttpError(500, 'La base de datos del Pase VOID no está conectada.');
  const ahora = resolverAhora(env.DEV_NOW, request.headers.get('x-dev-now'));
  if (!ahora) throw new HttpError(400, 'DEV_NOW o X-Dev-Now no es una fecha válida (usa ISO, p. ej. 2026-12-05T15:00).');
  const { inicio, fin } = programa(env);
  return {
    request,
    env,
    db: env.DB,
    params,
    ahora,
    ahoraIso: ahora.toISOString(),
    hoy: fechaBogota(ahora),
    inicio,
    fin,
    staff: null,
  };
}

function exigirTemporada(ctx) {
  if (!enTemporada(ctx.hoy, ctx.inicio, ctx.fin)) {
    throw new HttpError(409, mensajeFueraDeTemporada(ctx.hoy, ctx.inicio, ctx.fin));
  }
}

/** Jugadores: se registran desde antes del inicio (no pierden días), pero no después del fin. */
function exigirTemporadaAbierta(ctx) {
  if (ctx.hoy > ctx.fin) throw new HttpError(409, mensajeFueraDeTemporada(ctx.hoy, ctx.inicio, ctx.fin));
}

async function detalle(ctx, playerId) {
  const d = await db.detalleJugador(ctx.db, playerId, ctx);
  if (!d) throw new HttpError(404, 'No encontramos ese jugador.');
  return d;
}

/** Detalle para el staff (sin campos internos). */
function vistaDetalle(d) {
  const { jugador, rawStories, currentCard, ...resto } = d;
  return resto;
}

function booleano(v) {
  return v === true || v === 1 || v === 'true';
}

// ── Público ────────────────────────────────────────────────────────────────

async function getPrograma(ctx) {
  return json({
    start: ctx.inicio,
    end: ctx.fin,
    today: ctx.hoy,
    active: enTemporada(ctx.hoy, ctx.inicio, ctx.fin),
  });
}

/**
 * GET /api/pase/consulta?q=V-0012 — solo con el código de tarjeta (lo usan los enlaces
 * compartidos). Teléfono e Instagram van por POST para que no queden en URLs ni registros.
 */
async function getConsulta(ctx) {
  const q = (new URL(ctx.request.url).searchParams.get('q') || '').slice(0, 80);
  const c = clasificarConsulta(q);
  if (c && c.tipo !== 'codigo') {
    throw new HttpError(400, 'Por privacidad, el teléfono y el Instagram se consultan desde la página del Pase VOID, no en el enlace.');
  }
  return consultar(ctx, q);
}

/** POST /api/pase/consulta { q } — teléfono, @instagram o código. */
async function postConsulta(ctx) {
  const body = await leerJson(ctx.request);
  return consultar(ctx, typeof body.q === 'string' ? body.q.slice(0, 80) : '');
}

async function consultar(ctx, q) {
  if (!(await consumirCupo(ctx.db, `consulta:${ipDe(ctx.request)}`, CONSULTAS_POR_MINUTO, 60 * 1000))) {
    throw new HttpError(429, 'Hiciste muchas consultas seguidas. Espera un minuto e inténtalo de nuevo.');
  }
  const c = clasificarConsulta(q);
  if (!c) throw new HttpError(400, 'Escribe tu teléfono, tu @instagram o tu código V-0000.');
  if (!c.valor) {
    const mensajes = {
      telefono: 'Ese teléfono no parece válido. Escríbelo con 10 dígitos, por ejemplo 310 123 4567.',
      ig: 'Ese usuario de Instagram no parece válido.',
      codigo: 'Ese código no parece válido. Tiene la forma V-0012.',
    };
    throw new HttpError(400, mensajes[c.tipo]);
  }
  const campo = { telefono: 'phone', ig: 'ig', codigo: 'code' }[c.tipo];
  const jugador = await db.jugadorPorCampo(ctx.db, campo, c.valor);
  if (!jugador) {
    throw new HttpError(404, 'No encontramos ese jugador. Pide en caja que te registren en el Pase VOID.');
  }
  const d = await detalle(ctx, jugador.id);
  const card = d.currentCard;

  // Historia de esta semana y si hay una hora gratis pendiente (sin usar ni vencer).
  const semana = lunesDe(ctx.hoy);
  const usadaSemana = d.rawStories.some((h) => h.week_start === semana);
  const pendiente = d.rawStories.some((h) => estadoHistoria(h, ctx.hoy) === 'pendiente');

  // Los códigos son consecutivos y cualquiera puede probarlos. Por eso no sale el teléfono, ni el
  // Instagram completo, ni las fechas de sellos, visitas o historias (el vencimiento de la hora
  // gratis es la fecha de la historia + 7 días: ese dato se da en caja).
  return json({
    alias: jugador.is_minor ? `Jugador ${jugador.code}` : d.player.alias,
    code: d.player.code,
    season: d.season,
    card: card && {
      seq: card.seq,
      expiresAt: card.expiresAt,
      status: card.status,
      stamps: card.stamps.map(({ kind }) => ({ kind })),
      total: card.total,
      comida: card.comida,
      horas: card.horas,
      prize3: card.prize3,
      prize5: card.prize5,
      missing: card.missing,
    },
    storyThisWeek: { used: usadaSemana, rewardPending: pendiente },
    program: { start: ctx.inicio, end: ctx.fin },
  });
}

async function getRankingPublico(ctx) {
  const filas = await db.ranking(ctx.db, ctx);
  return json({
    updatedAt: ctx.ahoraIso,
    top: filas.slice(0, 10).map((f) => ({
      pos: f.pos,
      alias: f.alias,
      stamps: f.stamps,
      cardsCompleted: f.cardsCompleted,
    })),
  });
}

// ── Sesión del staff ───────────────────────────────────────────────────────

/**
 * Sin límite de intentos a propósito: la clave es aleatoria (96 bits, infra/publicar.sh) y no se
 * puede adivinar probando. Con un límite, cualquiera podría impedir que el dueño cree su cuenta.
 */
async function postSetup(ctx) {
  const body = await leerJson(ctx.request);
  if ((await db.contarStaff(ctx.db)) > 0) {
    throw new HttpError(409, 'El sistema ya tiene empleados. Ingresa con tus iniciales y tu PIN.');
  }
  if (!ctx.env.SETUP_KEY) {
    throw new HttpError(403, 'Falta configurar la clave SETUP_KEY en el servidor.');
  }
  if (typeof body.setupKey !== 'string' || !igualesSeguro(body.setupKey, ctx.env.SETUP_KEY)) {
    throw new HttpError(403, 'La clave de instalación no es correcta. Cópiala completa, sin espacios ni comillas.');
  }
  const datos = validarEmpleado(body, { role: 'admin' });
  const { hash, salt } = await hashPin(datos.pin);
  // `primero`: si otra persona terminó la configuración al mismo tiempo, esta no crea otro admin.
  const creado = await db.crearStaff(ctx.db, { ...datos, hash, salt, ahoraIso: new Date().toISOString(), primero: true });
  if (!creado) throw new HttpError(409, 'El sistema ya tiene empleados. Ingresa con tus iniciales y tu PIN.');
  return json({ staff: db.vistaStaff(creado) }, 201, await abrirSesion(ctx, creado.id));
}

/** Cookies de un ingreso correcto: la sesión y la marca de aparato conocido. */
async function abrirSesion(ctx, staffId, equipoConocido = null) {
  return [
    cookieSesion(await crearSesion(ctx.db, staffId)),
    await recordarEquipo(ctx.db, ctx.request, staffId, equipoConocido),
  ];
}

async function postLogin(ctx) {
  const body = await leerJson(ctx.request);
  const cuenta = claveIniciales(body.initials);
  if (!cuenta) throw new HttpError(400, 'Escribe tus iniciales (de 1 a 4 letras). Si no ves dónde, actualiza la página.');
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  if (!pinValido(pin)) throw new HttpError(400, 'El PIN tiene entre 4 y 8 dígitos.');

  const aparato = await claseDeAparato(ctx.db, ctx.request, cuenta);
  // Reserva atómica: si algún tope está lleno, 429 sin calcular PBKDF2. Queda como fallo
  // salvo que el PIN sea correcto.
  const intento = await reservarIntento(ctx.db, { ...aparato, cuenta, ip: ipDe(ctx.request) });
  const empleado = await staffConPin(await db.staffConIniciales(ctx.db, cuenta), pin);
  if (!empleado) {
    throw new HttpError(401, 'Las iniciales o el PIN no son correctos. Usa las iniciales que te asignó el admin. Si aún no tienes cuenta, pídele que te agregue en Equipo.');
  }
  await liberarIntento(ctx.db, intento);
  return json({ staff: db.vistaStaff(empleado) }, 200, await abrirSesion(ctx, empleado.id, aparato.equipo));
}

async function postLogout(ctx) {
  await leerJson(ctx.request);
  await cerrarSesion(ctx.db, ctx.request);
  return json({ ok: true }, 200, [cookieBorrada()]);
}

async function getMe(ctx) {
  return json({ staff: { id: ctx.staff.id, name: ctx.staff.name, initials: ctx.staff.initials, role: ctx.staff.role } });
}

// ── Jugadores ──────────────────────────────────────────────────────────────

async function getJugadores(ctx) {
  const q = (new URL(ctx.request.url).searchParams.get('q') || '').trim().slice(0, 60);
  const digitos = q.replace(/\D/g, '');
  const filas = await db.buscarJugadores(ctx.db, {
    texto: q,
    digitos: /^[+\d\s().-]+$/.test(q) ? digitos : '',
    ig: normalizarIg(q),
    codigo: normalizarCodigo(q),
  });
  return json({ jugadores: filas.map(db.vistaJugador) });
}

/** Valida teléfono e ig de entrada. undefined = no vino; null = vacío. */
function leerContacto(body) {
  const out = {};
  if (body.phone !== undefined) {
    const crudo = body.phone === null ? '' : String(body.phone).trim();
    if (!crudo) out.phone = null;
    else {
      out.phone = normalizarTelefono(crudo);
      if (!out.phone) throw new HttpError(400, 'El teléfono no es válido. Escribe un celular de 10 dígitos, por ejemplo 310 123 4567.');
    }
  }
  if (body.ig !== undefined) {
    const crudo = body.ig === null ? '' : String(body.ig).trim();
    if (!crudo) out.ig = null;
    else {
      out.ig = normalizarIg(crudo);
      if (!out.ig) throw new HttpError(400, 'El usuario de Instagram no es válido (solo letras, números, punto y guion bajo).');
    }
  }
  return out;
}

async function verificarDuplicados(ctx, { phone, ig }, excluirId = null) {
  if (phone) {
    const otro = await db.jugadorPorCampo(ctx.db, 'phone', phone);
    if (otro && otro.id !== excluirId) {
      throw new HttpError(409, `Ese teléfono ya está registrado (${otro.code} · ${otro.name}).`, { id: otro.id });
    }
  }
  if (ig) {
    const otro = await db.jugadorPorCampo(ctx.db, 'ig', ig);
    if (otro && otro.id !== excluirId) {
      throw new HttpError(409, `Ese Instagram ya está registrado (${otro.code} · ${otro.name}).`, { id: otro.id });
    }
  }
}

async function postJugador(ctx) {
  const body = await leerJson(ctx.request);
  const name = normalizarNombre(body.name);
  if (!name) throw new HttpError(400, 'Escribe el nombre del jugador (entre 2 y 60 caracteres).');
  const isMinor = booleano(body.isMinor);
  const { phone = null, ig = null } = leerContacto(body);
  if (isMinor && ig) {
    throw new HttpError(400, 'A los menores de edad no se les guarda Instagram. Regístralo sin ese dato.');
  }
  if (!isMinor && !phone && !ig) {
    throw new HttpError(400, 'Escribe al menos el teléfono o el Instagram del jugador.');
  }
  // Ley 1581 de 2012: sin autorización no se guarda nada.
  if (body.consent !== true) {
    throw new HttpError(
      400,
      isMinor
        ? 'Falta la autorización de su acudiente para guardar sus datos. Sin ella no se puede registrar a un menor.'
        : 'Falta la autorización del jugador para guardar sus datos. Sin ella no se puede registrar.',
    );
  }
  // Después del fin quedaría sin tarjeta activa y sin poder recibir sellos.
  exigirTemporadaAbierta(ctx);
  await verificarDuplicados(ctx, { phone, ig });
  const id = await db.crearJugador(ctx.db, {
    name, phone, ig, isMinor, staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso, hoy: ctx.hoy,
    inicioTemporada: ctx.inicio, finTemporada: ctx.fin,
  });
  return json(vistaDetalle(await detalle(ctx, id)), 201);
}

async function getJugador(ctx) {
  return json(vistaDetalle(await detalle(ctx, idDeRuta(ctx.params.id, 'jugador'))));
}

async function patchJugador(ctx) {
  const id = idDeRuta(ctx.params.id, 'jugador');
  const body = await leerJson(ctx.request);
  const actual = await db.jugadorPorId(ctx.db, id);
  if (!actual) throw new HttpError(404, 'No encontramos ese jugador.');
  const cambios = leerContacto(body);
  if (body.name !== undefined) {
    cambios.name = normalizarNombre(body.name);
    if (!cambios.name) throw new HttpError(400, 'Escribe el nombre del jugador (entre 2 y 60 caracteres).');
  }
  if (actual.is_minor && cambios.ig) {
    throw new HttpError(400, 'A los menores de edad no se les guarda Instagram.');
  }
  const phone = cambios.phone !== undefined ? cambios.phone : actual.phone;
  const ig = cambios.ig !== undefined ? cambios.ig : actual.ig;
  if (!actual.is_minor && !phone && !ig) {
    throw new HttpError(400, 'El jugador debe quedar con teléfono o Instagram.');
  }
  await verificarDuplicados(ctx, { phone: cambios.phone, ig: cambios.ig }, id);
  await db.actualizarJugador(ctx.db, id, cambios);
  if (body.consent === true) await db.registrarAutorizacion(ctx.db, id, { staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso });
  return json(vistaDetalle(await detalle(ctx, id)));
}

// ── Borrado de datos personales (solo admin) ───────────────────────────────

/**
 * Deja constancia del borrado fuera de la base, para repetirlo si se restaura una copia vieja
 * (docs/pase-void.md). Sin datos personales. Se anota antes de borrar: infra/lambda.mjs solo lo
 * escribe si la respuesta salió bien.
 */
function anotarBorrado(ctx, tipo, cual = {}) {
  ctx.env.alGuardar({ evento: 'borrado', tipo, ...cual, fecha: ctx.ahoraIso, empleado: ctx.staff.id });
}

/** POST { confirm: 'V-0012' } — el admin escribe el código para no borrar a otro por error. */
async function postBorrarJugador(ctx) {
  const id = idDeRuta(ctx.params.id, 'jugador');
  const { confirm } = await leerJson(ctx.request);
  const jugador = await db.jugadorPorId(ctx.db, id);
  if (!jugador) throw new HttpError(404, 'No encontramos ese jugador.');
  if (normalizarCodigo(confirm) !== jugador.code) {
    throw new HttpError(400, `Para borrar sus datos escribe su código: ${jugador.code}.`);
  }
  anotarBorrado(ctx, 'jugador', { codigo: jugador.code });
  await db.borrarDatos(ctx.db, id, { staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso });
  return json({ ok: true, code: jugador.code });
}

/** Borra el @ de una historia de alguien sin pase (los demás se borran desde su ficha). */
async function postBorrarCuentaHistoria(ctx) {
  const id = idDeRuta(ctx.params.id, 'historia');
  await leerJson(ctx.request);
  const h = await db.historiaPorId(ctx.db, id);
  if (!h) throw new HttpError(404, 'No encontramos esa historia.');
  if (h.player_id) throw new HttpError(409, 'Esta historia es de un jugador con pase. Borra sus datos desde su ficha.');
  // Repetirlo no escribe otra línea: ya no hay nada que borrar.
  if (h.ig !== null) {
    anotarBorrado(ctx, 'historia', { id });
    await db.borrarCuentaHistoria(ctx.db, id);
  }
  return json({ ok: true });
}

const CONFIRMA_TEMPORADA = 'BORRAR TODO';

async function getDatos(ctx) {
  return json({ terminada: ctx.hoy > ctx.fin, fin: ctx.fin, ...(await db.contarDatos(ctx.db, ctx.hoy)) });
}

/**
 * Borra los datos personales de toda la temporada. Nunca pasa solo: es irreversible y lo decide
 * el dueño. Solo se puede cuando la temporada ya terminó.
 */
async function postBorrarDatos(ctx) {
  const { confirm } = await leerJson(ctx.request);
  if (ctx.hoy <= ctx.fin) {
    throw new HttpError(409, `La temporada termina el ${fechaLarga(ctx.fin)}. Los datos de todos se pueden borrar desde el día siguiente.`);
  }
  if (confirm !== CONFIRMA_TEMPORADA) throw new HttpError(400, `Para confirmar escribe ${CONFIRMA_TEMPORADA}.`);
  anotarBorrado(ctx, 'temporada');
  return json(await db.borrarDatos(ctx.db, null, { staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso }));
}

// ── Sellos ─────────────────────────────────────────────────────────────────

async function postSellos(ctx) {
  const body = await leerJson(ctx.request);
  const playerId = idDeRuta(body.playerId, 'jugador');
  const kind = body.kind;
  if (kind !== 'horas' && kind !== 'comida') {
    throw new HttpError(400, "El tipo de sello debe ser 'horas' (2 horas pagadas) o 'comida' (compra de $20.000 o más).");
  }
  const count = body.count === undefined ? 1 : Number(body.count);
  if (count !== 1 && count !== 2) throw new HttpError(400, 'Se pueden poner 1 o 2 sellos a la vez.');
  exigirTemporada(ctx);
  if (!(await db.jugadorPorId(ctx.db, playerId))) throw new HttpError(404, 'No encontramos ese jugador.');

  const sellosHoy = await db.sellosHoy(ctx.db, playerId, ctx.hoy);
  // Si la regla del día ya lo impide, no se entrega tarjeta nueva en vano.
  exigir(evaluarSellos({ kind, count, sellosHoy, tarjeta: { total: 0, horas: 0, comida: 0 } }));
  const card = await db.asegurarTarjeta(ctx.db, {
    playerId, ahoraIso: ctx.ahoraIso, hoy: ctx.hoy, staffId: ctx.staff.id, fin: ctx.fin,
  });
  const conteo = contarSellos(await db.sellosDeTarjeta(ctx.db, card.id));
  exigir(evaluarSellos({ kind, count, sellosHoy, tarjeta: conteo }));
  // La validación de arriba da el mensaje claro; la que cuenta es la de db.insertarSellos,
  // que se repite sobre lo último guardado (dos cajas a la vez no pueden pasarse del límite).
  const puestos = await db.insertarSellos(ctx.db, {
    cardId: card.id, playerId, kind, count, hoy: ctx.hoy, staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso,
  });
  if (puestos === 0) {
    const ahora = {
      kind,
      count,
      sellosHoy: await db.sellosHoy(ctx.db, playerId, ctx.hoy),
      tarjeta: contarSellos(await db.sellosDeTarjeta(ctx.db, card.id)),
    };
    exigir(evaluarSellos(ahora));
    throw new HttpError(409, MENSAJE_CRUCE);
  }
  return json(vistaDetalle(await detalle(ctx, playerId)));
}

async function postAnularSello(ctx) {
  const id = idDeRuta(ctx.params.id, 'sello');
  const body = await leerJson(ctx.request);
  const reason = String(body.reason ?? '').trim().replace(/\s+/g, ' ');
  if (reason.length < 3) throw new HttpError(400, 'Escribe el motivo de la anulación.');
  if (reason.length > 200) throw new HttpError(400, 'El motivo es muy largo (máximo 200 caracteres).');
  const sello = await db.selloPorId(ctx.db, id);
  if (!sello || !(await db.jugadorPorId(ctx.db, sello.player_id))) throw new HttpError(404, 'No encontramos ese sello.');
  // Un premio ya entregado no puede quedar sin sus sellos. db.anularSello lo vuelve a exigir.
  const [sellos, canjes] = await Promise.all([db.sellosDeTarjeta(ctx.db, sello.card_id), db.canjesDeTarjeta(ctx.db, sello.card_id)]);
  exigir(evaluarAnulacion({
    sello,
    staff: ctx.staff,
    hoy: ctx.hoy,
    validos: sellos.filter((s) => !s.voided_at).length,
    tiers: canjes.map((c) => c.tier),
  }));
  await db.anularSello(ctx.db, { id, reason, staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso });
  return json(vistaDetalle(await detalle(ctx, sello.player_id)));
}

// ── Canjes ─────────────────────────────────────────────────────────────────

async function postCanje(ctx) {
  const body = await leerJson(ctx.request);
  const playerId = idDeRuta(body.playerId, 'jugador');
  const tier = Number(body.tier);
  if (tier !== 3 && tier !== 5) throw new HttpError(400, 'El premio debe ser el de 3 o el de 5 sellos.');
  exigirTemporada(ctx);
  if (!(await db.jugadorPorId(ctx.db, playerId))) throw new HttpError(404, 'No encontramos ese jugador.');
  const card = await db.tarjetaActiva(ctx.db, playerId, ctx.hoy);
  if (!card) {
    throw new HttpError(409, 'Este jugador no tiene una tarjeta activa (está vencida o completada). Con su próximo sello recibe una nueva.');
  }
  const conteo = contarSellos(await db.sellosDeTarjeta(ctx.db, card.id));
  const canjes = await db.canjesDeTarjeta(ctx.db, card.id);
  const evaluacion = exigir(
    evaluarCanje({
      tier,
      estado: estadoTarjeta(card, ctx.hoy, ctx.fin),
      total: conteo.total,
      comida: conteo.comida,
      canjeado3: canjes.some((c) => c.tier === 3),
      canjeado5: canjes.some((c) => c.tier === 5),
      historiaHoy: await db.hayHistoriaHoy(ctx.db, playerId, ctx.hoy),
    }),
  );
  const registrado = await db.registrarCanje(ctx.db, {
    card, tier, hoy: ctx.hoy, staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso, fin: ctx.fin,
  });
  if (!registrado) {
    // Otra caja cambió algo entre la validación y el registro: se explica con datos frescos.
    const fresca = await db.tarjetaActiva(ctx.db, playerId, ctx.hoy);
    const canjesAhora = await db.canjesDeTarjeta(ctx.db, card.id);
    const conteoAhora = contarSellos(await db.sellosDeTarjeta(ctx.db, card.id));
    exigir(
      evaluarCanje({
        tier,
        estado: fresca && fresca.id === card.id ? 'activa' : 'completada',
        total: conteoAhora.total,
        comida: conteoAhora.comida,
        canjeado3: canjesAhora.some((c) => c.tier === 3),
        canjeado5: canjesAhora.some((c) => c.tier === 5),
        historiaHoy: await db.hayHistoriaHoy(ctx.db, playerId, ctx.hoy),
      }),
    );
    throw new HttpError(409, MENSAJE_CRUCE);
  }
  const premio = tier === 3 ? 'bebida + 1 hora de juego' : 'ramen + 2 horas de juego';
  return json({
    ...vistaDetalle(await detalle(ctx, playerId)),
    redeemed: { tier, prize: premio, newCard: tier === 5 },
    aviso: [evaluacion.aviso, AVISO_POS].filter(Boolean).join(' '),
  });
}

// ── Historias de Instagram ─────────────────────────────────────────────────

async function postHistoria(ctx) {
  const body = await leerJson(ctx.request);
  const station = normalizarEstacion(body.station);
  if (!station) throw new HttpError(400, 'Escribe la consola o estación donde juega (por ejemplo XBOX 360).');

  let jugador = null;
  let ig = null;
  if (body.playerId !== undefined && body.playerId !== null && body.playerId !== '') {
    jugador = await db.jugadorPorId(ctx.db, idDeRuta(body.playerId, 'jugador'));
    if (!jugador) throw new HttpError(404, 'No encontramos ese jugador.');
    ig = jugador.ig;
  } else if (body.ig) {
    ig = normalizarIg(body.ig);
    if (!ig) throw new HttpError(400, 'El usuario de Instagram no es válido.');
    jugador = await db.jugadorPorCampo(ctx.db, 'ig', ig);
  } else {
    throw new HttpError(400, 'Indica el @instagram de la historia o el jugador (menores: por su código).');
  }
  if (jugador && jugador.is_minor) ig = null; // de los menores no se guarda Instagram
  // Quien tiene pase ya autorizó al registrarse. La fecha y el empleado quedan en la historia.
  if (!jugador && body.consent !== true) {
    throw new HttpError(400, 'Esa cuenta no tiene pase: pregúntale si autoriza guardar su @ y marca la casilla. Sin eso no se puede registrar.');
  }

  exigirTemporada(ctx);
  const weekStart = lunesDe(ctx.hoy);
  const desde4h = new Date(ctx.ahora.getTime() - HORAS_BLOQUEO_ESTACION * 3600 * 1000).toISOString();
  const force = booleano(body.force);
  const evaluar = async () =>
    evaluarHistoria({
      paidHourConfirmed: body.paidHourConfirmed,
      historiaSemana: await db.hayHistoriaSemana(ctx.db, { ig, playerId: jugador?.id, weekStart }),
      canjeHoy: jugador ? await db.hayCanjeHoy(ctx.db, jugador.id, ctx.hoy) : false,
      estacionReciente: await db.hayHistoriaEstacion(ctx.db, station, desde4h),
      estacion: station,
      force,
      proximoLunes: sumarDias(weekStart, 7),
    });
  exigir(await evaluar());
  const withDrink = booleano(body.withDrink);
  // db.crearHistoria vuelve a exigir las reglas de semana, canje del día y estación (atómico).
  const id = await db.crearHistoria(ctx.db, {
    playerId: jugador?.id ?? null,
    ig,
    weekStart,
    visitDate: ctx.hoy,
    station,
    withDrink,
    firstVisit: booleano(body.firstVisit),
    expiresOn: vencimientoHoraHistoria(ctx.hoy),
    staffId: ctx.staff.id,
    ahoraIso: ctx.ahoraIso,
    force,
    desdeEstacionIso: desde4h,
  });
  if (id === null) {
    exigir(await evaluar());
    throw new HttpError(409, MENSAJE_CRUCE);
  }
  const historia = db.vistaHistoria(await db.historiaPorId(ctx.db, id), ctx.hoy);
  return json(
    {
      story: historia,
      player: jugador ? vistaDetalle(await detalle(ctx, jugador.id)) : null,
      aviso: `Premio: 1 hora gratis${withDrink ? ' + bebida gratis' : ''}. La hora se usa hoy o en la próxima visita hasta el ${fechaLarga(historia.expiresOn)}, según disponibilidad. ${AVISO_POS}`,
    },
    201,
  );
}

/** La hora gratis de esta historia se puede marcar usada, o el 409 que explica por qué no. */
function exigirHoraPendiente(h, hoy) {
  if (!h) throw new HttpError(404, 'No encontramos esa historia.');
  const estado = estadoHistoria(h, hoy);
  if (estado === 'usada') throw new HttpError(409, 'Esta hora gratis ya se había usado.');
  if (estado === 'borrada') throw new HttpError(409, 'Los datos de esta historia se borraron: ya no se sabe de quién es y su hora gratis no se puede usar.');
  if (estado === 'vencida') throw new HttpError(409, `Esta hora gratis venció el ${fechaLarga(h.expires_on)}.`);
}

async function postUsarHistoria(ctx) {
  const id = idDeRuta(ctx.params.id, 'historia');
  await leerJson(ctx.request);
  exigirHoraPendiente(await db.historiaPorId(ctx.db, id), ctx.hoy);
  // db.marcarHistoriaUsada lo vuelve a exigir sobre lo último guardado (otra caja, o un borrado a la vez).
  if (!(await db.marcarHistoriaUsada(ctx.db, { id, staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso }))) {
    exigirHoraPendiente(await db.historiaPorId(ctx.db, id), ctx.hoy);
    throw new HttpError(409, MENSAJE_CRUCE);
  }
  return json({ story: db.vistaHistoria(await db.historiaPorId(ctx.db, id), ctx.hoy) });
}

async function getHistorias(ctx) {
  const url = new URL(ctx.request.url);
  const desde = url.searchParams.get('desde') || lunesDe(ctx.hoy);
  const hasta = url.searchParams.get('hasta') || ctx.hoy;
  if (!esFechaValida(desde) || !esFechaValida(hasta)) {
    throw new HttpError(400, 'Las fechas deben tener el formato AAAA-MM-DD.');
  }
  if (desde > hasta) throw new HttpError(400, 'La fecha "desde" no puede ser posterior a "hasta".');
  const filas = await db.historiasEntre(ctx.db, desde, hasta);
  return json({ desde, hasta, historias: filas.map((h) => db.vistaHistoria(h, ctx.hoy)) });
}

// ── Métricas y ranking del staff ───────────────────────────────────────────

async function getMetricas(ctx) {
  const pedida = new URL(ctx.request.url).searchParams.get('semana');
  if (pedida && !esFechaValida(pedida)) throw new HttpError(400, 'La semana debe ser una fecha AAAA-MM-DD (lunes).');
  const lunes = lunesDe(pedida || ctx.hoy);
  const [actual, anterior] = await Promise.all([
    db.metricasSemana(ctx.db, lunes),
    db.metricasSemana(ctx.db, sumarDias(lunes, -7)),
  ]);
  return json({
    ...actual,
    anterior,
    nota: 'El ticket promedio y el costo sobre ventas se consultan en el POS.',
  });
}

async function getRankingStaff(ctx) {
  const filas = await db.ranking(ctx.db, ctx);
  return json({ updatedAt: ctx.ahoraIso, ranking: filas });
}

// ── Equipo (solo admin) ────────────────────────────────────────────────────

function validarEmpleado(body, { role } = {}) {
  const name = normalizarNombre(body.name);
  if (!name) throw new HttpError(400, 'Escribe el nombre del empleado (entre 2 y 60 caracteres).');
  const initials = normalizarIniciales(body.initials);
  if (!initials) throw new HttpError(400, 'Las iniciales deben ser de 1 a 4 letras, por ejemplo DR.');
  const rol = role || body.role;
  if (rol !== 'admin' && rol !== 'cajero') throw new HttpError(400, "El rol debe ser 'admin' o 'cajero'.");
  const pin = typeof body.pin === 'string' ? body.pin.trim() : String(body.pin ?? '');
  if (!pinNuevoValido(pin)) throw new HttpError(400, MENSAJE_PIN_NUEVO);
  return { name, initials, role: rol, pin };
}

/** Dos personas activas no pueden compartir iniciales: con ellas se ingresa y se firma cada sello. */
async function exigirInicialesLibres(ctx, iniciales, excluirId = null) {
  const otro = (await db.staffConIniciales(ctx.db, iniciales)).find((e) => e.id !== excluirId);
  if (otro) throw new HttpError(409, `Las iniciales ${otro.initials} ya las usa ${otro.name}. Elige otras, por ejemplo con una letra más.`);
}

async function getEquipo(ctx) {
  return json({ equipo: await db.listarStaff(ctx.db) });
}

async function postEquipo(ctx) {
  const datos = validarEmpleado(await leerJson(ctx.request));
  await exigirInicialesLibres(ctx, datos.initials);
  const { hash, salt } = await hashPin(datos.pin);
  const creado = await db.crearStaff(ctx.db, { ...datos, hash, salt, ahoraIso: new Date().toISOString() });
  return json({ staff: db.vistaStaff(creado) }, 201);
}

async function patchEquipo(ctx) {
  const id = idDeRuta(ctx.params.id, 'empleado');
  const body = await leerJson(ctx.request);
  const actual = await db.staffPorId(ctx.db, id);
  if (!actual) throw new HttpError(404, 'No encontramos ese empleado.');
  const cambios = {};
  if (body.active !== undefined) cambios.active = booleano(body.active);
  if (body.role !== undefined) {
    if (body.role !== 'admin' && body.role !== 'cajero') throw new HttpError(400, "El rol debe ser 'admin' o 'cajero'.");
    cambios.role = body.role;
  }
  if (body.initials !== undefined) {
    cambios.initials = normalizarIniciales(body.initials);
    if (!cambios.initials) throw new HttpError(400, 'Las iniciales deben ser de 1 a 4 letras, por ejemplo DR.');
  }
  // Quien vuelve al equipo entra con un PIN nuevo: el viejo pudo quedar en manos de otros.
  if (cambios.active && !actual.active && body.pin === undefined) {
    throw new HttpError(400, 'Para reactivar a esta persona escribe un PIN nuevo.');
  }
  if (body.pin !== undefined) {
    const pin = String(body.pin).trim();
    if (!pinNuevoValido(pin)) throw new HttpError(400, MENSAJE_PIN_NUEVO);
    if (cambios.active && !actual.active && (await verificarPin(pin, actual.pin_hash, actual.pin_salt))) {
      throw new HttpError(400, 'Ese es el PIN que tenía antes. Para reactivar a esta persona escribe uno distinto.');
    }
    Object.assign(cambios, await hashPin(pin));
  }
  // En una base vieja con iniciales repetidas cada quien sigue entrando con su PIN, pero hay
  // que corregirlas antes de cambiar un PIN: dos cuentas iguales en todo serían una sola.
  if (cambios.initials || cambios.hash) {
    await exigirInicialesLibres(ctx, cambios.initials || actual.initials, id);
  }
  if (!Object.keys(cambios).length) throw new HttpError(400, 'No hay cambios para guardar.');

  const pierdeAdmin = actual.role === 'admin' && actual.active && (cambios.active === false || cambios.role === 'cajero');
  if (pierdeAdmin) {
    if (id === ctx.staff.id) throw new HttpError(409, 'No puedes quitarte el rol de admin ni desactivarte a ti mismo.');
    if ((await db.contarAdminsActivos(ctx.db)) <= 1) throw new HttpError(409, 'Debe quedar al menos un admin activo.');
  }
  await db.actualizarStaff(ctx.db, actual, cambios, await hashEquipo(ctx.request));
  return json({ staff: db.vistaStaff(await db.staffPorId(ctx.db, id)) });
}

// ── Router ─────────────────────────────────────────────────────────────────
// acceso: 'publico' | 'staff' (cualquier empleado con sesión) | 'admin'

const RUTAS = [
  ['GET', '/api/pase/programa', getPrograma, 'publico'],
  ['GET', '/api/pase/consulta', getConsulta, 'publico'],
  ['POST', '/api/pase/consulta', postConsulta, 'publico'],
  ['GET', '/api/pase/ranking', getRankingPublico, 'publico'],
  ['POST', '/api/staff/setup', postSetup, 'publico'],
  ['POST', '/api/staff/login', postLogin, 'publico'],
  ['POST', '/api/staff/logout', postLogout, 'publico'],
  ['GET', '/api/staff/me', getMe, 'staff'],
  ['GET', '/api/staff/jugadores', getJugadores, 'staff'],
  ['POST', '/api/staff/jugadores', postJugador, 'staff'],
  ['GET', '/api/staff/jugadores/:id', getJugador, 'staff'],
  ['PATCH', '/api/staff/jugadores/:id', patchJugador, 'staff'],
  ['POST', '/api/staff/sellos', postSellos, 'staff'],
  ['POST', '/api/staff/sellos/:id/anular', postAnularSello, 'staff'],
  ['POST', '/api/staff/canjes', postCanje, 'staff'],
  ['GET', '/api/staff/historias', getHistorias, 'staff'],
  ['POST', '/api/staff/historias', postHistoria, 'staff'],
  ['POST', '/api/staff/historias/:id/usar', postUsarHistoria, 'staff'],
  ['GET', '/api/staff/metricas', getMetricas, 'staff'],
  ['GET', '/api/staff/ranking', getRankingStaff, 'staff'],
  ['POST', '/api/staff/jugadores/:id/borrar', postBorrarJugador, 'admin'],
  ['POST', '/api/staff/historias/:id/borrar-cuenta', postBorrarCuentaHistoria, 'admin'],
  ['GET', '/api/staff/datos', getDatos, 'admin'],
  ['POST', '/api/staff/datos/borrar', postBorrarDatos, 'admin'],
  ['GET', '/api/staff/equipo', getEquipo, 'admin'],
  ['POST', '/api/staff/equipo', postEquipo, 'admin'],
  ['PATCH', '/api/staff/equipo/:id', patchEquipo, 'admin'],
].map(([metodo, patron, manejador, acceso]) => ({
  metodo,
  regex: new RegExp(`^${patron.replace(/:(\w+)/g, '(?<$1>[^/]+)')}/?$`),
  manejador,
  acceso,
}));

async function manejarApi(request, env) {
  const { pathname } = new URL(request.url);
  const candidatas = RUTAS.map((r) => ({ r, m: r.regex.exec(pathname) })).filter((x) => x.m);
  if (!candidatas.length) return errorJson(404, 'Esa ruta de la API no existe.');
  const metodo = request.method === 'HEAD' ? 'GET' : request.method;
  const ruta = candidatas.find((x) => x.r.metodo === metodo);
  if (!ruta) return errorJson(405, 'Método no permitido para esta ruta.');

  const ctx = crearContexto(request, env, ruta.m.groups || {});
  if (ruta.r.acceso !== 'publico') {
    // Toda escritura exige JSON (lo valida leerJson) y sesión válida.
    ctx.staff = await staffDeSesion(ctx.db, request);
    if (!ctx.staff) throw new HttpError(401, 'Tu sesión terminó. Ingresa de nuevo con tus iniciales y tu PIN.');
    if (ruta.r.acceso === 'admin' && ctx.staff.role !== 'admin') {
      throw new HttpError(403, 'Esta sección es solo para administradores.');
    }
  }
  return ruta.r.manejador(ctx);
}

export default {
  async fetch(request, env) {
    try {
      return await manejarApi(request, env);
    } catch (err) {
      if (err instanceof HttpError) return errorJson(err.status, err.message, err.extra);
      if (/UNIQUE constraint failed/i.test(String(err?.message))) {
        return errorJson(409, 'Ese dato ya está registrado. Recarga e intenta de nuevo.');
      }
      console.error('Error no controlado en la API:', err);
      return errorJson(500, 'Algo salió mal en el servidor. Intenta de nuevo en un momento.');
    }
  },
};
