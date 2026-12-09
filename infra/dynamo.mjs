// La tabla del Pase VOID en DynamoDB, con la interfaz de api/mesa.js.
// @aws-sdk ya viene en la Lambda (nodejs24.x); en tu computador lo instala `npm ci` para probar
// contra una tabla real (DB_TABLA=... node infra/local.mjs).
//
// Todas las lecturas son consistentes: justo después de poner un sello, la ficha ya lo muestra.
import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { claveDeOp, Conflicto, MAX_OPS } from '../api/mesa.js';

/** Condición de DynamoDB para `si` de api/mesa.js. */
function condicion(si) {
  if (si === undefined) return {};
  if (si === 'nuevo') return { ConditionExpression: 'attribute_not_exists(pk)' };
  if (si === 'existe') return { ConditionExpression: 'attribute_exists(pk)' };
  // { ver: undefined }: en memoria pasa si el elemento existe y no tiene `ver`. Aquí se pide lo
  // mismo; con `#ver = :ver` DynamoDB la rechazaría porque `:ver` se queda sin valor.
  if (si.ver === undefined) {
    return {
      ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(#ver)',
      ExpressionAttributeNames: { '#ver': 'ver' },
    };
  }
  return {
    ConditionExpression: '#ver = :ver',
    ExpressionAttributeNames: { '#ver': 'ver' },
    ExpressionAttributeValues: { ':ver': si.ver },
  };
}

const esperar = (ms) => new Promise((res) => setTimeout(res, ms));

/** Reintentos seguidos sin que vuelva ninguna clave antes de rendirse (en cada tanda de 100). */
const REINTENTOS_SIN_AVANCE = 5;
/**
 * Pedidos como máximo por tanda, aunque cada uno traiga algo. Así las pausas de una tanda suman
 * menos de 2 s en el peor caso, lejos de los 20 s de la Lambda.
 */
const PEDIDOS_POR_TANDA = 10;

/** Todas las páginas de una consulta o un recorrido. */
async function todas(doc, Comando, entrada) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const r = await doc.send(new Comando({ ...entrada, ExclusiveStartKey }));
    items.push(...(r.Items || []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

/**
 * `doc` solo lo pasan las pruebas (test/dynamo.test.js): un cliente falso con `send`.
 * En la Lambda y en local se usa el de siempre.
 */
export function crearMesaDynamo(
  tabla,
  cliente = new DynamoDBClient({}),
  doc = DynamoDBDocumentClient.from(cliente, { marshallOptions: { removeUndefinedValues: true } }),
) {
  if (!tabla) throw new Error('Falta DB_TABLA: el nombre de la tabla del Pase VOID.');
  const TableName = tabla;

  return {
    tabla,

    async leer(pk, sk) {
      const r = await doc.send(new GetCommand({ TableName, Key: { pk, sk }, ConsistentRead: true }));
      return r.Item ?? null;
    },

    async leerVarios(claves) {
      const salida = [];
      // Sin repetidas (BatchGet las rechaza) y de a 100.
      const unicas = [...new Map(claves.map((c) => [`${c.pk}\u0000${c.sk}`, { pk: c.pk, sk: c.sk }])).values()];
      for (let i = 0; i < unicas.length; i += 100) {
        let pendientes = unicas.slice(i, i + 100);
        // DynamoDB puede dejar claves sin leer (mucha carga): se piden otra vez, con pausas cada vez
        // más largas. Se rinde si varias vueltas seguidas no traen ninguna o si la tanda ya va por
        // PEDIDOS_POR_TANDA pedidos.
        for (let sinAvance = 0, pedidos = 1; pendientes.length; pedidos++) {
          const r = await doc.send(new BatchGetCommand({ RequestItems: { [TableName]: { Keys: pendientes, ConsistentRead: true } } }));
          salida.push(...(r.Responses?.[TableName] || []));
          const faltan = r.UnprocessedKeys?.[TableName]?.Keys || [];
          if (!faltan.length) break;
          sinAvance = faltan.length < pendientes.length ? 0 : sinAvance + 1;
          if (sinAvance > REINTENTOS_SIN_AVANCE || pedidos >= PEDIDOS_POR_TANDA) {
            throw new Error('DynamoDB no devolvió todas las claves pedidas.');
          }
          pendientes = faltan;
          await esperar(50 * 2 ** Math.max(0, sinAvance - 1));
        }
      }
      return salida;
    },

    async consultar(pk, prefijo = '') {
      return todas(doc, QueryCommand, {
        TableName,
        ConsistentRead: true,
        KeyConditionExpression: prefijo ? 'pk = :pk AND begins_with(sk, :pre)' : 'pk = :pk',
        ExpressionAttributeValues: { ':pk': pk, ...(prefijo && { ':pre': prefijo }) },
      });
    },

    async recorrer() {
      return todas(doc, ScanCommand, { TableName, ConsistentRead: true });
    },

    async escribir(ops) {
      if (!ops.length) return;
      if (ops.length > MAX_OPS) throw new Error(`Máximo ${MAX_OPS} ops por escritura`);
      ops.forEach(claveDeOp);
      if (ops.length === 1 && !ops[0].comprobar) {
        const [op] = ops;
        try {
          if (op.poner) await doc.send(new PutCommand({ TableName, Item: op.poner, ...condicion(op.si) }));
          else await doc.send(new DeleteCommand({ TableName, Key: { pk: op.borrar.pk, sk: op.borrar.sk }, ...condicion(op.si) }));
        } catch (err) {
          if (err.name === 'ConditionalCheckFailedException') throw new Conflicto([0]);
          // Otra transacción tocaba este elemento en ese instante. No falló la condición (por eso
          // sin índices: api/db.js lee los índices como "dato repetido"), así que se repite todo.
          if (err.name === 'TransactionConflictException') throw new Conflicto([]);
          throw err;
        }
        return;
      }
      const TransactItems = ops.map((op) => {
        if (op.poner) return { Put: { TableName, Item: op.poner, ...condicion(op.si) } };
        const el = op.borrar || op.comprobar;
        const Key = { pk: el.pk, sk: el.sk };
        return op.borrar
          ? { Delete: { TableName, Key, ...condicion(op.si) } }
          : { ConditionCheck: { TableName, Key, ...condicion(op.si) } };
      });
      try {
        // El mismo token en los reintentos del SDK: si se perdió la respuesta, no se escribe dos veces.
        await doc.send(new TransactWriteCommand({ TransactItems, ClientRequestToken: randomUUID() }));
      } catch (err) {
        if (err.name === 'TransactionCanceledException') {
          const razones = err.CancellationReasons || [];
          // Los índices son solo los de las condiciones que fallaron, como en la memoria.
          const fallos = razones.flatMap((r, i) => (r?.Code === 'ConditionalCheckFailed' ? [i] : []));
          // TransactionConflict: otra escritura tocaba lo mismo en ese instante. Se repite igual,
          // pero sin contar esa op como condición fallida.
          if (fallos.length || razones.some((r) => r?.Code === 'TransactionConflict')) throw new Conflicto(fallos);
        }
        if (err.name === 'TransactionConflictException') throw new Conflicto([]);
        throw err;
      }
    },
  };
}
