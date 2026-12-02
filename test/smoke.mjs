// Prueba de integración del Pase VOID contra un `wrangler dev` ya corriendo.
//
// Requisitos de la instancia (base local NUEVA, sin empleados):
//   npx wrangler d1 migrations apply void-pase --local --persist-to .wrangler/state-smoke
//   npx wrangler dev --port 8790 --persist-to .wrangler/state-smoke \
//     --var DEV_NOW:2026-12-01 --var SETUP_KEY:clave-smoke
// DEV_NOW habilita la cabecera X-Dev-Now, que esta prueba usa para "viajar" entre días
// (máximo 2 sellos por visita, semanas, vencimiento a 30 días) con una sola instancia.
//
// Uso:  node test/smoke.mjs http://127.0.0.1:8790     (o BASE_URL=... node test/smoke.mjs)
// Clave de setup: env SETUP_KEY (por defecto "clave-smoke").

import assert from 'node:assert/strict';

const BASE = (process.argv[2] || process.env.BASE_URL || 'http://127.0.0.1:8790').replace(/\/$/, '');
const SETUP_KEY = process.env.SETUP_KEY || 'clave-smoke';

let pasos = 0;
function paso(nombre) {
  pasos += 1;
  console.log(`  ✓ ${nombre}`);
}

function sumarDias(fecha, n) {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function lunesDe(fecha) {
  const dow = new Date(`${fecha}T00:00:00Z`).getUTCDay();
  return sumarDias(fecha, -((dow + 6) % 7));
}

/** Petición a la API. `dia` (YYYY-MM-DD) + `hora` fijan el "ahora" vía X-Dev-Now. */
async function api(metodo, ruta, { body, cookie, dia, hora = '15:00', json = true, ip } = {}) {
  const headers = {};
  if (dia) headers['X-Dev-Now'] = `${dia}T${hora}`;
  if (ip) headers['CF-Connecting-IP'] = ip;
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined || (json && metodo !== 'GET')) headers['Content-Type'] = 'application/json';
  if (!json) delete headers['Content-Type'];
  const res = await fetch(BASE + ruta, {
    method: metodo,
    headers,
    body: body !== undefined ? JSON.stringify(body) : metodo !== 'GET' && json ? '{}' : undefined,
  });
  const texto = await res.text();
  let data = null;
  try {
    data = JSON.parse(texto);
  } catch {
    data = texto;
  }
  const setCookie = res.headers.getSetCookie?.() || [];
  const sesion = setCookie.map((c) => /^void_staff=([^;]*)/.exec(c)).find(Boolean);
  return { status: res.status, data, texto, cookie: sesion ? `void_staff=${sesion[1]}` : null, headers: res.headers };
}

function esperar(r, status, contexto) {
  assert.equal(r.status, status, `${contexto}: esperaba ${status} y llegó ${r.status} → ${r.texto}`);
  if (status >= 400) {
    assert.equal(typeof r.data?.error, 'string', `${contexto}: el error debe venir como { error }`);
  }
  return r.data;
}

async function main() {
  console.log(`Smoke test del Pase VOID contra ${BASE}\n`);

  // ── Programa y viaje en el tiempo ──
  const prog0 = esperar(await api('GET', '/api/pase/programa'), 200, 'programa');
  const D0 = sumarDias(prog0.start, 1);
  const prog = esperar(await api('GET', '/api/pase/programa', { dia: D0 }), 200, 'programa con X-Dev-Now');
  assert.equal(
    prog.today,
    D0,
    'La instancia no acepta X-Dev-Now. Arráncala con --var DEV_NOW:<fecha> (ver cabecera de este archivo).',
  );
  assert.ok(prog.active, 'D0 debe estar dentro de la temporada');
  assert.ok(sumarDias(D0, 31) <= prog.end, 'La temporada debe durar al menos 33 días para probar el vencimiento');
  paso(`programa ${prog.start} → ${prog.end}; D0 = ${D0}`);

  // ── Sin sesión ──
  esperar(await api('GET', '/api/staff/me'), 401, 'me sin sesión');
  esperar(await api('GET', '/api/staff/jugadores'), 401, 'jugadores sin sesión');
  esperar(await api('POST', '/api/staff/sellos', { body: { playerId: 1, kind: 'horas', count: 1 } }), 401, 'sello sin sesión');
  esperar(await api('GET', '/api/no-existe'), 404, 'ruta inexistente');
  paso('401 sin sesión y 404 en rutas inexistentes');

  // ── Setup del primer admin ──
  esperar(
    await api('POST', '/api/staff/setup', { body: { setupKey: 'mala', name: 'Admin Prueba', initials: 'AP', pin: '135790' } }),
    403,
    'setup con clave mala',
  );
  const setup = await api('POST', '/api/staff/setup', {
    body: { setupKey: SETUP_KEY, name: 'Admin Prueba', initials: 'ap', pin: '135790' },
  });
  esperar(setup, 201, 'setup (¿la base local está vacía y SETUP_KEY coincide?)');
  assert.equal(setup.data.staff.role, 'admin');
  assert.equal(setup.data.staff.initials, 'AP');
  assert.ok(setup.cookie, 'setup debe dejar la sesión iniciada');
  const cookieSetup = setup.headers.get('set-cookie');
  assert.match(cookieSetup, /HttpOnly/);
  assert.match(cookieSetup, /Secure/);
  assert.match(cookieSetup, /SameSite=Strict/);
  esperar(
    await api('POST', '/api/staff/setup', { body: { setupKey: SETUP_KEY, name: 'Otro', initials: 'OT', pin: '999999' } }),
    409,
    'segundo setup',
  );
  paso('setup del primer admin (clave mala 403, segundo setup 409, cookie segura)');

  // ── Login por PIN ──
  const login = await api('POST', '/api/staff/login', { body: { pin: '135790' } });
  esperar(login, 200, 'login admin');
  const admin = login.cookie;
  assert.ok(admin);
  const me = esperar(await api('GET', '/api/staff/me', { cookie: admin }), 200, 'me admin');
  assert.equal(me.staff.role, 'admin');
  esperar(
    await api('POST', '/api/staff/login', { body: { pin: '135790' }, json: false }),
    400,
    'login sin Content-Type JSON',
  );
  paso('login por PIN y exigencia de Content-Type JSON');

  // ── Equipo: crear cajero ──
  const cajeroNuevo = esperar(
    await api('POST', '/api/staff/equipo', {
      cookie: admin,
      body: { name: 'Cajero Prueba', initials: 'CP', role: 'cajero', pin: '246810' },
    }),
    201,
    'crear cajero',
  );
  esperar(
    await api('POST', '/api/staff/equipo', { cookie: admin, body: { name: 'Repetido', initials: 'RP', role: 'cajero', pin: '246810' } }),
    409,
    'PIN repetido',
  );
  esperar(
    await api('POST', '/api/staff/equipo', { cookie: admin, body: { name: 'Corto', initials: 'CO', role: 'cajero', pin: '12' } }),
    400,
    'PIN corto',
  );
  esperar(
    await api('POST', '/api/staff/equipo', { cookie: admin, body: { name: 'Cuatro', initials: 'CU', role: 'cajero', pin: '4826' } }),
    400,
    'PIN nuevo de 4 dígitos (los nuevos piden mínimo 6)',
  );
  const cajero = (await api('POST', '/api/staff/login', { body: { pin: '246810' } })).cookie;
  assert.ok(cajero, 'login cajero');
  esperar(await api('GET', '/api/staff/equipo', { cookie: cajero }), 403, 'cajero en ruta de admin');
  const equipo = esperar(await api('GET', '/api/staff/equipo', { cookie: admin }), 200, 'listar equipo');
  assert.equal(equipo.equipo.length, 2);
  assert.ok(!JSON.stringify(equipo).includes('pin'), 'el equipo no expone PIN ni hash');
  paso('crear cajero (PIN repetido 409, rutas de admin 403 para cajero)');

  // ── Jugadores ──
  const ana = esperar(
    await api('POST', '/api/staff/jugadores', {
      cookie: cajero,
      dia: D0,
      body: { name: 'Ana Prueba Torres', phone: '+57 300 000 0001', ig: '@Ana.Prueba_Smoke', isMinor: false },
    }),
    201,
    'crear adulto',
  );
  assert.equal(ana.player.phone, '573000000001');
  assert.equal(ana.player.ig, 'ana.prueba_smoke');
  assert.match(ana.player.code, /^V-\d{4}$/);
  assert.equal(ana.card.seq, 1);
  assert.equal(ana.card.expiresAt, sumarDias(D0, 30));
  const anaId = ana.player.id;

  const menor = esperar(
    await api('POST', '/api/staff/jugadores', { cookie: cajero, dia: D0, body: { name: 'Menor Prueba', isMinor: true } }),
    201,
    'crear menor',
  );
  assert.equal(menor.player.ig, null);
  assert.equal(menor.player.isMinor, true);
  const menorId = menor.player.id;
  const menorCode = menor.player.code;

  esperar(
    await api('POST', '/api/staff/jugadores', { cookie: cajero, body: { name: 'Menor Con IG', ig: '@menor', isMinor: true } }),
    400,
    'menor con ig',
  );
  esperar(await api('POST', '/api/staff/jugadores', { cookie: cajero, body: { name: 'Sin Datos' } }), 400, 'adulto sin teléfono ni ig');
  const dup = esperar(
    await api('POST', '/api/staff/jugadores', { cookie: cajero, body: { name: 'Duplicado', phone: '3000000001' } }),
    409,
    'teléfono duplicado',
  );
  assert.equal(dup.id, anaId, 'el 409 devuelve el id existente');
  esperar(
    await api('POST', '/api/staff/jugadores', { cookie: cajero, body: { name: 'Malo', phone: '12345' } }),
    400,
    'teléfono inválido',
  );
  const busq = esperar(await api('GET', '/api/staff/jugadores?q=ana', { cookie: cajero }), 200, 'buscar');
  assert.ok(busq.jugadores.some((j) => j.id === anaId));
  const busqCod = esperar(await api('GET', `/api/staff/jugadores?q=${encodeURIComponent(menorCode.toLowerCase())}`, { cookie: cajero }), 200, 'buscar por código');
  assert.equal(busqCod.jugadores[0].id, menorId);
  const busqTel = esperar(await api('GET', '/api/staff/jugadores?q=300%20000%200001', { cookie: cajero }), 200, 'buscar por teléfono');
  assert.ok(busqTel.jugadores.some((j) => j.id === anaId));
  paso(`crear jugadores: adulto ${ana.player.code} con teléfono + ig, menor ${menorCode} sin ig; duplicados 409`);

  // ── Sellos: máximo 2 por visita y máximo 3 de horas ──
  let d = esperar(
    await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D0, body: { playerId: anaId, kind: 'horas', count: 2 } }),
    200,
    'D0: 2 sellos de horas',
  );
  assert.equal(d.card.total, 2);
  assert.equal(d.today.remainingToday, 0);
  const r3 = await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D0, body: { playerId: anaId, kind: 'comida', count: 1 } });
  esperar(r3, 409, 'D0: 3.er sello del día');
  assert.match(r3.data.error, /2 sellos hoy/);
  esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D0, body: { playerId: anaId, kind: 'otro', count: 1 } }), 400, 'tipo inválido');

  const D1 = sumarDias(D0, 1);
  d = esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D1, body: { playerId: anaId, kind: 'horas', count: 1 } }), 200, 'D1: 3.er horas');
  assert.equal(d.card.horas, 3);
  const r4h = await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D1, body: { playerId: anaId, kind: 'horas', count: 1 } });
  esperar(r4h, 409, 'D1: 4.º sello de horas');
  assert.match(r4h.data.error, /3 sellos de horas/);
  d = esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D1, body: { playerId: anaId, kind: 'comida', count: 1 } }), 200, 'D1: comida');
  assert.equal(d.card.total, 4);
  assert.equal(d.card.prize3, 'disponible');
  assert.equal(d.card.prize5, 'bloqueado');
  paso('sellos: rechazo del 3.º del día y del 4.º de horas');

  // ── Canje de 3 y no acumulable con historia el mismo día ──
  const D2 = sumarDias(D0, 2);
  esperar(await api('POST', '/api/staff/canjes', { cookie: cajero, dia: D2, body: { playerId: anaId, tier: 5 } }), 409, 'D2: canje de 5 con 4 sellos');
  const c3 = esperar(await api('POST', '/api/staff/canjes', { cookie: cajero, dia: D2, body: { playerId: anaId, tier: 3 } }), 200, 'D2: canje de 3');
  assert.equal(c3.card.prize3, 'canjeado');
  assert.equal(c3.card.status, 'activa', 'el premio de 3 no cierra la tarjeta');
  assert.match(c3.aviso, /POS/);
  esperar(await api('POST', '/api/staff/canjes', { cookie: cajero, dia: D2, body: { playerId: anaId, tier: 3 } }), 409, 'D2: canje de 3 repetido');
  const hNoAc = await api('POST', '/api/staff/historias', {
    cookie: cajero,
    dia: D2,
    body: { ig: '@ana.prueba_smoke', station: 'PS5-1', paidHourConfirmed: true, withDrink: false, firstVisit: false },
  });
  esperar(hNoAc, 409, 'D2: historia el mismo día de un canje');
  assert.match(hNoAc.data.error, /no es acumulable/);
  paso('canje de 3 (no cierra tarjeta) e historia rechazada el mismo día del canje');

  // ── Canje de 5: cierra la tarjeta y entrega una nueva ──
  const D3 = sumarDias(D0, 3);
  d = esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D3, body: { playerId: anaId, kind: 'comida', count: 1 } }), 200, 'D3: 5.º sello');
  assert.equal(d.card.total, 5);
  assert.equal(d.card.prize5, 'disponible');
  esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D3, body: { playerId: anaId, kind: 'comida', count: 1 } }), 409, 'D3: tarjeta llena');
  const c5 = esperar(await api('POST', '/api/staff/canjes', { cookie: cajero, dia: D3, body: { playerId: anaId, tier: 5 } }), 200, 'D3: canje de 5');
  assert.equal(c5.redeemed.newCard, true);
  assert.equal(c5.card.seq, 2, 'se entrega la tarjeta 2');
  assert.equal(c5.card.total, 0);
  assert.equal(c5.cards[0].status, 'completada');
  assert.equal(c5.season.cardsCompleted, 1);
  paso('canje de 5: tarjeta 1 completada y tarjeta 2 nueva');

  // ── Historias de Instagram ──
  // Día H = lunes de la semana siguiente a D3: H..H+6 quedan en la misma semana.
  const H = sumarDias(lunesDe(D3), 7);
  esperar(
    await api('POST', '/api/staff/historias', { cookie: cajero, dia: H, body: { ig: '@ana.prueba_smoke', station: 'PS5-1', paidHourConfirmed: false } }),
    400,
    'historia sin hora pagada',
  );
  const h1 = esperar(
    await api('POST', '/api/staff/historias', {
      cookie: cajero,
      dia: H,
      body: { ig: '@Ana.Prueba_Smoke', station: 'ps5-1', paidHourConfirmed: true, withDrink: true, firstVisit: true },
    }),
    201,
    'historia adulto',
  );
  assert.equal(h1.story.playerId, anaId, 'la historia se vincula al jugador por su ig');
  assert.equal(h1.story.station, 'PS5-1');
  assert.equal(h1.story.expiresOn, sumarDias(H, 7));
  assert.equal(h1.player.today.storyToday, true);
  const h2 = await api('POST', '/api/staff/historias', {
    cookie: cajero,
    dia: sumarDias(H, 1),
    hora: '16:00',
    body: { ig: 'ana.prueba_smoke', station: 'PC-3', paidHourConfirmed: true },
  });
  esperar(h2, 409, 'segunda historia en la misma semana');
  assert.match(h2.data.error, /esta semana/);
  // Los sellos sí se pueden poner el mismo día de la historia
  esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: H, body: { playerId: anaId, kind: 'horas', count: 1 } }), 200, 'sello el día de la historia');

  // Menor: 3 sellos para poder probar canje vs. historia en el otro sentido
  esperar(await api('POST', '/api/staff/sellos', { cookie: admin, dia: D0, body: { playerId: menorId, kind: 'horas', count: 2 } }), 200, 'menor D0');
  esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: D1, body: { playerId: menorId, kind: 'comida', count: 1 } }), 200, 'menor D1');
  const est = await api('POST', '/api/staff/historias', {
    cookie: cajero,
    dia: H,
    hora: '17:00',
    body: { playerId: menorId, station: 'PS5-1', paidHourConfirmed: true, withDrink: false, firstVisit: false },
  });
  esperar(est, 409, 'misma estación en menos de 4 horas');
  assert.equal(est.data.requiresForce, true);
  const hm = esperar(
    await api('POST', '/api/staff/historias', {
      cookie: cajero,
      dia: H,
      hora: '17:00',
      body: { playerId: menorId, station: 'PS5-1', paidHourConfirmed: true, force: true },
    }),
    201,
    'historia menor con force',
  );
  assert.equal(hm.story.ig, null, 'al menor no se le guarda Instagram');
  const canjeMenor = await api('POST', '/api/staff/canjes', { cookie: cajero, dia: H, body: { playerId: menorId, tier: 3 } });
  esperar(canjeMenor, 409, 'canje el mismo día de una historia');
  assert.match(canjeMenor.data.error, /no es acumulable/);
  esperar(await api('POST', '/api/staff/canjes', { cookie: cajero, dia: sumarDias(H, 1), body: { playerId: menorId, tier: 3 } }), 200, 'canje del menor al día siguiente');

  // Cuenta de IG que no es jugador registrado
  const hv = esperar(
    await api('POST', '/api/staff/historias', {
      cookie: cajero,
      dia: H,
      hora: '18:00',
      body: { ig: '@visitante.smoke', station: 'Simulador', paidHourConfirmed: true, firstVisit: true },
    }),
    201,
    'historia de visitante',
  );
  assert.equal(hv.story.playerId, null);
  assert.equal(hv.player, null);
  const lista = esperar(await api('GET', `/api/staff/historias?desde=${H}&hasta=${H}`, { cookie: cajero, dia: H }), 200, 'registro de historias');
  assert.equal(lista.historias.length, 3);
  paso('historias: hora pagada obligatoria, 1 por semana, estación con force, menor sin ig, no acumulable');

  // ── Marcar hora gratis usada ──
  const u1 = esperar(await api('POST', `/api/staff/historias/${h1.story.id}/usar`, { cookie: cajero, dia: sumarDias(H, 2) }), 200, 'usar hora');
  assert.equal(u1.story.status, 'usada');
  assert.equal(u1.story.usedBy, 'CP');
  esperar(await api('POST', `/api/staff/historias/${h1.story.id}/usar`, { cookie: cajero, dia: sumarDias(H, 2) }), 409, 'usar hora dos veces');
  const venc = await api('POST', `/api/staff/historias/${hv.story.id}/usar`, { cookie: cajero, dia: sumarDias(H, 8) });
  esperar(venc, 409, 'usar hora vencida');
  assert.match(venc.data.error, /venció/);
  paso('hora gratis: usada una vez, vencida a los 7 días');

  // ── Anular sellos ──
  const detMenor = esperar(await api('GET', `/api/staff/jugadores/${menorId}`, { cookie: cajero, dia: H }), 200, 'detalle menor');
  const selloAdmin = detMenor.stamps.find((s) => s.staff === 'AP');
  const selloCajeroViejo = detMenor.stamps.find((s) => s.staff === 'CP');
  esperar(await api('POST', `/api/staff/sellos/${selloAdmin.id}/anular`, { cookie: cajero, dia: D0, body: { reason: 'error' } }), 403, 'cajero anula sello de otro');
  esperar(await api('POST', `/api/staff/sellos/${selloCajeroViejo.id}/anular`, { cookie: cajero, dia: H, body: { reason: 'error' } }), 403, 'cajero anula sello de otro día');
  const nuevo = esperar(
    await api('POST', '/api/staff/sellos', { cookie: cajero, dia: sumarDias(H, 2), body: { playerId: menorId, kind: 'horas', count: 1 } }),
    200,
    'sello para anular',
  );
  const selloHoy = nuevo.stamps[nuevo.stamps.length - 1];
  esperar(await api('POST', `/api/staff/sellos/${selloHoy.id}/anular`, { cookie: cajero, dia: sumarDias(H, 2), body: {} }), 400, 'anular sin motivo');
  const anulado = esperar(
    await api('POST', `/api/staff/sellos/${selloHoy.id}/anular`, { cookie: cajero, dia: sumarDias(H, 2), body: { reason: 'Se marcó por error' } }),
    200,
    'cajero anula su sello del día',
  );
  assert.ok(anulado.stamps.find((s) => s.id === selloHoy.id).voidedAt);
  assert.equal(anulado.today.stampsToday, 0, 'el sello anulado no cuenta en el día');
  esperar(await api('POST', `/api/staff/sellos/${selloHoy.id}/anular`, { cookie: admin, body: { reason: 'otra vez' } }), 409, 'anular dos veces');
  esperar(
    await api('POST', `/api/staff/sellos/${selloAdmin.id}/anular`, { cookie: admin, dia: sumarDias(H, 3), body: { reason: 'Prueba de admin' } }),
    200,
    'admin anula cualquier sello',
  );
  paso('anular: cajero solo los suyos del día, admin siempre, motivo obligatorio');

  // ── Consulta pública (sin datos privados) ──
  const hoyC = sumarDias(H, 2);
  for (const q of ['3000000001', '+57 300 000 0001', '573000000001', '@ana.prueba_smoke', ana.player.code.toLowerCase()]) {
    const c = await api('POST', '/api/pase/consulta', { dia: hoyC, body: { q } });
    esperar(c, 200, `consulta "${q}"`);
    assert.equal(c.data.code, ana.player.code);
    assert.equal(c.data.alias, '@ana***');
    assert.ok(!c.texto.includes('573000000001'), 'la consulta no devuelve el teléfono');
    assert.ok(!c.texto.includes('ana.prueba_smoke'), 'la consulta no devuelve el Instagram completo');
    assert.ok(!c.texto.includes('Torres'), 'la consulta no devuelve el nombre completo');
  }
  const cAna = (await api('POST', '/api/pase/consulta', { dia: hoyC, body: { q: '3000000001' } })).data;
  assert.match(cAna.card.issuedAt, /^\d{4}-\d{2}-\d{2}$/, 'issuedAt público solo con la fecha');
  // GET solo acepta el código de tarjeta (enlaces compartidos); teléfono e ig van por POST
  const porGet = esperar(await api('GET', `/api/pase/consulta?q=${encodeURIComponent(ana.player.code)}`, { dia: hoyC }), 200, 'consulta GET por código');
  assert.equal(porGet.code, ana.player.code);
  esperar(await api('GET', '/api/pase/consulta?q=3000000001', { dia: hoyC }), 400, 'consulta GET con teléfono');
  esperar(await api('GET', '/api/pase/consulta?q=%40ana.prueba_smoke', { dia: hoyC }), 400, 'consulta GET con Instagram');
  assert.equal(cAna.card.seq, 2);
  assert.equal(cAna.season.cardsCompleted, 1);
  assert.equal(cAna.storyThisWeek.used, true);
  assert.equal(typeof cAna.card.missing, 'string');
  assert.deepEqual(Object.keys(cAna).sort(), ['alias', 'card', 'code', 'program', 'season', 'storyThisWeek']);
  const cMenor = esperar(await api('GET', `/api/pase/consulta?q=${menorCode}`, { dia: hoyC }), 200, 'consulta menor');
  assert.equal(cMenor.alias, `Jugador ${menorCode}`);
  assert.ok(!JSON.stringify(cMenor).includes('Menor Prueba'));
  esperar(await api('POST', '/api/pase/consulta', { dia: hoyC, body: { q: '3009999999' } }), 404, 'consulta inexistente');
  esperar(await api('POST', '/api/pase/consulta', { dia: hoyC, body: { q: '' } }), 400, 'consulta vacía');
  esperar(await api('POST', '/api/pase/consulta', { dia: hoyC, body: { q: '12345' } }), 400, 'consulta con teléfono inválido');
  paso('consulta pública por teléfono / @ig / código sin filtrar teléfono, ig ni nombre');

  // ── Ranking ──
  const rk = esperar(await api('GET', '/api/pase/ranking', { dia: hoyC }), 200, 'ranking público');
  assert.ok(rk.top.length >= 2 && rk.top.length <= 10);
  assert.equal(rk.top[0].alias, '@ana***');
  assert.equal(rk.top[0].pos, 1);
  assert.ok(!JSON.stringify(rk).includes('Ana Prueba'), 'el ranking público no muestra nombres reales');
  assert.ok(!JSON.stringify(rk).includes('Menor Prueba'));
  const rks = esperar(await api('GET', '/api/staff/ranking', { cookie: cajero, dia: hoyC }), 200, 'ranking staff');
  assert.equal(rks.ranking[0].name, 'Ana Prueba Torres');
  assert.equal(rks.ranking[0].stamps, 6);
  paso('ranking público con alias y ranking del staff con nombre real');

  // ── Métricas ──
  const lunesH = H;
  const m = esperar(await api('GET', `/api/staff/metricas?semana=${lunesH}`, { cookie: cajero, dia: hoyC }), 200, 'métricas');
  for (const k of [
    'historias', 'clientesNuevos', 'horasGratisEntregadas', 'horasGratisUsadas', 'bebidasHistoria', 'jugadoresConPase',
    'visitasPorJugador', 'sellosHoras', 'sellosComida', 'premios3', 'premios5', 'tarjetasEntregadas',
    'tarjetasCompletadas', 'tasaCompletadas',
  ]) {
    assert.ok(k in m, `métrica ${k}`);
    assert.ok(k in m.anterior, `métrica anterior ${k}`);
  }
  assert.equal(m.semana, lunesH);
  assert.equal(m.anterior.semana, sumarDias(lunesH, -7));
  assert.ok(m.historias >= 3);
  assert.ok(m.clientesNuevos >= 2);
  assert.ok(m.bebidasHistoria >= 1);
  assert.ok(m.horasGratisUsadas >= 1);
  const m0 = esperar(await api('GET', `/api/staff/metricas?semana=${D0}`, { cookie: admin, dia: hoyC }), 200, 'métricas semana D0');
  assert.ok(m0.sellosHoras + m0.anterior.sellosHoras + m0.sellosComida + m0.anterior.sellosComida >= 1);
  esperar(await api('GET', '/api/staff/metricas?semana=ayer', { cookie: admin }), 400, 'métricas con fecha inválida');
  paso('métricas de la semana y de la anterior');

  // ── Vencimiento a 30 días ──
  const pedro = esperar(
    await api('POST', '/api/staff/jugadores', { cookie: cajero, dia: D0, body: { name: 'Pedro Prueba', phone: '3000000002' } }),
    201,
    'crear jugador para vencimiento',
  );
  const pid = pedro.player.id;
  const dia30 = sumarDias(D0, 30);
  const dia31 = sumarDias(D0, 31);
  d = esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: dia30, body: { playerId: pid, kind: 'horas', count: 1 } }), 200, 'día 30: sello');
  assert.equal(d.card.seq, 1, 'el día 30 la tarjeta 1 sigue activa');
  const cv = esperar(await api('POST', '/api/pase/consulta', { dia: dia31, body: { q: '3000000002' } }), 200, 'consulta día 31');
  assert.equal(cv.card.status, 'vencida');
  assert.match(cv.card.missing, /venció/);
  esperar(await api('POST', '/api/staff/canjes', { cookie: cajero, dia: dia31, body: { playerId: pid, tier: 3 } }), 409, 'canje con tarjeta vencida');
  d = esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: dia31, body: { playerId: pid, kind: 'horas', count: 1 } }), 200, 'día 31: sello');
  assert.equal(d.card.seq, 2, 'el día 31 se entrega la tarjeta 2');
  assert.equal(d.card.total, 1);
  assert.equal(d.cards[0].status, 'vencida');
  paso('vencimiento: día 30 activa, día 31 vencida y tarjeta nueva con el siguiente sello');

  // ── Fuera de temporada ──
  const fuera = await api('POST', '/api/staff/sellos', { cookie: cajero, dia: sumarDias(prog.end, 1), body: { playerId: pid, kind: 'comida', count: 1 } });
  esperar(fuera, 409, 'sello fuera de temporada');
  assert.match(fuera.data.error, /terminó/);
  const antes = await api('POST', '/api/staff/historias', {
    cookie: cajero,
    dia: sumarDias(prog.start, -1),
    body: { ig: '@otra.cuenta', station: 'PC-9', paidHourConfirmed: true },
  });
  esperar(antes, 409, 'historia antes de la temporada');
  const tarde = sumarDias(prog.end, 1);
  const cFin = esperar(await api('POST', '/api/pase/consulta', { dia: tarde, body: { q: '3000000002' } }), 200, 'consulta después de la temporada');
  assert.equal(cFin.card.status, 'vencida', 'después del cierre la tarjeta no figura activa');
  assert.ok(cFin.card.expiresAt <= prog.end, 'el vencimiento nunca pasa del fin de temporada');
  assert.equal(cFin.card.prize3, 'bloqueado');
  assert.match(cFin.card.missing, /temporada del Pase VOID terminó/);
  paso('nada se registra fuera de la temporada y la consulta lo muestra (tarjeta vencida con la temporada)');

  // ── Concurrencia: las reglas se cumplen aunque lleguen peticiones a la vez ──
  const RD = sumarDias(H, 4);
  const RD2 = sumarDias(H, 5);
  const carrera = esperar(
    await api('POST', '/api/staff/jugadores', { cookie: cajero, dia: RD, body: { name: 'Carrera Sellos', phone: '3000000003' } }),
    201,
    'crear jugador para carrera',
  );
  const cid = carrera.player.id;
  const paralelo = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  let rs = await paralelo(8, () => api('POST', '/api/staff/sellos', { cookie: cajero, dia: RD, body: { playerId: cid, kind: 'horas', count: 1 } }));
  assert.equal(rs.filter((r) => r.status === 200).length, 2, `8 sellos a la vez: solo 2 entran (llegaron ${rs.map((r) => r.status)})`);
  assert.ok(rs.every((r) => r.status === 200 || r.status === 409));
  rs = await paralelo(6, (i) =>
    api('POST', '/api/staff/sellos', { cookie: i % 2 ? admin : cajero, dia: RD2, body: { playerId: cid, kind: 'horas', count: i % 3 === 0 ? 2 : 1 } }),
  );
  const detC = esperar(await api('GET', `/api/staff/jugadores/${cid}`, { cookie: cajero, dia: RD2 }), 200, 'detalle tras la carrera');
  assert.ok(detC.today.stampsToday <= 2, 'máximo 2 sellos por visita aun en paralelo');
  assert.equal(detC.card.horas, 3, 'máximo 3 de horas aun en paralelo');
  assert.equal(detC.card.total, 3);
  const cC = esperar(await api('POST', '/api/pase/consulta', { dia: RD2, body: { q: '3000000003' } }), 200, 'consulta tras la carrera');
  assert.ok(!/-\d/.test(cC.card.missing), 'el texto de lo que falta nunca queda negativo');
  assert.equal(detC.cards.length, 1, 'no se entregan tarjetas de más');

  // Historias de la misma cuenta a la vez, en estaciones distintas: solo 1
  rs = await paralelo(5, (i) =>
    api('POST', '/api/staff/historias', {
      cookie: cajero,
      dia: RD,
      hora: `1${i}:00`,
      body: { ig: '@carrera.smoke', station: `PC GAMER ${i + 1}`, paidHourConfirmed: true },
    }),
  );
  assert.equal(rs.filter((r) => r.status === 201).length, 1, `5 historias a la vez de la misma cuenta: solo 1 (llegaron ${rs.map((r) => r.status)})`);

  // La misma estación escrita distinto cuenta como la misma (regla de 4 horas)
  esperar(
    await api('POST', '/api/staff/historias', { cookie: cajero, dia: RD, hora: '18:59', body: { ig: '@est.uno', station: 'PS5 1', paidHourConfirmed: true } }),
    201,
    'historia en PS5 1',
  );
  const otraForma = await api('POST', '/api/staff/historias', {
    cookie: cajero, dia: RD, hora: '19:01', body: { ig: '@est.dos', station: 'ps5-1', paidHourConfirmed: true },
  });
  esperar(otraForma, 409, 'ps5-1 es la misma estación que PS5 1');
  assert.equal(otraForma.data.requiresForce, true);

  // Canje y historia del mismo jugador el mismo día, a la vez: solo uno de los dos
  for (let k = 0; k < 3; k++) {
    const pj = esperar(
      await api('POST', '/api/staff/jugadores', { cookie: cajero, dia: RD, body: { name: `Carrera Canje ${k}`, ig: `@canje${k}.smoke` } }),
      201,
      'jugador para canje vs historia',
    );
    esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: RD, body: { playerId: pj.player.id, kind: 'comida', count: 2 } }), 200, 'sellos canje');
    esperar(await api('POST', '/api/staff/sellos', { cookie: cajero, dia: RD2, body: { playerId: pj.player.id, kind: 'comida', count: 1 } }), 200, 'sello canje');
    const RD3 = sumarDias(RD2, 1);
    const [rc, rh] = await Promise.all([
      api('POST', '/api/staff/canjes', { cookie: cajero, dia: RD3, body: { playerId: pj.player.id, tier: 3 } }),
      api('POST', '/api/staff/historias', {
        cookie: admin, dia: RD3, hora: '16:00', body: { playerId: pj.player.id, station: `XBOX 360 ${k}`, paidHourConfirmed: true, force: true },
      }),
    ]);
    const ok = [rc.status === 200, rh.status === 201].filter(Boolean).length;
    assert.equal(ok, 1, `canje y historia el mismo día: exactamente uno (canje ${rc.status}, historia ${rh.status})`);
  }
  paso('concurrencia: 2 sellos por visita, 3 de horas, 1 historia por semana y canje/historia no acumulables, aun en paralelo');

  // ── Límites de uso ──
  rs = await paralelo(35, () => api('POST', '/api/pase/consulta', { ip: '10.9.9.9', body: { q: ana.player.code } }));
  // En AWS este límite es por instancia de Lambda (aws/README.md): con varias a la vez no aplica exacto.
  if (!process.env.LIMITE_POR_INSTANCIA) {
    assert.ok(rs.some((r) => r.status === 429), 'la consulta pública tiene límite por red');
    assert.ok(rs.filter((r) => r.status === 200).length <= 30);
  }
  rs = await paralelo(20, (i) => api('POST', '/api/staff/login', { ip: '10.3.3.3', body: { pin: `2${String(i).padStart(2, '0')}000` } }));
  assert.ok(rs.filter((r) => r.status === 401).length <= 5, `en paralelo, máximo 5 PIN probados por red (llegaron ${rs.filter((r) => r.status === 401).length})`);
  for (const suf of [1, 2]) {
    for (let i = 0; i < (suf === 1 ? 3 : 2); i++) {
      esperar(await api('POST', '/api/staff/login', { ip: `2001:db8:7:7::${suf}`, body: { pin: '000000' } }), 401, 'PIN malo IPv6');
    }
  }
  esperar(await api('POST', '/api/staff/login', { ip: '2001:db8:7:7::3', body: { pin: '000000' } }), 429, 'el bloqueo cubre todo el /64');
  paso('límites: consulta pública por red, 5 PIN por red aun en paralelo, IPv6 agrupada por /64');

  // ── Editar jugador ──
  const ed = esperar(
    await api('PATCH', `/api/staff/jugadores/${pid}`, { cookie: cajero, body: { name: 'Pedro Editado', ig: '@pedro.smoke' } }),
    200,
    'editar jugador',
  );
  assert.equal(ed.player.name, 'Pedro Editado');
  assert.equal(ed.player.ig, 'pedro.smoke');
  esperar(await api('PATCH', `/api/staff/jugadores/${pid}`, { cookie: cajero, body: { ig: '@ana.prueba_smoke' } }), 409, 'ig de otro jugador');
  esperar(await api('PATCH', `/api/staff/jugadores/${menorId}`, { cookie: cajero, body: { ig: '@menor.x' } }), 400, 'ig a menor');
  esperar(await api('GET', '/api/staff/jugadores/99999', { cookie: cajero }), 404, 'jugador inexistente');
  paso('editar jugador (duplicados 409, menores sin ig)');

  // ── Equipo: desactivar cajero corta su sesión; último admin protegido ──
  esperar(await api('PATCH', `/api/staff/equipo/${setup.data.staff.id}`, { cookie: admin, body: { active: false } }), 409, 'admin se desactiva a sí mismo');
  esperar(await api('PATCH', `/api/staff/equipo/${cajeroNuevo.staff.id}`, { cookie: admin, body: { active: false } }), 200, 'desactivar cajero');
  esperar(await api('GET', '/api/staff/me', { cookie: cajero }), 401, 'sesión de cajero desactivado');
  esperar(await api('PATCH', `/api/staff/equipo/${cajeroNuevo.staff.id}`, { cookie: admin, body: { active: true, pin: '864213' } }), 200, 'reactivar y resetear PIN');
  assert.ok((await api('POST', '/api/staff/login', { body: { pin: '864213' } })).cookie, 'login con PIN nuevo');
  paso('equipo: desactivar corta la sesión, reset de PIN, no hay auto-desactivación');

  // ── Logout ──
  esperar(await api('POST', '/api/staff/logout', { cookie: admin }), 200, 'logout');
  esperar(await api('GET', '/api/staff/me', { cookie: admin }), 401, 'me tras logout');
  paso('logout invalida la sesión');

  // ── Bloqueo tras 5 PIN malos ──
  for (let i = 1; i <= 5; i++) {
    esperar(await api('POST', '/api/staff/login', { body: { pin: '0000' } }), 401, `PIN malo ${i}`);
  }
  const bloqueado = await api('POST', '/api/staff/login', { body: { pin: '135790' } });
  esperar(bloqueado, 429, 'login tras 5 fallos (aun con PIN correcto)');
  paso('429 tras 5 PIN incorrectos');

  console.log(`\nTodo bien: ${pasos} bloques verificados.`);
}

main().catch((err) => {
  console.error('\n✗ Falló el smoke test:\n', err?.message || err);
  process.exit(1);
});
