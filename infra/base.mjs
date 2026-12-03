// Base de datos del Pase VOID en AWS: un archivo SQLite guardado en S3.
//
// Cada petición: (1) trae el archivo si cambió, (2) corre la API de api/worker.js sin
// modificar, (3) si hubo escrituras, sube el archivo SOLO si nadie más lo cambió
// (If-Match). Si otra caja escribió primero, descarta lo suyo y repite la petición
// sobre los datos nuevos: así las reglas (máximo 2 sellos, etc.) se vuelven a validar.
//
// `almacen` es S3 (lambda.mjs) o memoria (local.mjs):
//   leer(etag)  -> { igual: true } | { etag, commit, datos } | null si no existe
//   guardar(datos, etag|null, commit) -> etag nuevo, o null si otro escribió antes

import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import worker from '../api/worker.js';

const INTENTOS = 12;

/** Adaptador mínimo con la forma de D1 (prepare/bind/first/all/run/batch). */
class BaseD1 {
  sucia = false;

  constructor(principal, limites) {
    this.principal = principal;
    // Los límites de uso (rate_hits) viven en memoria: son temporales y así una
    // consulta pública nunca escribe en S3.
    this.limites = limites;
  }

  motor(sql) {
    return /\brate_hits\b/.test(sql) ? this.limites : this.principal;
  }

  prepare(sql) {
    const crear = (valores) => ({
      sql,
      valores,
      bind: (...v) => crear(v),
      run: async () => this.ejecutar(sql, valores),
      all: async () => this.ejecutar(sql, valores),
      first: async () => this.ejecutar(sql, valores).results[0] ?? null,
    });
    return crear([]);
  }

  ejecutar(sql, valores) {
    const motor = this.motor(sql);
    const stmt = motor.prepare(sql);
    // D1 usa ?1, ?2…; node:sqlite los trata como parámetros con nombre.
    const args = /\?\d/.test(sql) ? [Object.fromEntries(valores.map((v, i) => [`?${i + 1}`, v]))] : valores;
    const antes = motor.prepare('SELECT total_changes() AS n').get().n;
    let results = [];
    if (stmt.columns().length) results = stmt.all(...args).map((f) => ({ ...f }));
    else stmt.run(...args);
    const changes = motor.prepare('SELECT total_changes() AS n').get().n - antes;
    if (changes > 0 && motor === this.principal) this.sucia = true;
    return { success: true, results, meta: { changes } };
  }

  /** Igual que en D1: todo o nada. */
  async batch(sentencias) {
    const motor = this.motor(sentencias[0].sql);
    const suciaAntes = this.sucia;
    motor.exec('BEGIN');
    try {
      const res = sentencias.map((s) => this.ejecutar(s.sql, s.valores));
      motor.exec('COMMIT');
      return res;
    } catch (err) {
      motor.exec('ROLLBACK');
      this.sucia = suciaAntes;
      throw err;
    }
  }
}

/** Aplica las migraciones que falten. Devuelve true si cambió algo. */
function migrar(db, carpeta) {
  const archivos = readdirSync(carpeta).filter((f) => f.endsWith('.sql')).sort();
  const hechas = db.prepare('PRAGMA user_version').get().user_version;
  for (let i = hechas; i < archivos.length; i++) {
    db.exec(`BEGIN;\n${readFileSync(join(carpeta, archivos[i]), 'utf8')}\n;PRAGMA user_version = ${i + 1};\nCOMMIT;`);
  }
  return archivos.length > hechas;
}

/**
 * Una instancia atiende UNA petición a la vez (como una Lambda).
 * @returns {(request: Request) => Promise<Response>}
 */
export function crearInstancia({ almacen, archivo, migraciones, env }) {
  const limites = new DatabaseSync(':memory:');
  limites.exec('CREATE TABLE rate_hits (bucket TEXT NOT NULL, at TEXT NOT NULL); CREATE INDEX ix_hits ON rate_hits(bucket, at);');
  let db = null;
  let etag = null;

  function soltar() {
    db?.close();
    db = null;
    etag = null;
  }

  async function sincronizar() {
    const r = await almacen.leer(db ? etag : null);
    if (r?.igual) return false;
    soltar();
    if (r) writeFileSync(archivo, r.datos);
    else rmSync(archivo, { force: true });
    rmSync(`${archivo}-journal`, { force: true });
    db = new DatabaseSync(archivo);
    etag = r?.etag ?? null;
    return migrar(db, migraciones);
  }

  /** Sube la base. false = otro escribió antes y hay que repetir la petición. */
  async function confirmar() {
    const commit = randomUUID();
    let nuevo = null;
    let fallo = null;
    try {
      nuevo = await almacen.guardar(readFileSync(archivo), etag, commit);
    } catch (err) {
      fallo = err;
    }
    if (nuevo) {
      etag = nuevo;
      return true;
    }
    // Si la respuesta se perdió pero la subida sí quedó, repetir duplicaría el sello.
    const actual = await almacen.leer(null);
    if (actual?.commit === commit) {
      etag = actual.etag;
      return true;
    }
    if (fallo) throw fallo;
    return false;
  }

  return async function atender(request) {
    const cuerpo = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    for (let i = 0; i < INTENTOS; i++) {
      try {
        const migrada = await sincronizar();
        const base = new BaseD1(db, limites);
        const avisos = []; // líneas para el registro, solo si este intento queda guardado
        const res = await worker.fetch(
          new Request(request.url, { method: request.method, headers: request.headers, body: cuerpo }),
          { ...env, DB: base, alGuardar: (aviso) => avisos.push(aviso) },
        );
        if ((!base.sucia && !migrada) || (await confirmar())) {
          if (base.sucia) for (const aviso of avisos) console.log(JSON.stringify(aviso));
          return res;
        }
      } catch (err) {
        soltar(); // nunca dejar en memoria algo que no quedó guardado
        throw err;
      }
      soltar();
      await esperar(Math.random() * 40 * (i + 1));
    }
    return Response.json({ error: 'Hay mucho movimiento en este momento. Intenta de nuevo.' }, { status: 503 });
  };
}
