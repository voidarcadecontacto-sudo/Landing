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
  return {
    ConditionExpression: '#ver = :ver',
    ExpressionAttributeNames: { '#ver': 'ver' },
    ExpressionAttributeValues: { ':ver': si.ver },
  };
}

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

export function crearMesaDynamo(tabla, cliente = new DynamoDBClient({})) {
  if (!tabla) throw new Error('Falta DB_TABLA: el nombre de la tabla del Pase VOID.');
  const doc = DynamoDBDocumentClient.from(cliente, { marshallOptions: { removeUndefinedValues: true } });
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
      let pendientes = [...new Map(claves.map((c) => [`${c.pk}\u0000${c.sk}`, { pk: c.pk, sk: c.sk }])).values()];
      for (let intento = 0; pendientes.length && intento < 8; intento++) {
        const tanda = pendientes.slice(0, 100);
        pendientes = pendientes.slice(100);
        const r = await doc.send(new BatchGetCommand({ RequestItems: { [TableName]: { Keys: tanda, ConsistentRead: true } } }));
        salida.push(...(r.Responses?.[TableName] || []));
        const faltan = r.UnprocessedKeys?.[TableName]?.Keys || [];
        if (faltan.length) {
          pendientes.push(...faltan);
          await new Promise((res) => setTimeout(res, 50 * 2 ** intento));
        }
      }
      if (pendientes.length) throw new Error('DynamoDB no devolvió todas las claves pedidas.');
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
          const fallos = razones.flatMap((r, i) => (r?.Code === 'ConditionalCheckFailed' ? [i] : []));
          // TransactionConflict: otra escritura tocaba lo mismo en ese instante. Se repite igual.
          if (fallos.length || razones.some((r) => r?.Code === 'TransactionConflict')) throw new Conflicto(fallos);
        }
        if (err.name === 'TransactionConflictException') throw new Conflicto([]);
        throw err;
      }
    },
  };
}
