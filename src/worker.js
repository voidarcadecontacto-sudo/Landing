// Worker de Void Arcade: sirve la landing estática (public/) y la API del Pase VOID.
// Solo /api/* pasa por aquí (assets.run_worker_first en wrangler.jsonc); el resto lo
// sirve Cloudflare directo desde public/.

import {
  cerrarSesion,
  consumirCupo,
  cookieBorrada,
  cookieSesion,
  crearSesion,
  hashPin,
  ipDe,
  limpiarFallos,
  igualesSeguro,
  reservarIntento,
  staffConPin,
  staffDeSesion,
} from './auth.js';
import * as db from './db.js';
import { errorJson, exigir, HttpError, idDeRuta, json, leerJson } from './http.js';
import {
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
  mensajeFueraDeTemporada,
  normalizarCodigo,
  normalizarEstacion,
  normalizarIg,
  normalizarIniciales,
  normalizarNombre,
  normalizarTelefono,
  pinNuevoValido,
  pinValido,
  PIN_NUEVO_MIN,
  resolverAhora,
  sumarDias,
  vencimientoHoraHistoria,
} from './reglas.js';

const AVISO_POS = 'Recuerda registrar el premio en caja (POS) como venta con 100% de descuento.';
const MENSAJE_CRUCE = 'Otro registro de este jugador se hizo al mismo tiempo. Recarga su ficha e intenta de nuevo.';

// Límites de uso (reloj real). La consulta pública: 30 por minuto por red.
const CONSULTAS_POR_MINUTO = 30;
// Cambios de PIN (crear empleado o resetear): 10 cada 15 minutos por admin.
const CAMBIOS_PIN_POR_VENTANA = 10;
const VENTANA_CAMBIOS_PIN_MS = 15 * 60 * 1000;

// ── Contexto por petición ──────────────────────────────────────────────────

function programa(env) {
  const inicio = env.PROGRAM_START || '2026-12-03';
  const fin = env.PROGRAM_END || '2027-01-12';
  if (!esFechaValida(inicio) || !esFechaValida(fin)) {
    throw new HttpError(500, 'Las fechas de la temporada (PROGRAM_START / PROGRAM_END) están mal configuradas.');
  }
  return { inicio, fin };
}

function crearContexto(request, env, params) {
  if (!env.DB) throw new HttpError(500, 'La base de datos del Pase VOID no está conectada (binding DB).');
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

  // Historia de esta semana y hora gratis pendiente (la más reciente sin usar ni vencer).
  const semana = lunesDe(ctx.hoy);
  const usadaSemana = d.rawStories.some((h) => h.week_start === semana);
  const pendiente = d.rawStories.find((h) => estadoHistoria(h, ctx.hoy) === 'pendiente');

  // Solo datos del propio jugador, sin teléfono ni Instagram completo.
  return json({
    alias: d.player.alias,
    code: d.player.code,
    season: d.season,
    card: card && {
      seq: card.seq,
      // Solo la fecha (Bogotá): la hora exacta de registro no le sirve al cliente.
      issuedAt: fechaBogota(new Date(card.issuedAt)),
      expiresAt: card.expiresAt,
      status: card.status,
      stamps: card.stamps,
      total: card.total,
      comida: card.comida,
      horas: card.horas,
      prize3: card.prize3,
      prize5: card.prize5,
      missing: card.missing,
    },
    storyThisWeek: {
      used: usadaSemana,
      rewardPending: Boolean(pendiente),
      expiresOn: pendiente ? pendiente.expires_on : null,
    },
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

async function postSetup(ctx) {
  const body = await leerJson(ctx.request);
  const ip = ipDe(ctx.request);
  if ((await db.contarStaff(ctx.db)) > 0) {
    throw new HttpError(409, 'El sistema ya tiene empleados. Inicia sesión con tu PIN.');
  }
  if (!ctx.env.SETUP_KEY) {
    throw new HttpError(403, 'Falta configurar la clave SETUP_KEY en el servidor.');
  }
  // El intento se reserva antes de comparar la clave; si la clave es correcta se libera.
  await reservarIntento(ctx.db, ip);
  if (typeof body.setupKey !== 'string' || !igualesSeguro(body.setupKey, ctx.env.SETUP_KEY)) {
    throw new HttpError(403, 'La clave de configuración no es correcta.');
  }
  await limpiarFallos(ctx.db, ip);
  const datos = validarEmpleado(body, { role: 'admin' });
  const { hash, salt } = await hashPin(datos.pin);
  const creado = await db.crearStaff(ctx.db, { ...datos, hash, salt, ahoraIso: new Date().toISOString() });
  const token = await crearSesion(ctx.db, creado.id);
  return json({ staff: db.vistaStaff(creado) }, 201, [cookieSesion(token)]);
}

async function postLogin(ctx) {
  const body = await leerJson(ctx.request);
  const ip = ipDe(ctx.request);
  // Reserva atómica: si la red o el total ya llegaron al límite, 429 sin calcular PBKDF2.
  // La reserva queda como fallo salvo que el PIN sea correcto.
  await reservarIntento(ctx.db, ip);
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  const empleado = pinValido(pin) ? await staffConPin(await db.staffActivos(ctx.db), pin) : null;
  if (!empleado) throw new HttpError(401, 'PIN incorrecto.');
  await limpiarFallos(ctx.db, ip);
  const token = await crearSesion(ctx.db, empleado.id);
  return json({ staff: db.vistaStaff(empleado) }, 200, [cookieSesion(token)]);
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
  return json(vistaDetalle(await detalle(ctx, id)));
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
  // La validación de arriba da el mensaje claro; la que cuenta es la del INSERT
  // condicionado, que es atómica (dos cajas a la vez no pueden pasarse del límite).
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
  if (!sello) throw new HttpError(404, 'No encontramos ese sello.');
  exigir(evaluarAnulacion({ sello, staff: ctx.staff, hoy: ctx.hoy }));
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
  // El INSERT vuelve a exigir las reglas de semana, canje del día y estación (atómico).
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

async function postUsarHistoria(ctx) {
  const id = idDeRuta(ctx.params.id, 'historia');
  await leerJson(ctx.request);
  const h = await db.historiaPorId(ctx.db, id);
  if (!h) throw new HttpError(404, 'No encontramos esa historia.');
  const estado = estadoHistoria(h, ctx.hoy);
  if (estado === 'usada') throw new HttpError(409, 'Esta hora gratis ya se había usado.');
  if (estado === 'vencida') throw new HttpError(409, `Esta hora gratis venció el ${fechaLarga(h.expires_on)}.`);
  await db.marcarHistoriaUsada(ctx.db, { id, staffId: ctx.staff.id, ahoraIso: ctx.ahoraIso });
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
  if (!pinNuevoValido(pin)) throw new HttpError(400, `El PIN debe tener entre ${PIN_NUEVO_MIN} y 8 dígitos.`);
  return { name, initials, role: rol, pin };
}

/**
 * El ingreso es solo con PIN, así que dos personas no pueden compartirlo. Como el 409
 * revela que un PIN existe, cada admin tiene un cupo de cambios de PIN por ventana y
 * cada choque queda en el registro del Worker.
 */
async function verificarPinLibre(ctx, pin, excluirId = null) {
  if (!(await consumirCupo(ctx.db, `pin:${ctx.staff.id}`, CAMBIOS_PIN_POR_VENTANA, VENTANA_CAMBIOS_PIN_MS))) {
    throw new HttpError(429, 'Hiciste muchos cambios de PIN seguidos. Espera 15 minutos e intenta de nuevo.');
  }
  const activos = (await db.staffActivos(ctx.db)).filter((e) => e.id !== excluirId);
  if (await staffConPin(activos, pin)) {
    console.warn(`Pase VOID: el admin ${ctx.staff.id} (${ctx.staff.initials}) eligió un PIN que ya usa otra persona.`);
    throw new HttpError(409, 'Ese PIN ya lo usa otra persona del equipo. Elige otro.');
  }
}

async function getEquipo(ctx) {
  return json({ equipo: await db.listarStaff(ctx.db) });
}

async function postEquipo(ctx) {
  const datos = validarEmpleado(await leerJson(ctx.request));
  await verificarPinLibre(ctx, datos.pin);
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
  if (body.pin !== undefined) {
    const pin = String(body.pin).trim();
    if (!pinNuevoValido(pin)) throw new HttpError(400, `El PIN debe tener entre ${PIN_NUEVO_MIN} y 8 dígitos.`);
    await verificarPinLibre(ctx, pin, id);
    Object.assign(cambios, await hashPin(pin));
  }
  if (!Object.keys(cambios).length) throw new HttpError(400, 'No hay cambios para guardar.');

  const pierdeAdmin = actual.role === 'admin' && actual.active && (cambios.active === false || cambios.role === 'cajero');
  if (pierdeAdmin) {
    if (id === ctx.staff.id) throw new HttpError(409, 'No puedes quitarte el rol de admin ni desactivarte a ti mismo.');
    if ((await db.contarAdminsActivos(ctx.db)) <= 1) throw new HttpError(409, 'Debe quedar al menos un admin activo.');
  }
  await db.actualizarStaff(ctx.db, id, cambios);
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
    if (!ctx.staff) throw new HttpError(401, 'Tu sesión terminó. Ingresa de nuevo con tu PIN.');
    if (ruta.r.acceso === 'admin' && ctx.staff.role !== 'admin') {
      throw new HttpError(403, 'Esta sección es solo para administradores.');
    }
  }
  return ruta.r.manejador(ctx);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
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
