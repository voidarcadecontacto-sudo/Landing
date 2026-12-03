// Consultas a la base (SQLite). Siempre con parámetros (.bind), nunca SQL concatenado con datos.

import {
  aliasPublico,
  claveEstacion,
  claveIniciales,
  estadoHistoria,
  estadoTarjeta,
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

// ── Staff ──────────────────────────────────────────────────────────────────

export async function contarStaff(db) {
  return (await db.prepare('SELECT COUNT(*) AS n FROM staff').first()).n;
}

/**
 * Empleados activos con esas iniciales. Debería ser uno; si la base vieja las tiene
 * repetidas son varios y el PIN decide quién entra.
 */
export async function staffConIniciales(db, iniciales) {
  const { results } = await db.prepare('SELECT * FROM staff WHERE active = 1 ORDER BY id').all();
  const clave = claveIniciales(iniciales);
  return results.filter((s) => claveIniciales(s.initials) === clave);
}

export async function staffPorId(db, id) {
  return db.prepare('SELECT * FROM staff WHERE id = ?').bind(id).first();
}

export async function listarStaff(db) {
  const { results } = await db
    .prepare('SELECT id, name, initials, role, active, created_at FROM staff ORDER BY active DESC, name')
    .all();
  return results.map(vistaStaff);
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

export async function crearStaff(db, { name, initials, role, hash, salt, ahoraIso }) {
  return db
    .prepare(
      `INSERT INTO staff (name, initials, role, pin_hash, pin_salt, active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?) RETURNING id, name, initials, role, active, created_at`,
    )
    .bind(name, initials, role, hash, salt, ahoraIso)
    .first();
}

export async function contarAdminsActivos(db) {
  return (await db.prepare("SELECT COUNT(*) AS n FROM staff WHERE active = 1 AND role = 'admin'").first()).n;
}

/**
 * Aplica cambios { active?, role?, initials?, hash?, salt? } a `actual` (la fila de hoy). Si se
 * desactiva o cambia el PIN, cierra sus sesiones y olvida sus aparatos conocidos, salvo el que hace
 * el cambio (`equipo`).
 */
export async function actualizarStaff(db, actual, cambios, equipo = null) {
  const { id } = actual;
  const stmts = [];
  if (cambios.active !== undefined) {
    stmts.push(db.prepare('UPDATE staff SET active = ? WHERE id = ?').bind(cambios.active ? 1 : 0, id));
  }
  if (cambios.role !== undefined) {
    stmts.push(db.prepare('UPDATE staff SET role = ? WHERE id = ?').bind(cambios.role, id));
  }
  if (cambios.initials !== undefined) {
    stmts.push(db.prepare('UPDATE staff SET initials = ? WHERE id = ?').bind(cambios.initials, id));
  }
  if (cambios.hash !== undefined) {
    stmts.push(db.prepare('UPDATE staff SET pin_hash = ?, pin_salt = ? WHERE id = ?').bind(cambios.hash, cambios.salt, id));
  }
  if (cambios.active === false || cambios.hash !== undefined) {
    stmts.push(db.prepare('DELETE FROM sessions WHERE staff_id = ?').bind(id));
    const salvo = cambios.active === false ? '' : equipo || '';
    stmts.push(db.prepare('DELETE FROM staff_devices WHERE staff_id = ? AND token_hash <> ?').bind(id, salvo));
  }
  if (cambios.hash !== undefined) {
    // Los fallos de esta cuenta eran contra el PIN viejo. También se borran los de aparatos nuevos:
    // la caja deja de ser conocida si el PIN se cambia desde otro aparato, y quedaría frenada por
    // fallos ajenos. Los de otras cuentas no se tocan: siguen sumando para el tope por red y el general.
    stmts.push(
      db
        .prepare('DELETE FROM login_attempts WHERE account IN (?, ?)')
        .bind(claveIniciales(actual.initials), claveIniciales(cambios.initials ?? actual.initials)),
    );
  }
  if (stmts.length) await db.batch(stmts);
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

/** Un jugador con los datos borrados ya no existe para la API: solo quedan sus conteos. */
export async function jugadorPorId(db, id) {
  return db.prepare('SELECT * FROM players WHERE id = ? AND deleted_at IS NULL').bind(id).first();
}

export async function jugadorPorCampo(db, campo, valor) {
  const columnas = { phone: 'phone', ig: 'ig', code: 'code' };
  const col = columnas[campo];
  if (!col || !valor) return null;
  return db.prepare(`SELECT * FROM players WHERE ${col} = ? AND deleted_at IS NULL`).bind(valor).first();
}

/** Búsqueda del staff por nombre, teléfono, ig o código (máx. 20). */
export async function buscarJugadores(db, { texto, digitos, ig, codigo }) {
  if (!texto) {
    const { results } = await db.prepare('SELECT * FROM players WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 20').all();
    return results;
  }
  const escapar = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { results } = await db
    .prepare(
      `SELECT * FROM players
        WHERE deleted_at IS NULL
          AND (name LIKE ?1 ESCAPE '\\'
               OR (?2 <> '' AND phone LIKE ?2 ESCAPE '\\')
               OR (?3 <> '' AND ig LIKE ?3 ESCAPE '\\')
               OR code = ?4)
        ORDER BY (code = ?4) DESC, name
        LIMIT 20`,
    )
    .bind(
      `%${escapar(texto)}%`,
      digitos && digitos.length >= 3 ? `%${escapar(digitos)}%` : '',
      ig ? `%${escapar(ig)}%` : '',
      codigo || '',
    )
    .all();
  return results;
}

/**
 * Crea jugador + tarjeta 1 en una transacción y le asigna el código V-0000. Siempre se llama
 * con la autorización de datos ya dada: guarda cuándo y quién la registró.
 */
export async function crearJugador(db, { name, phone, ig, isMinor, staffId, ahoraIso, hoy, inicioTemporada, finTemporada }) {
  const vence = vencimientoTarjeta(inicioVigencia(hoy, inicioTemporada), finTemporada);
  const stmts = [
    db
      .prepare(
        `INSERT INTO players (name, phone, ig, is_minor, created_at, created_by, consent_at, consent_by)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5, ?6) RETURNING id`,
      )
      .bind(name, phone, ig, isMinor ? 1 : 0, ahoraIso, staffId),
    db
      .prepare(
        `INSERT INTO cards (player_id, seq, issued_at, expires_at, issued_by)
         VALUES (last_insert_rowid(), 1, ?, ?, ?)`,
      )
      .bind(ahoraIso, vence, staffId),
    db.prepare("UPDATE players SET code = 'V-' || printf('%04d', id) WHERE code IS NULL"),
  ];
  if (ig) {
    // Historias registradas antes de que la cuenta fuera jugador: se vinculan.
    stmts.push(db.prepare('UPDATE stories SET player_id = (SELECT id FROM players WHERE ig = ?1) WHERE ig = ?1 AND player_id IS NULL').bind(ig));
  }
  const res = await db.batch(stmts);
  return res[0].results[0].id;
}

export async function actualizarJugador(db, id, { name, phone, ig }) {
  const sets = [];
  const vals = [];
  if (name !== undefined) { sets.push('name = ?'); vals.push(name); }
  if (phone !== undefined) { sets.push('phone = ?'); vals.push(phone); }
  if (ig !== undefined) { sets.push('ig = ?'); vals.push(ig); }
  if (!sets.length) return;
  const stmts = [db.prepare(`UPDATE players SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id)];
  if (ig) {
    stmts.push(db.prepare('UPDATE stories SET player_id = ? WHERE ig = ? AND player_id IS NULL').bind(id, ig));
  }
  await db.batch(stmts);
}

/** Registra la autorización de un jugador creado antes de pedirla. No pisa una que ya exista. */
export async function registrarAutorizacion(db, id, { staffId, ahoraIso }) {
  await db
    .prepare('UPDATE players SET consent_at = ?, consent_by = ? WHERE id = ? AND consent_at IS NULL')
    .bind(ahoraIso, staffId, id)
    .run();
}

// La estación puede traer un nombre (opción "Otra") y ninguna métrica la usa.
// 'Borrada' no choca con una estación real: esas se guardan en mayúsculas.
const HISTORIA_BORRADA = "player_id = NULL, ig = NULL, station = 'Borrada', station_key = NULL";

/**
 * Borra los datos personales de un jugador (o de todos, con id null) y conserva los conteos:
 * las tarjetas, sellos y canjes quedan sin nombre, teléfono ni Instagram. También limpia lo que es
 * texto libre (la estación de las historias y los motivos de anulación) y, si se borra todo, la
 * IP de los ingresos fallidos. No se puede deshacer.
 */
export async function borrarDatos(db, id, { staffId, ahoraIso }) {
  const uno = id !== null;
  const stmts = [
    // Antes que el jugador, para alcanzar también las historias sueltas con su Instagram.
    // Sin jugador ni cuenta, la regla "1 por semana" deja de aplicarles y el índice único no estorba.
    uno
      ? db.prepare(`UPDATE stories SET ${HISTORIA_BORRADA} WHERE player_id = ?1 OR ig = (SELECT ig FROM players WHERE id = ?1)`).bind(id)
      : db.prepare(`UPDATE stories SET ${HISTORIA_BORRADA} WHERE station <> 'Borrada'`),
    db
      .prepare(`UPDATE stamps SET void_reason = 'Texto borrado' WHERE void_reason IS NOT NULL${uno ? ' AND player_id = ?' : ''}`)
      .bind(...(uno ? [id] : [])),
    db
      .prepare(
        `UPDATE players SET name = 'Datos borrados', phone = NULL, ig = NULL, consent_at = NULL, consent_by = NULL,
                deleted_at = ?, deleted_by = ? WHERE deleted_at IS NULL${uno ? ' AND id = ?' : ''}`,
      )
      .bind(ahoraIso, staffId, ...(uno ? [id] : [])),
  ];
  if (!uno) stmts.push(db.prepare("UPDATE login_attempts SET ip = ''"));
  const res = await db.batch(stmts);
  await compactar(db);
  return { jugadores: res[2].meta.changes, historias: res[0].meta.changes };
}

/** Quita la cuenta de Instagram y la estación de una historia de alguien que no tiene pase. */
export async function borrarCuentaHistoria(db, id) {
  await db.prepare(`UPDATE stories SET ${HISTORIA_BORRADA} WHERE id = ? AND player_id IS NULL`).bind(id).run();
  await compactar(db);
}

/** SQLite deja el texto viejo en los espacios libres del archivo: VACUUM lo reescribe sin él. */
async function compactar(db) {
  await db.prepare('VACUUM').run();
}

/** Cuántos registros siguen con datos personales (para el aviso al terminar la temporada). */
export async function contarDatos(db, hoy) {
  return db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM players WHERE deleted_at IS NULL) AS jugadores,
              (SELECT COUNT(*) FROM stories WHERE ig IS NOT NULL OR player_id IS NOT NULL) AS historias,
              (SELECT COUNT(*) FROM stories WHERE (ig IS NOT NULL OR player_id IS NOT NULL)
                  AND used_at IS NULL AND expires_on >= ?) AS pendientes`,
    )
    .bind(hoy)
    .first();
}

// ── Tarjetas, sellos y canjes ──────────────────────────────────────────────

/** Tarjeta activa (no completada y no vencida) o null. */
export async function tarjetaActiva(db, playerId, hoy) {
  return db
    .prepare(
      `SELECT * FROM cards WHERE player_id = ? AND completed_at IS NULL AND expires_at >= ?
        ORDER BY seq DESC LIMIT 1`,
    )
    .bind(playerId, hoy)
    .first();
}

/**
 * Entrega una tarjeta nueva SOLO si el jugador no tiene una activa. La condición va
 * dentro del INSERT: dos cajas a la vez no pueden entregarle dos tarjetas activas.
 */
export function stmtNuevaTarjeta(db, { playerId, ahoraIso, hoy, staffId, fin }) {
  return db
    .prepare(
      `INSERT INTO cards (player_id, seq, issued_at, expires_at, issued_by)
       SELECT ?1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM cards WHERE player_id = ?1), ?2, ?3, ?4
        WHERE NOT EXISTS (SELECT 1 FROM cards WHERE player_id = ?1 AND completed_at IS NULL AND expires_at >= ?5)`,
    )
    .bind(playerId, ahoraIso, vencimientoTarjeta(hoy, fin), staffId, hoy);
}

/** Devuelve la tarjeta activa; si no hay, entrega una nueva. */
export async function asegurarTarjeta(db, { playerId, ahoraIso, hoy, staffId, fin }) {
  const actual = await tarjetaActiva(db, playerId, hoy);
  if (actual) return actual;
  await stmtNuevaTarjeta(db, { playerId, ahoraIso, hoy, staffId, fin }).run();
  return tarjetaActiva(db, playerId, hoy);
}

export async function sellosDeTarjeta(db, cardId) {
  return (await db.prepare('SELECT * FROM stamps WHERE card_id = ? ORDER BY id').bind(cardId).all()).results;
}

export async function canjesDeTarjeta(db, cardId) {
  return (await db.prepare('SELECT * FROM redemptions WHERE card_id = ?').bind(cardId).all()).results;
}

export async function sellosHoy(db, playerId, hoy) {
  return (
    await db
      .prepare('SELECT COUNT(*) AS n FROM stamps WHERE player_id = ? AND visit_date = ? AND voided_at IS NULL')
      .bind(playerId, hoy)
      .first()
  ).n;
}

/**
 * Inserta `count` sellos (1 o 2) SOLO si siguen valiendo las reglas 2, 3 y 6:
 * la tarjeta sigue activa, el jugador no pasa de 2 sellos hoy, la tarjeta no pasa
 * de 5 ni de 3 de horas. Las condiciones van dentro del mismo INSERT, que SQLite ejecuta
 * de forma atómica: dos cajas a la vez no pueden pasarse del límite.
 * Devuelve cuántos sellos insertó (0 o `count`).
 */
export async function insertarSellos(db, { cardId, playerId, kind, count, hoy, staffId, ahoraIso }) {
  const r = await db
    .prepare(
      `INSERT INTO stamps (card_id, player_id, kind, visit_date, staff_id, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6 FROM (SELECT 1 AS n UNION ALL SELECT 2) AS k
        WHERE k.n <= ?7
          AND EXISTS (SELECT 1 FROM cards WHERE id = ?1 AND player_id = ?2 AND completed_at IS NULL AND expires_at >= ?4)
          AND (SELECT COUNT(*) FROM stamps WHERE player_id = ?2 AND visit_date = ?4 AND voided_at IS NULL) + ?7 <= ?8
          AND (SELECT COUNT(*) FROM stamps WHERE card_id = ?1 AND voided_at IS NULL) + ?7 <= ?9
          AND (?3 <> 'horas'
               OR (SELECT COUNT(*) FROM stamps WHERE card_id = ?1 AND kind = 'horas' AND voided_at IS NULL) + ?7 <= ?10)`,
    )
    .bind(cardId, playerId, kind, hoy, staffId, ahoraIso, count, MAX_SELLOS_POR_VISITA, SELLOS_POR_TARJETA, MAX_SELLOS_HORAS)
    .run();
  return r.meta.changes;
}

export async function selloPorId(db, id) {
  return db.prepare('SELECT * FROM stamps WHERE id = ?').bind(id).first();
}

export async function anularSello(db, { id, reason, staffId, ahoraIso }) {
  await db
    .prepare('UPDATE stamps SET voided_at = ?, void_reason = ?, voided_by = ? WHERE id = ? AND voided_at IS NULL')
    .bind(ahoraIso, reason, staffId, id)
    .run();
}

export async function hayCanjeHoy(db, playerId, hoy) {
  const f = await db
    .prepare('SELECT 1 AS si FROM redemptions WHERE player_id = ? AND visit_date = ? LIMIT 1')
    .bind(playerId, hoy)
    .first();
  return Boolean(f);
}

/**
 * Canje; si es el de 5 cierra la tarjeta y entrega una nueva (todo en una transacción).
 * El INSERT solo ocurre si siguen valiendo las reglas 4, 5, 6 y "no acumulable con la
 * historia el mismo día"; el cierre y la tarjeta nueva dependen de que el canje exista.
 * Devuelve true si el canje quedó registrado.
 */
export async function registrarCanje(db, { card, tier, hoy, staffId, ahoraIso, fin }) {
  const stmts = [
    db
      .prepare(
        `INSERT INTO redemptions (card_id, player_id, tier, visit_date, staff_id, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
          WHERE EXISTS (SELECT 1 FROM cards WHERE id = ?1 AND completed_at IS NULL AND expires_at >= ?4)
            AND NOT EXISTS (SELECT 1 FROM redemptions WHERE card_id = ?1 AND tier = ?3)
            AND NOT EXISTS (SELECT 1 FROM stories WHERE player_id = ?2 AND visit_date = ?4)
            AND (SELECT COUNT(*) FROM stamps WHERE card_id = ?1 AND voided_at IS NULL) >= ?3
            AND (?3 <> 5
                 OR (SELECT COUNT(*) FROM stamps WHERE card_id = ?1 AND kind = 'comida' AND voided_at IS NULL) >= ?7)`,
      )
      .bind(card.id, card.player_id, tier, hoy, staffId, ahoraIso, MIN_SELLOS_COMIDA),
  ];
  if (tier === 5) {
    stmts.push(
      db
        .prepare(
          `UPDATE cards SET completed_at = ?2
            WHERE id = ?1 AND completed_at IS NULL
              AND EXISTS (SELECT 1 FROM redemptions WHERE card_id = ?1 AND tier = 5)`,
        )
        .bind(card.id, ahoraIso),
    );
    stmts.push(stmtNuevaTarjeta(db, { playerId: card.player_id, ahoraIso, hoy, staffId, fin }));
  }
  const res = await db.batch(stmts);
  return res[0].meta.changes === 1;
}

// ── Historias ──────────────────────────────────────────────────────────────

export async function hayHistoriaHoy(db, playerId, hoy) {
  const f = await db
    .prepare('SELECT 1 AS si FROM stories WHERE player_id = ? AND visit_date = ? LIMIT 1')
    .bind(playerId, hoy)
    .first();
  return Boolean(f);
}

/** ¿Ya hubo historia esta semana para esa cuenta de IG o ese jugador? */
export async function hayHistoriaSemana(db, { ig, playerId, weekStart }) {
  const f = await db
    .prepare(
      `SELECT 1 AS si FROM stories
        WHERE week_start = ?1 AND ((?2 IS NOT NULL AND ig = ?2) OR (?3 IS NOT NULL AND player_id = ?3))
        LIMIT 1`,
    )
    .bind(weekStart, ig ?? null, playerId ?? null)
    .first();
  return Boolean(f);
}

/** ¿La estación tuvo premio de historia desde `desdeIso`? Compara por clave canónica. */
export async function hayHistoriaEstacion(db, station, desdeIso) {
  const f = await db
    .prepare('SELECT 1 AS si FROM stories WHERE station_key = ? AND created_at > ? LIMIT 1')
    .bind(claveEstacion(station), desdeIso)
    .first();
  return Boolean(f);
}

/**
 * Registra la historia SOLO si siguen valiendo las reglas 3, 4 y 6: la cuenta no tiene
 * historia esta semana, el jugador no canjeó premio del Pase hoy y, salvo `force`, la
 * estación no tuvo premio desde `desdeIso`. Todo en el mismo INSERT (atómico).
 * Devuelve el id, o null si alguna regla dejó de cumplirse.
 */
export async function crearHistoria(db, h) {
  const fila = await db
    .prepare(
      `INSERT INTO stories (player_id, ig, week_start, visit_date, station, station_key, with_drink, first_visit,
                            expires_on, staff_id, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
        WHERE NOT EXISTS (
                SELECT 1 FROM stories
                 WHERE week_start = ?3 AND ((?2 IS NOT NULL AND ig = ?2) OR (?1 IS NOT NULL AND player_id = ?1)))
          AND (?1 IS NULL OR NOT EXISTS (SELECT 1 FROM redemptions WHERE player_id = ?1 AND visit_date = ?4))
          AND (?12 = 1 OR NOT EXISTS (SELECT 1 FROM stories WHERE station_key = ?6 AND created_at > ?13))
       RETURNING id`,
    )
    .bind(
      h.playerId, h.ig, h.weekStart, h.visitDate, h.station, claveEstacion(h.station),
      h.withDrink ? 1 : 0, h.firstVisit ? 1 : 0, h.expiresOn, h.staffId, h.ahoraIso,
      h.force ? 1 : 0, h.desdeEstacionIso,
    )
    .first();
  return fila ? fila.id : null;
}

const SELECT_HISTORIA = `
  SELECT h.*, p.name AS player_name, p.code AS player_code,
         s.initials AS staff_initials, u.initials AS used_by_initials
    FROM stories h
    LEFT JOIN players p ON p.id = h.player_id
    LEFT JOIN staff s ON s.id = h.staff_id
    LEFT JOIN staff u ON u.id = h.used_by`;

export async function historiaPorId(db, id) {
  return db.prepare(`${SELECT_HISTORIA} WHERE h.id = ?`).bind(id).first();
}

export async function historiasEntre(db, desde, hasta) {
  return (
    await db
      .prepare(`${SELECT_HISTORIA} WHERE h.visit_date BETWEEN ? AND ? ORDER BY h.created_at DESC, h.id DESC`)
      .bind(desde, hasta)
      .all()
  ).results;
}

export async function marcarHistoriaUsada(db, { id, staffId, ahoraIso }) {
  await db
    .prepare('UPDATE stories SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL')
    .bind(ahoraIso, staffId, id)
    .run();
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

/** Ranking completo de la temporada: sellos no anulados por jugador. */
export async function ranking(db, { inicio, fin }) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.code, p.name, p.ig, p.is_minor,
              COUNT(s.id) AS stamps, MAX(s.created_at) AS reached_at,
              (SELECT COUNT(*) FROM cards c WHERE c.player_id = p.id AND c.completed_at IS NOT NULL) AS cards_completed
         FROM stamps s JOIN players p ON p.id = s.player_id
        WHERE s.voided_at IS NULL AND s.visit_date BETWEEN ? AND ? AND p.deleted_at IS NULL
        GROUP BY p.id`,
    )
    .bind(inicio, fin)
    .all();
  return ordenarRanking(
    results.map((r) => ({
      playerId: r.id,
      code: r.code,
      name: r.name,
      alias: aliasPublico(r),
      stamps: r.stamps,
      cardsCompleted: r.cards_completed,
      reachedAt: r.reached_at,
    })),
  );
}

// ── Detalle del jugador ────────────────────────────────────────────────────

/** Todo lo que el staff (y, filtrado, la consulta pública) necesita de un jugador. */
export async function detalleJugador(db, playerId, { hoy, inicio, fin }) {
  const jugador = await jugadorPorId(db, playerId);
  if (!jugador) return null;
  const autorizo = jugador.consent_by && (await staffPorId(db, jugador.consent_by));
  const [cardsRes, stampsRes, redRes, storiesRes, rank] = await Promise.all([
    db.prepare('SELECT * FROM cards WHERE player_id = ? ORDER BY seq').bind(playerId).all(),
    db
      .prepare(
        `SELECT s.*, c.seq AS card_seq, st.initials AS staff_initials, v.initials AS voided_by_initials
           FROM stamps s JOIN cards c ON c.id = s.card_id
           LEFT JOIN staff st ON st.id = s.staff_id LEFT JOIN staff v ON v.id = s.voided_by
          WHERE s.player_id = ? ORDER BY s.id`,
      )
      .bind(playerId)
      .all(),
    db
      .prepare(
        `SELECT r.*, c.seq AS card_seq, st.initials AS staff_initials
           FROM redemptions r JOIN cards c ON c.id = r.card_id LEFT JOIN staff st ON st.id = r.staff_id
          WHERE r.player_id = ? ORDER BY r.id`,
      )
      .bind(playerId)
      .all(),
    db.prepare(`${SELECT_HISTORIA} WHERE h.player_id = ? ORDER BY h.id DESC`).bind(playerId).all(),
    ranking(db, { inicio, fin }),
  ]);
  const cards = cardsRes.results;
  const stamps = stampsRes.results;
  const redemptions = redRes.results;
  const stories = storiesRes.results;

  const vistaDe = (card) =>
    vistaTarjeta(
      card,
      stamps.filter((s) => s.card_id === card.id),
      redemptions.filter((r) => r.card_id === card.id),
      hoy,
      fin,
    );
  const activa = cards.filter((c) => estadoTarjeta(c, hoy, fin) === 'activa').pop() || null;
  const ultima = cards[cards.length - 1] || null;
  const enRanking = rank.find((r) => r.playerId === playerId);
  const sellosDeHoy = stamps.filter((s) => s.visit_date === hoy && !s.voided_at).length;

  return {
    jugador,
    player: { ...vistaJugador(jugador), consentBy: autorizo ? autorizo.initials : null },
    card: activa ? vistaDe(activa) : null,
    // Tarjeta a mostrar al cliente: la activa o, si no hay, la última (vencida/completada).
    currentCard: activa ? vistaDe(activa) : ultima ? vistaDe(ultima) : null,
    cards: cards.map((c) => {
      const v = vistaDe(c);
      return {
        id: c.id, seq: c.seq, issuedAt: c.issued_at, expiresAt: v.expiresAt, completedAt: c.completed_at,
        status: v.status, total: v.total, horas: v.horas, comida: v.comida, prize3: v.prize3, prize5: v.prize5,
      };
    }),
    stamps: stamps.map((s) => ({
      id: s.id, cardId: s.card_id, cardSeq: s.card_seq, kind: s.kind, visitDate: s.visit_date,
      createdAt: s.created_at, staff: s.staff_initials, staffId: s.staff_id,
      voidedAt: s.voided_at, voidReason: s.void_reason, voidedBy: s.voided_by_initials ?? null,
    })),
    redemptions: redemptions.map((r) => ({
      id: r.id, cardId: r.card_id, cardSeq: r.card_seq, tier: r.tier, visitDate: r.visit_date,
      createdAt: r.created_at, staff: r.staff_initials,
    })),
    stories: stories.map((h) => vistaHistoria(h, hoy)),
    season: {
      stamps: enRanking ? enRanking.stamps : 0,
      cardsCompleted: cards.filter((c) => c.completed_at).length,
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

/** Métricas de la semana que empieza en `lunes` (lunes a domingo, Bogotá). */
export async function metricasSemana(db, lunes) {
  const domingo = sumarDias(lunes, 6);
  const desdeUtc = inicioDiaBogotaUtc(lunes);
  const hastaUtc = inicioDiaBogotaUtc(sumarDias(lunes, 7));
  const f = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM stories WHERE visit_date BETWEEN ?1 AND ?2) AS historias,
        (SELECT COUNT(*) FROM stories WHERE visit_date BETWEEN ?1 AND ?2 AND first_visit = 1) AS clientes_nuevos,
        (SELECT COUNT(*) FROM stories WHERE visit_date BETWEEN ?1 AND ?2 AND used_at IS NOT NULL) AS horas_usadas,
        (SELECT COUNT(*) FROM stories WHERE visit_date BETWEEN ?1 AND ?2 AND with_drink = 1) AS bebidas,
        (SELECT COUNT(DISTINCT player_id) FROM stamps
          WHERE voided_at IS NULL AND visit_date BETWEEN ?1 AND ?2) AS jugadores,
        (SELECT COUNT(*) FROM (SELECT DISTINCT player_id, visit_date FROM stamps
          WHERE voided_at IS NULL AND visit_date BETWEEN ?1 AND ?2)) AS visitas,
        (SELECT COUNT(*) FROM stamps WHERE voided_at IS NULL AND kind = 'horas' AND visit_date BETWEEN ?1 AND ?2) AS sellos_horas,
        (SELECT COUNT(*) FROM stamps WHERE voided_at IS NULL AND kind = 'comida' AND visit_date BETWEEN ?1 AND ?2) AS sellos_comida,
        (SELECT COUNT(*) FROM redemptions WHERE tier = 3 AND visit_date BETWEEN ?1 AND ?2) AS premios3,
        (SELECT COUNT(*) FROM redemptions WHERE tier = 5 AND visit_date BETWEEN ?1 AND ?2) AS premios5,
        (SELECT COUNT(*) FROM cards WHERE issued_at >= ?3 AND issued_at < ?4) AS tarjetas_entregadas,
        (SELECT COUNT(*) FROM cards WHERE completed_at >= ?3 AND completed_at < ?4) AS tarjetas_completadas`,
    )
    .bind(lunes, domingo, desdeUtc, hastaUtc)
    .first();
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
