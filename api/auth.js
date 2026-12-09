// Autenticación del staff: iniciales + PIN con PBKDF2, sesiones por cookie y límite de intentos.
// Los tiempos de sesión y de bloqueo usan el reloj real (nunca DEV_NOW).
//
// Límite de intentos ("device cookies" de OWASP): quien entra bien deja marcado ese aparato.
// Los aparatos conocidos tienen sus propios contadores, así que los fallos de un desconocido
// (aunque esté en el mismo wifi y sepa las iniciales) nunca dejan a la caja sin ingreso.
// Cada intento se RESERVA antes de calcular el PBKDF2, con una escritura condicionada (ver
// reservarIntento): las peticiones en paralelo no pueden saltarse el límite.

import { HttpError } from './http.js';
import { conReintentos } from './mesa.js';
import { claveIniciales } from './reglas.js';

const ITERACIONES = 100000; // no cambiar: los PIN guardados dependen de este número
const BYTES_SAL = 16;
export const COOKIE = 'void_staff';
export const DURACION_SESION_S = 12 * 60 * 60; // 12 horas
export const COOKIE_EQUIPO = 'void_equipo';
const DIAS_EQUIPO = 180; // sin usarse en este tiempo, el aparato deja de ser conocido
const MAX_EQUIPOS = 20; // por persona, los más recientes: un navegador que borra cookies no llena la base

const CUARTO = 15 * 60 * 1000; // 15 minutos
const DIA = 24 * 60 * 60 * 1000;
// Topes de intentos fallidos por clase de aparato: [se cuentan por, máximo, ventana].
const TOPES = {
  // Esa misma cuenta ya entró desde este aparato.
  propio: [[['device', 'account'], 5, CUARTO], [['device', 'account'], 30, DIA]],
  // Aparato de otra persona del equipo (la tableta de caja, para alguien nuevo).
  equipo: [[['account'], 5, CUARTO], [['account'], 20, DIA]],
  // Aparato desconocido: por red, por cuenta y un freno global (quien rota direcciones).
  nuevo: [[['ip'], 5, CUARTO], [['account'], 10, CUARTO], [['account'], 50, DIA], [[], 30, CUARTO]],
};
const SAL_FALSA = '00'.repeat(BYTES_SAL);

const enc = new TextEncoder();

function aHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function deHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** Comparación en tiempo constante de dos cadenas hex/ASCII. */
export function igualesSeguro(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  let dif = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return dif === 0;
}

/** PBKDF2-SHA256 del PIN. Devuelve { hash, salt } en hex. */
export async function hashPin(pin, saltHex = null) {
  const sal = saltHex ? deHex(saltHex) : crypto.getRandomValues(new Uint8Array(BYTES_SAL));
  const clave = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: ITERACIONES },
    clave,
    256,
  );
  return { hash: aHex(bits), salt: aHex(sal) };
}

export async function verificarPin(pin, hash, salt) {
  const calculado = await hashPin(pin, salt);
  return igualesSeguro(calculado.hash, hash);
}

/**
 * Dueño del PIN entre las cuentas con esas iniciales (casi siempre una). Si no hay ninguna
 * calcula igual un PBKDF2: el tiempo de respuesta no revela qué iniciales existen.
 */
export async function staffConPin(cuentas, pin) {
  let dueno = null;
  for (const e of cuentas) {
    if (await verificarPin(pin, e.pin_hash, e.pin_salt)) dueno ??= e;
  }
  if (!cuentas.length) await hashPin(pin, SAL_FALSA);
  return dueno;
}

export async function sha256Hex(texto) {
  return aHex(await crypto.subtle.digest('SHA-256', enc.encode(texto)));
}

/** Token de sesión aleatorio (32 bytes, base64url). */
export function tokenAleatorio() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function cookieSesion(token) {
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${DURACION_SESION_S}`;
}

export function cookieBorrada() {
  return `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
}

/** Solo viaja a la API del equipo. Es aleatoria: no dice nada de la persona. */
export function cookieEquipo(token) {
  return `${COOKIE_EQUIPO}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/api/staff; Max-Age=${DIAS_EQUIPO * 24 * 60 * 60}`;
}

export function leerCookie(request, nombre = COOKIE) {
  const cabecera = request.headers.get('cookie') || '';
  for (const parte of cabecera.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) return parte.slice(i + 1).trim();
  }
  return null;
}

/**
 * Red de origen para los límites: IPv4 completa; IPv6 recortada a su /64 (quien
 * tiene una conexión IPv6 controla el /64 entero y podría rotar direcciones).
 */
export function redDeIp(ip) {
  const s = String(ip || '').trim().toLowerCase();
  if (!s) return 'local';
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) return v4[1];
  if (!s.includes(':')) return s;
  const [cabeza, cola = null] = s.split('::');
  const izq = cabeza ? cabeza.split(':') : [];
  const der = cola ? cola.split(':') : [];
  const relleno = cola === null ? [] : Array(Math.max(0, 8 - izq.length - der.length)).fill('0');
  const grupos = [...izq, ...relleno, ...der].slice(0, 4).map((g) => (g.replace(/^0+(?=.)/, '') || '0'));
  while (grupos.length < 4) grupos.push('0');
  return `${grupos.join(':')}::/64`;
}

/** La IP la pone CloudFront (función Ip de infra/web.yaml); en local no viene. */
export function ipDe(request) {
  return redDeIp(request.headers.get('x-ip-visitante'));
}

// ── Sesiones (solo se guarda el SHA-256 del token) ───────────────────
// SESION / <hash>: { staff_id, expires_at, ttl }. DynamoDB borra solo las vencidas (`ttl`, en
// segundos) aunque puede tardar; por eso al leer también se compara expires_at.

const segundos = (ms) => Math.floor(ms / 1000);

export async function crearSesion(db, staffId) {
  const token = tokenAleatorio();
  const vence = Date.now() + DURACION_SESION_S * 1000;
  const sesion = {
    pk: 'SESION', sk: await sha256Hex(token), staff_id: staffId,
    expires_at: new Date(vence).toISOString(), ttl: segundos(vence),
  };
  // Se puede repetir sin daño; conReintentos cubre un cruce con otra transacción (TransactionConflict).
  await conReintentos(() => db.mesa.escribir([{ poner: sesion }]));
  return token;
}

/** Empleado activo dueño de la cookie de sesión, o null. */
export async function staffDeSesion(db, request) {
  const token = leerCookie(request);
  if (!token) return null;
  const sesion = await db.mesa.leer('SESION', await sha256Hex(token));
  if (!sesion || sesion.expires_at <= new Date().toISOString()) return null;
  const s = await db.mesa.leer('STAFF', String(sesion.staff_id).padStart(6, '0'));
  if (!s?.active) return null;
  return { id: s.id, name: s.name, initials: s.initials, role: s.role };
}

export async function cerrarSesion(db, request) {
  const token = leerCookie(request);
  if (!token) return;
  const sk = await sha256Hex(token);
  await conReintentos(() => db.mesa.escribir([{ borrar: { pk: 'SESION', sk } }])); // borrar se puede repetir
}

// ── Aparatos conocidos ─────────────────────────────────────────────────────
// APARATO / <hash>#<empleado>: { token_hash, staff_id, last_at, ttl }.

/** Hash de la cookie del aparato, o null si no trae. */
export async function hashEquipo(request) {
  const token = leerCookie(request, COOKIE_EQUIPO);
  return token ? sha256Hex(token) : null;
}

/** { clase: 'propio' | 'equipo' | 'nuevo', equipo } de quien intenta entrar a `cuenta`. */
export async function claseDeAparato(db, request, cuenta) {
  const equipo = await hashEquipo(request);
  if (!equipo) return { clase: 'nuevo', equipo: null };
  const limite = new Date(Date.now() - DIAS_EQUIPO * DIA).toISOString();
  const [marcas, staff] = await Promise.all([db.mesa.consultar('APARATO', `${equipo}#`), db.mesa.consultar('STAFF')]);
  const activos = new Map(staff.filter((s) => s.active).map((s) => [s.id, s.initials]));
  const iniciales = marcas.filter((d) => d.last_at > limite && activos.has(d.staff_id)).map((d) => activos.get(d.staff_id));
  if (!iniciales.length) return { clase: 'nuevo', equipo: null };
  return { clase: iniciales.some((i) => claveIniciales(i) === cuenta) ? 'propio' : 'equipo', equipo };
}

/**
 * Marca el aparato como conocido para ese empleado y devuelve la cookie. Solo se reutiliza un
 * token que ya era conocido: el navegador nunca elige el suyo. Cada persona conserva sus
 * MAX_EQUIPOS aparatos más recientes; los que no se usan hace DIAS_EQUIPO se olvidan.
 */
export async function recordarEquipo(db, request, staffId, conocido) {
  const token = conocido ? leerCookie(request, COOKIE_EQUIPO) : tokenAleatorio();
  const ahora = Date.now();
  const hash = await sha256Hex(token);
  const marca = {
    pk: 'APARATO', sk: `${hash}#${String(staffId).padStart(6, '0')}`, token_hash: hash, staff_id: staffId,
    last_at: new Date(ahora).toISOString(), ttl: segundos(ahora + DIAS_EQUIPO * DIA),
  };
  const limite = new Date(ahora - DIAS_EQUIPO * DIA).toISOString();
  const otras = (await db.mesa.consultar('APARATO')).filter((d) => d.sk !== marca.sk);
  const viejas = otras.filter((d) => d.last_at < limite);
  const suyas = otras.filter((d) => d.staff_id === staffId && d.last_at >= limite).sort((a, b) => (a.last_at < b.last_at ? 1 : -1));
  const sobran = [...viejas, ...suyas.slice(MAX_EQUIPOS - 1)].slice(0, 99);
  await db.mesa.escribir([{ poner: marca }, ...sobran.map((d) => ({ borrar: { pk: d.pk, sk: d.sk } }))]);
  return cookieEquipo(token);
}

// ── Límite de intentos ─────────────────────────────────────────────────────
// INTENTO / <fecha>#<azar>: { kind, ip, device, account, at, ttl }. Todas las reservas pasan
// por el contador `intentos` (su `ver`): dos intentos a la vez no pueden saltarse un tope.

/**
 * Reserva un intento ANTES de verificar el PIN y devuelve su id. La reserva queda como fallo
 * salvo que el intento salga bien (liberarIntento). Lanza 429 sin gastar PBKDF2 si algún tope
 * de esa clase de aparato ya se llenó.
 */
export async function reservarIntento(db, { clase, equipo, cuenta, ip }) {
  const reservado = await conReintentos(async () => {
    const ahora = Date.now();
    const iso = (ms) => new Date(ms).toISOString();
    // El contador primero y los intentos después: si alguien reserva entre las dos lecturas, el
    // `ver` leído ya es viejo y esta reserva se repite.
    const cont = await db.mesa.leer('CONTADOR', 'intentos');
    const intentos = await db.mesa.consultar('INTENTO');
    const recientes = intentos.filter((x) => x.kind === clase && x.at > iso(ahora - DIA));
    const valorDe = { ip, device: equipo, account: cuenta };
    for (const [campos, max, ventana] of TOPES[clase]) {
      const desde = iso(ahora - ventana);
      const n = recientes.filter((x) => x.at > desde && campos.every((c) => x[c] === valorDe[c])).length;
      if (n >= max) return null;
    }
    const at = iso(ahora);
    const sk = `${at}#${tokenAleatorio().slice(0, 8)}`;
    // Los de hace más de un día ya no cuentan: se borran aquí (pocos) y DynamoDB borra el resto (ttl).
    const viejos = intentos.filter((x) => x.at < iso(ahora - DIA)).slice(0, 90);
    await db.mesa.escribir([
      { poner: { pk: 'CONTADOR', sk: 'intentos', ver: (cont?.ver ?? 0) + 1 }, si: cont ? { ver: cont.ver } : 'nuevo' },
      { poner: { pk: 'INTENTO', sk, kind: clase, ip, device: equipo, account: cuenta, at, ttl: segundos(ahora + DIA) }, si: 'nuevo' },
      ...viejos.map((x) => ({ borrar: { pk: x.pk, sk: x.sk } })),
    ]);
    return sk;
  });
  if (reservado) return reservado;
  console.warn(`Pase VOID: ingreso frenado por demasiados intentos fallidos (aparato ${clase}).`);
  throw new HttpError(
    429,
    clase === 'nuevo'
      ? 'Hay demasiados intentos fallidos desde aparatos nuevos. Entra desde la caja u otro aparato donde el equipo ya haya ingresado. Si no puedes, pídele un PIN nuevo a un admin. Si con ese sigue frenado, espera 15 minutos.'
      : 'Demasiados intentos con el PIN incorrecto en esta cuenta. Espera 15 minutos o entra desde otro aparato donde ya hayas ingresado. Si no puedes u olvidaste tu PIN, pídele uno nuevo a un admin, ojalá puesto desde este mismo aparato.',
  );
}

/**
 * Borra solo la reserva del intento que salió bien. Los fallos anteriores siguen contando:
 * así nadie puede alternar su propio PIN con intentos sobre la cuenta de otra persona.
 */
export async function liberarIntento(db, id) {
  await conReintentos(() => db.mesa.escribir([{ borrar: { pk: 'INTENTO', sk: id } }])); // borrar se puede repetir
}

// ── Límite de uso genérico (consulta pública) ──────────────────────────────

/**
 * Consume un cupo del balde `bucket`: máximo `max` usos por `ventanaMs`. Vive en la memoria
 * de esta instancia (db.cupos): es temporal y así una consulta pública nunca escribe en la base.
 * Devuelve true si había cupo.
 */
export async function consumirCupo(db, bucket, max, ventanaMs) {
  const ahora = Date.now();
  const usos = (db.cupos.get(bucket) || []).filter((t) => t > ahora - ventanaMs);
  const hay = usos.length < max;
  if (hay) usos.push(ahora);
  db.cupos.set(bucket, usos);
  if (db.cupos.size > 5000) {
    for (const [k, v] of db.cupos) if (!v.some((t) => t > ahora - 24 * 60 * 60 * 1000)) db.cupos.delete(k);
  }
  return hay;
}
