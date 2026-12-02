// Autenticación del staff: PIN con PBKDF2, sesiones por cookie y bloqueo por IP.
// Los tiempos de sesión y de bloqueo usan el reloj real (nunca DEV_NOW).
//
// Bloqueo de PIN: cada intento se RESERVA antes de calcular el PBKDF2, con un solo
// INSERT condicionado (atómico en SQLite). Así las peticiones en paralelo no pueden
// saltarse el límite. Límites: 5 intentos / 15 min por red (IPv4 completa, IPv6 /64)
// y 30 intentos fallidos / 15 min entre todas las redes (frena la rotación de IPs).

import { HttpError } from './http.js';

const ITERACIONES = 100000; // no cambiar: los PIN guardados dependen de este número
const BYTES_SAL = 16;
export const COOKIE = 'void_staff';
export const DURACION_SESION_S = 12 * 60 * 60; // 12 horas
export const MAX_FALLOS = 5;
export const MAX_FALLOS_GLOBAL = 30;
const VENTANA_FALLOS_MS = 15 * 60 * 1000; // 15 minutos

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

/** Busca entre los empleados activos el dueño del PIN. */
export async function staffConPin(empleados, pin) {
  for (const e of empleados) {
    if (await verificarPin(pin, e.pin_hash, e.pin_salt)) return e;
  }
  return null;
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

export async function crearSesion(db, staffId) {
  const token = tokenAleatorio();
  const ahora = Date.now();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(new Date(ahora).toISOString()),
    db
      .prepare('INSERT INTO sessions (token_hash, staff_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256Hex(token), staffId, new Date(ahora + DURACION_SESION_S * 1000).toISOString()),
  ]);
  return token;
}

/** Empleado activo dueño de la cookie de sesión, o null. */
export async function staffDeSesion(db, request) {
  const token = leerCookie(request);
  if (!token) return null;
  return db
    .prepare(
      `SELECT s.id, s.name, s.initials, s.role
         FROM sessions x JOIN staff s ON s.id = x.staff_id
        WHERE x.token_hash = ? AND x.expires_at > ? AND s.active = 1`,
    )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first();
}

export async function cerrarSesion(db, request) {
  const token = leerCookie(request);
  if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
}

// ── Bloqueo por intentos (5 en 15 minutos por red, 30 en total) ────────────

/**
 * Reserva un intento de PIN (o de clave de setup) ANTES de verificarlo. La
 * reserva queda como fallo hasta que el intento salga bien (limpiarFallos).
 * Lanza 429 sin gastar PBKDF2 si la red o el total ya llegaron al límite.
 */
export async function reservarIntento(db, ip) {
  const ahora = Date.now();
  const desde = new Date(ahora - VENTANA_FALLOS_MS).toISOString();
  const res = await db.batch([
    db.prepare('DELETE FROM login_attempts WHERE at < ?').bind(new Date(ahora - 24 * 60 * 60 * 1000).toISOString()),
    db
      .prepare(
        `INSERT INTO login_attempts (ip, at)
         SELECT ?1, ?2
          WHERE (SELECT COUNT(*) FROM login_attempts WHERE ip = ?1 AND at > ?3) < ?4
            AND (SELECT COUNT(*) FROM login_attempts WHERE at > ?3) < ?5`,
      )
      .bind(ip, new Date(ahora).toISOString(), desde, MAX_FALLOS, MAX_FALLOS_GLOBAL),
  ]);
  if (res[1].meta.changes === 1) return;
  const propios = await db
    .prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND at > ?')
    .bind(ip, desde)
    .first();
  if (propios.n >= MAX_FALLOS) {
    throw new HttpError(429, 'Demasiados intentos con PIN incorrecto. Espera 15 minutos e intenta de nuevo.');
  }
  console.warn(`Pase VOID: ingreso al panel pausado, más de ${MAX_FALLOS_GLOBAL} intentos de PIN fallidos en 15 minutos.`);
  throw new HttpError(
    429,
    'El ingreso al panel está pausado por demasiados intentos con PIN incorrecto. Espera 15 minutos. Las sesiones ya abiertas siguen funcionando.',
  );
}

/** Borra los intentos de esa red (incluida la reserva del intento que salió bien). */
export async function limpiarFallos(db, ip) {
  await db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run();
}

// ── Límite de uso genérico (consulta pública, cambios de PIN) ──────────────

/**
 * Consume un cupo del balde `bucket`: máximo `max` usos por `ventanaMs`.
 * Atómico (un INSERT condicionado). Devuelve true si había cupo.
 */
export async function consumirCupo(db, bucket, max, ventanaMs) {
  const ahora = Date.now();
  const res = await db.batch([
    db.prepare('DELETE FROM rate_hits WHERE at < ?').bind(new Date(ahora - 24 * 60 * 60 * 1000).toISOString()),
    db
      .prepare(
        `INSERT INTO rate_hits (bucket, at)
         SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM rate_hits WHERE bucket = ?1 AND at > ?3) < ?4`,
      )
      .bind(bucket, new Date(ahora).toISOString(), new Date(ahora - ventanaMs).toISOString(), max),
  ]);
  return res[1].meta.changes === 1;
}
