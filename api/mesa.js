// Almacén del Pase VOID: una tabla clave-valor con escrituras "todo o nada" y condiciones.
// En AWS es DynamoDB (infra/dynamo.mjs); en tu computador y en las pruebas, MesaMemoria (abajo).
// api/db.js y api/auth.js solo usan esta interfaz, así que las dos se comportan igual.
//
// Cada elemento es un objeto plano con `pk` y `sk` (texto). Métodos:
//   leer(pk, sk)                     -> elemento | null
//   leerVarios([{ pk, sk }])         -> los que existan, en cualquier orden
//   consultar(pk, prefijo = '')      -> los de la partición `pk` cuyo sk empieza por `prefijo`, ordenados por sk
//   recorrer()                       -> todos (solo métricas y el borrado de fin de temporada)
//   escribir(ops)                    -> todo o nada; máximo 100 ops y una sola por elemento
//      op: { poner: elemento, si? } | { borrar: { pk, sk }, si? } | { comprobar: { pk, sk }, si }
//      si: 'nuevo' (no existe) | 'existe' | { ver: n } (existe y su campo `ver` vale n)
//      Si alguna condición falla no se escribe nada y lanza Conflicto con los índices que fallaron.

import { HttpError } from './http.js';

export const MAX_OPS = 100;

/** Otra caja escribió primero o una condición dejó de cumplirse. `fallos`: índices de las ops. */
export class Conflicto extends Error {
  constructor(fallos = []) {
    super('Conflicto al escribir: los datos cambiaron.');
    this.name = 'Conflicto';
    this.fallos = fallos;
  }
}

/** El worker lo convierte en 409 "Ese dato ya está registrado". */
export function errorUnico(que) {
  const err = new Error(`UNIQUE constraint failed: ${que}`);
  err.name = 'ErrorUnico';
  return err;
}

const INTENTOS = 10;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Lee, valida y escribe con condiciones. Si otra caja escribió entre la lectura y la escritura
 * (Conflicto), repite todo con los datos nuevos: así cada regla se valida sobre lo último guardado.
 */
export async function conReintentos(fn) {
  for (let i = 0; i < INTENTOS; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof Conflicto)) throw err;
      await esperar(Math.random() * 30 * (i + 1));
    }
  }
  throw new HttpError(503, 'Hay mucho movimiento en este momento. Intenta de nuevo.');
}

/** Escribe `ops` en tandas de 100. Solo para limpiezas idempotentes: entre tandas no es atómico. */
export async function escribirEnTandas(mesa, ops) {
  for (let i = 0; i < ops.length; i += MAX_OPS) await mesa.escribir(ops.slice(i, i + MAX_OPS));
}

const clave = (pk, sk) => `${pk}\u0000${sk}`;

/** Deja una sola op por elemento (la primera). Para limpiezas donde una guarda puede salir dos veces. */
export function sinRepetir(ops) {
  const vistas = new Set();
  return ops.filter((op) => {
    const { pk, sk } = claveDeOp(op);
    if (vistas.has(clave(pk, sk))) return false;
    vistas.add(clave(pk, sk));
    return true;
  });
}
const copia = (x) => (x == null ? null : structuredClone(x));

function cumple(actual, si) {
  if (si === undefined) return true;
  if (si === 'nuevo') return !actual;
  if (si === 'existe') return Boolean(actual);
  return Boolean(actual) && actual.ver === si.ver;
}

/** Clave de la op, o error si está mal formada. */
export function claveDeOp(op) {
  const el = op.poner || op.borrar || op.comprobar;
  if (!el || typeof el.pk !== 'string' || typeof el.sk !== 'string') throw new Error('Op sin pk/sk');
  if (op.comprobar && op.si === undefined) throw new Error('comprobar necesita una condición');
  return el;
}

/**
 * Tabla en memoria con las mismas reglas que DynamoDB. Cada escritura es atómica (JavaScript
 * no se interrumpe dentro de ella). `latencia` agrega una pausa al azar antes de cada operación
 * para que las pruebas con varias "Lambdas" a la vez encuentren los cruces.
 */
export class MesaMemoria {
  #items = new Map();

  constructor({ datos = [], alCambiar = null, latencia = 0 } = {}) {
    for (const el of datos) this.#items.set(clave(el.pk, el.sk), copia(el));
    this.alCambiar = alCambiar;
    this.latencia = latencia;
  }

  async #pausa() {
    if (this.latencia) await esperar(Math.random() * this.latencia);
  }

  async leer(pk, sk) {
    await this.#pausa();
    return copia(this.#items.get(clave(pk, sk)));
  }

  async leerVarios(claves) {
    await this.#pausa();
    return claves.map(({ pk, sk }) => this.#items.get(clave(pk, sk))).filter(Boolean).map(copia);
  }

  async consultar(pk, prefijo = '') {
    await this.#pausa();
    return [...this.#items.values()]
      .filter((el) => el.pk === pk && el.sk.startsWith(prefijo))
      .sort((a, b) => (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0))
      .map(copia);
  }

  async recorrer() {
    await this.#pausa();
    return [...this.#items.values()].map(copia);
  }

  async escribir(ops) {
    await this.#pausa();
    if (!ops.length) return;
    if (ops.length > MAX_OPS) throw new Error(`Máximo ${MAX_OPS} ops por escritura`);
    const vistas = new Set();
    for (const op of ops) {
      const { pk, sk } = claveDeOp(op);
      if (vistas.has(clave(pk, sk))) throw new Error(`Dos ops sobre ${pk} ${sk} en la misma escritura`);
      vistas.add(clave(pk, sk));
    }
    // Primero todas las condiciones, después todos los cambios: todo o nada.
    const fallos = [];
    ops.forEach((op, i) => {
      const { pk, sk } = claveDeOp(op);
      if (!cumple(this.#items.get(clave(pk, sk)), op.si)) fallos.push(i);
    });
    if (fallos.length) throw new Conflicto(fallos);
    for (const op of ops) {
      if (op.poner) this.#items.set(clave(op.poner.pk, op.poner.sk), copia(op.poner));
      else if (op.borrar) this.#items.delete(clave(op.borrar.pk, op.borrar.sk));
    }
    this.alCambiar?.(this);
  }

  /** Todo el contenido, para guardarlo en disco (infra/local.mjs). */
  volcar() {
    return [...this.#items.values()].map(copia);
  }
}

/**
 * La misma mesa, pero anota si esta petición escribió algo (`.escribio`). Las líneas de borrado
 * del registro solo se escriben si de verdad se borró algo (infra/lambda.mjs, infra/local.mjs).
 */
export function conRegistro(mesa) {
  // Delega método por método: MesaMemoria tiene campos privados y no admite otro `this`.
  const vista = {
    escribio: false,
    leer: (pk, sk) => mesa.leer(pk, sk),
    leerVarios: (claves) => mesa.leerVarios(claves),
    consultar: (pk, prefijo) => mesa.consultar(pk, prefijo),
    recorrer: () => mesa.recorrer(),
    async escribir(ops) {
      await mesa.escribir(ops);
      if (ops.length) vista.escribio = true;
    },
  };
  return vista;
}

