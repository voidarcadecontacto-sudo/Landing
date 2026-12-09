// Prueba el adaptador de DynamoDB (infra/dynamo.mjs) sin conectarse a AWS.
// En vez del cliente real se le pasa uno falso que anota cada pedido y responde lo que diga la prueba.
// Así se revisa lo que la tabla en memoria no puede mostrar: errores de DynamoDB, claves sin leer y páginas.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { Conflicto, MAX_OPS, MesaMemoria } from '../api/mesa.js';
import { crearMesaDynamo } from '../infra/dynamo.mjs';

const TABLA = 'pase-prueba';

/** Cliente falso: `responder(comando, n)` devuelve la respuesta o lanza el error. */
function simulada(responder = () => ({})) {
  const pedidos = [];
  const doc = {
    async send(comando) {
      pedidos.push(comando);
      return responder(comando, pedidos.length - 1);
    },
  };
  return { mesa: crearMesaDynamo(TABLA, null, doc), pedidos };
}

/** Un error como los que lanza el SDK de AWS. */
const errorAws = (name, extra = {}) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode: 400 }, ...extra });

const cancelada = (...codigos) =>
  errorAws('TransactionCanceledException', { CancellationReasons: codigos.map((Code) => ({ Code })) });

/** Espera un Conflicto con esos índices. */
async function conflicto(promesa, fallos) {
  await assert.rejects(promesa, (err) => {
    assert.ok(err instanceof Conflicto, `se esperaba Conflicto y llegó ${err.name}`);
    assert.deepEqual(err.fallos, fallos);
    return true;
  });
}

const jugador = (id, ver = 1) => ({ pk: 'JUGADORES', sk: String(id).padStart(8, '0'), id, ver });

describe('infra/dynamo.mjs', () => {
  test('sin nombre de tabla no arranca', () => {
    assert.throws(() => crearMesaDynamo('', null, { send() {} }), /DB_TABLA/);
  });

  test('leer pide lectura consistente y devuelve null si no existe', async () => {
    const { mesa, pedidos } = simulada((c, n) => (n === 0 ? { Item: jugador(1) } : {}));
    assert.deepEqual(await mesa.leer('JUGADORES', '00000001'), jugador(1));
    assert.equal(await mesa.leer('JUGADORES', '00000002'), null);
    assert.ok(pedidos[0] instanceof GetCommand);
    assert.deepEqual(pedidos[0].input, { TableName: TABLA, Key: { pk: 'JUGADORES', sk: '00000001' }, ConsistentRead: true });
  });

  describe('escribir una sola op', () => {
    test('poner y borrar llevan su condición', async () => {
      const { mesa, pedidos } = simulada();
      await mesa.escribir([{ poner: jugador(1), si: 'nuevo' }]);
      await mesa.escribir([{ poner: jugador(1, 2), si: { ver: 1 } }]);
      await mesa.escribir([{ borrar: { pk: 'JUGADORES', sk: '00000001' }, si: 'existe' }]);
      await mesa.escribir([{ poner: jugador(2) }]);
      assert.ok(pedidos[0] instanceof PutCommand);
      assert.equal(pedidos[0].input.ConditionExpression, 'attribute_not_exists(pk)');
      assert.deepEqual(pedidos[1].input.ExpressionAttributeValues, { ':ver': 1 });
      assert.equal(pedidos[1].input.ConditionExpression, '#ver = :ver');
      assert.ok(pedidos[2] instanceof DeleteCommand);
      assert.deepEqual(pedidos[2].input.Key, { pk: 'JUGADORES', sk: '00000001' });
      assert.equal(pedidos[2].input.ConditionExpression, 'attribute_exists(pk)');
      assert.equal(pedidos[3].input.ConditionExpression, undefined);
    });

    test('condición que falla → Conflicto con el índice 0', async () => {
      const { mesa } = simulada(() => { throw errorAws('ConditionalCheckFailedException'); });
      await conflicto(mesa.escribir([{ poner: jugador(1, 2), si: { ver: 1 } }]), [0]);
      await conflicto(mesa.escribir([{ borrar: { pk: 'JUGADORES', sk: '00000001' }, si: 'existe' }]), [0]);
    });

    test('otra transacción tocando el elemento → Conflicto sin índices (se repite, no es dato repetido)', async () => {
      const { mesa } = simulada(() => { throw errorAws('TransactionConflictException'); });
      await conflicto(mesa.escribir([{ poner: jugador(1, 2), si: { ver: 1 } }]), []);
      await conflicto(mesa.escribir([{ borrar: { pk: 'JUGADORES', sk: '00000001' } }]), []);
    });

    test('cualquier otro error sale tal cual', async () => {
      const original = errorAws('ProvisionedThroughputExceededException');
      const { mesa } = simulada(() => { throw original; });
      await assert.rejects(mesa.escribir([{ poner: jugador(1) }]), (err) => err === original);
    });
  });

  describe('escribir varias ops (transacción)', () => {
    const ops = () => [
      { poner: jugador(1, 2), si: { ver: 1 } },
      { poner: { pk: 'UNICO', sk: 'tel#3001234567', id: 1 }, si: 'nuevo' },
      { borrar: { pk: 'SESIONES', sk: 'abc' } },
      { comprobar: { pk: 'STAFF', sk: '0001' }, si: 'existe' },
    ];

    test('arma la transacción con sus condiciones y un token para no escribir dos veces', async () => {
      const { mesa, pedidos } = simulada();
      await mesa.escribir(ops());
      assert.equal(pedidos.length, 1);
      assert.ok(pedidos[0] instanceof TransactWriteCommand);
      const { TransactItems, ClientRequestToken } = pedidos[0].input;
      assert.equal(typeof ClientRequestToken, 'string');
      assert.ok(ClientRequestToken.length > 0);
      assert.deepEqual(TransactItems.map((t) => Object.keys(t)[0]), ['Put', 'Put', 'Delete', 'ConditionCheck']);
      assert.equal(TransactItems[0].Put.ConditionExpression, '#ver = :ver');
      assert.equal(TransactItems[1].Put.ConditionExpression, 'attribute_not_exists(pk)');
      assert.equal(TransactItems[2].Delete.ConditionExpression, undefined);
      assert.deepEqual(TransactItems[3].ConditionCheck, {
        TableName: TABLA, Key: { pk: 'STAFF', sk: '0001' }, ConditionExpression: 'attribute_exists(pk)',
      });
      assert.ok(TransactItems.every((t) => Object.values(t)[0].TableName === TABLA));
    });

    test('una sola op de comprobar también va como transacción', async () => {
      const { mesa, pedidos } = simulada();
      await mesa.escribir([{ comprobar: { pk: 'STAFF', sk: '0001' }, si: { ver: 4 } }]);
      assert.ok(pedidos[0] instanceof TransactWriteCommand);
    });

    test('condiciones que fallan → Conflicto con sus índices', async () => {
      const { mesa } = simulada(() => { throw cancelada('None', 'ConditionalCheckFailed', 'None', 'ConditionalCheckFailed'); });
      await conflicto(mesa.escribir(ops()), [1, 3]);
    });

    test('TransactionConflict en las razones → Conflicto; solo cuentan las condiciones fallidas', async () => {
      const solo = simulada(() => { throw cancelada('None', 'TransactionConflict', 'None', 'None'); });
      await conflicto(solo.mesa.escribir(ops()), []);
      const mezcla = simulada(() => { throw cancelada('ConditionalCheckFailed', 'TransactionConflict', 'None', 'None'); });
      await conflicto(mezcla.mesa.escribir(ops()), [0]);
    });

    test('TransactionConflictException suelta → Conflicto sin índices', async () => {
      const { mesa } = simulada(() => { throw errorAws('TransactionConflictException'); });
      await conflicto(mesa.escribir(ops()), []);
    });

    test('cancelada por otra razón (o sin razones) sale tal cual', async () => {
      for (const err of [cancelada('None', 'ValidationError', 'None', 'None'), errorAws('TransactionCanceledException')]) {
        const { mesa } = simulada(() => { throw err; });
        await assert.rejects(mesa.escribir(ops()), (e) => e === err);
      }
    });

    test('vacía no pide nada; más de 100 ops o una op sin clave falla antes de llamar a DynamoDB', async () => {
      const { mesa, pedidos } = simulada();
      await mesa.escribir([]);
      const muchas = Array.from({ length: MAX_OPS + 1 }, (_, i) => ({ poner: jugador(i) }));
      await assert.rejects(mesa.escribir(muchas), /Máximo 100/);
      await assert.rejects(mesa.escribir([{ poner: { pk: 'X' } }]), /pk\/sk/);
      await assert.rejects(mesa.escribir([{ comprobar: { pk: 'X', sk: 'Y' } }]), /condición/);
      assert.equal(pedidos.length, 0);
    });
  });

  describe('condición { ver: undefined }', () => {
    test('pide que exista y no tenga ver, sin valores vacíos que DynamoDB rechace', async () => {
      const { mesa, pedidos } = simulada();
      await mesa.escribir([{ poner: { pk: 'A', sk: '1', x: 1 }, si: { ver: undefined } }]);
      await mesa.escribir([{ poner: { pk: 'A', sk: '1', x: 2 }, si: {} }, { borrar: { pk: 'A', sk: '2' }, si: { ver: undefined } }]);
      const simple = pedidos[0].input;
      assert.equal(simple.ConditionExpression, 'attribute_exists(pk) AND attribute_not_exists(#ver)');
      assert.deepEqual(simple.ExpressionAttributeNames, { '#ver': 'ver' });
      assert.equal('ExpressionAttributeValues' in simple, false);
      for (const t of pedidos[1].input.TransactItems) {
        const el = Object.values(t)[0];
        assert.equal(el.ConditionExpression, 'attribute_exists(pk) AND attribute_not_exists(#ver)');
        assert.equal('ExpressionAttributeValues' in el, false);
      }
    });

  });

  describe('leerVarios', () => {
    /** Responde los elementos pedidos; `sinLeer(claves, n)` dice cuáles deja para después. */
    function batch(sinLeer = () => []) {
      return simulada((c, n) => {
        assert.ok(c instanceof BatchGetCommand);
        const { Keys, ConsistentRead } = c.input.RequestItems[TABLA];
        assert.equal(ConsistentRead, true);
        assert.ok(Keys.length <= 100, `tanda de ${Keys.length}`);
        const faltan = sinLeer(Keys, n);
        const leidas = Keys.filter((k) => !faltan.includes(k)).map((k) => ({ ...k, leida: true }));
        return {
          Responses: { [TABLA]: leidas },
          ...(faltan.length && { UnprocessedKeys: { [TABLA]: { Keys: faltan, ConsistentRead: true } } }),
        };
      });
    }
    const claves = (n) => Array.from({ length: n }, (_, i) => ({ pk: 'JUGADORES', sk: String(i).padStart(8, '0') }));
    const orden = (xs) => xs.map((x) => x.sk).sort();

    test('sin claves no pide nada', async () => {
      const { mesa, pedidos } = batch();
      assert.deepEqual(await mesa.leerVarios([]), []);
      assert.equal(pedidos.length, 0);
    });

    test('quita repetidas y pide solo pk y sk', async () => {
      const { mesa, pedidos } = batch();
      const r = await mesa.leerVarios([{ pk: 'A', sk: '1', extra: 1 }, { pk: 'A', sk: '1' }, { pk: 'A', sk: '2' }]);
      assert.equal(r.length, 2);
      assert.deepEqual(pedidos[0].input.RequestItems[TABLA].Keys, [{ pk: 'A', sk: '1' }, { pk: 'A', sk: '2' }]);
    });

    test('vuelve a pedir las claves que DynamoDB dejó sin leer', async () => {
      // La primera vez deja la mitad; la segunda, una; la tercera trae todo.
      const { mesa, pedidos } = batch((keys, n) => (n === 0 ? keys.slice(0, 5) : n === 1 ? keys.slice(0, 1) : []));
      const r = await mesa.leerVarios(claves(10));
      assert.deepEqual(orden(r), orden(claves(10)));
      assert.deepEqual(pedidos.map((p) => p.input.RequestItems[TABLA].Keys.length), [10, 5, 1]);
    });

    test('más de 800 claves: las lee todas, de a 100', async () => {
      const { mesa, pedidos } = batch();
      const r = await mesa.leerVarios(claves(801));
      assert.equal(r.length, 801);
      assert.deepEqual(orden(r), orden(claves(801)));
      assert.equal(pedidos.length, 9);
    });

    test('más de 800 claves con claves sin leer en cada tanda', async () => {
      // Cada tanda deja una clave para la vuelta siguiente: 9 tandas + 9 reintentos.
      const pedidasAntes = new Set();
      const { mesa, pedidos } = batch((keys) => {
        const nuevas = keys.filter((k) => !pedidasAntes.has(k.sk));
        keys.forEach((k) => pedidasAntes.add(k.sk));
        return nuevas.length > 1 ? nuevas.slice(0, 1) : [];
      });
      const r = await mesa.leerVarios(claves(850));
      assert.deepEqual(orden(r), orden(claves(850)));
      assert.equal(pedidos.length, 18);
    });

    test('sigue mientras avance, aunque sean muchas vueltas', async () => {
      // De a una clave por vuelta: 10 vueltas, más que el tope de reintentos sin avance.
      const { mesa, pedidos } = batch((keys) => keys.slice(1));
      const r = await mesa.leerVarios(claves(10));
      assert.equal(r.length, 10);
      assert.equal(pedidos.length, 10);
    });

    test('una tanda no pasa de 10 pedidos aunque cada uno traiga algo', async () => {
      // De a una clave por vuelta con 11 claves: haría falta un pedido 11. Se rinde en el 10.
      const { mesa, pedidos } = batch((keys) => keys.slice(1));
      await assert.rejects(mesa.leerVarios(claves(11)), /no devolvió todas las claves/);
      assert.equal(pedidos.length, 10);
    });

    test('el tope de pedidos es por tanda, no en total', async () => {
      // Cada tanda de 100 necesita 9 pedidos (de a 10 claves por vuelta, la última trae 20): 3 tandas, 27 pedidos.
      const { mesa, pedidos } = batch((keys) => (keys.length > 20 ? keys.slice(10) : []));
      const r = await mesa.leerVarios(claves(300));
      assert.deepEqual(orden(r), orden(claves(300)));
      assert.equal(pedidos.length, 27);
    });

    test('si varias vueltas seguidas no trae nada, se rinde con un error claro', async () => {
      const { mesa, pedidos } = batch((keys) => keys);
      await assert.rejects(mesa.leerVarios(claves(3)), /no devolvió todas las claves/);
      assert.equal(pedidos.length, 6);
    });
  });

  describe('páginas de consultar y recorrer', () => {
    /** Tres páginas: [a, b], [c], [d]. */
    function paginas(Comando) {
      const pags = [[{ sk: 'a' }, { sk: 'b' }], [{ sk: 'c' }], [{ sk: 'd' }]];
      return simulada((c, n) => {
        assert.ok(c instanceof Comando);
        assert.deepEqual(c.input.ExclusiveStartKey, n === 0 ? undefined : { pk: 'P', sk: `fin${n - 1}` });
        return { Items: pags[n], ...(n < pags.length - 1 && { LastEvaluatedKey: { pk: 'P', sk: `fin${n}` } }) };
      });
    }

    test('consultar junta todas las páginas, en orden', async () => {
      const { mesa, pedidos } = paginas(QueryCommand);
      assert.deepEqual((await mesa.consultar('P', 'pre#')).map((x) => x.sk), ['a', 'b', 'c', 'd']);
      assert.equal(pedidos.length, 3);
      const { input } = pedidos[0];
      assert.equal(input.ConsistentRead, true);
      assert.equal(input.KeyConditionExpression, 'pk = :pk AND begins_with(sk, :pre)');
      assert.deepEqual(input.ExpressionAttributeValues, { ':pk': 'P', ':pre': 'pre#' });
    });

    test('consultar sin prefijo pide toda la partición', async () => {
      const { mesa, pedidos } = simulada(() => ({ Items: [] }));
      assert.deepEqual(await mesa.consultar('P'), []);
      assert.equal(pedidos[0].input.KeyConditionExpression, 'pk = :pk');
      assert.deepEqual(pedidos[0].input.ExpressionAttributeValues, { ':pk': 'P' });
    });

    test('recorrer junta todas las páginas', async () => {
      const { mesa, pedidos } = paginas(ScanCommand);
      assert.deepEqual((await mesa.recorrer()).map((x) => x.sk), ['a', 'b', 'c', 'd']);
      assert.equal(pedidos.length, 3);
      assert.equal(pedidos[0].input.ConsistentRead, true);
    });
  });

  // Hasta aquí el cliente falso reemplaza al DocumentClient. Aquí va el cliente de verdad del SDK,
  // armado como en producción (DynamoDBDocumentClient con removeUndefinedValues): solo se cambia la
  // red por un DynamoDB falso que guarda en memoria y responde en el formato de AWS.
  describe('con el cliente de verdad del SDK', () => {
    /** Valor de DynamoDB ({ S }, { N }...) comparable. */
    const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const id = (k) => `${k.pk.S}\u0000${k.sk.S}`;

    /**
     * DynamoDB falso: guarda elementos en su formato ({ pk: { S } }) y revisa las condiciones que
     * arma el adaptador. Rechaza, como DynamoDB, nombres o valores sin usar o que faltan.
     */
    function dynamoFalso({ sinLeer = () => [] } = {}) {
      const items = new Map();
      const pedidos = [];
      const error = (tipo, extra = {}) => ({
        statusCode: 400,
        cuerpo: { __type: `com.amazonaws.dynamodb.v20120810#${tipo}`, message: tipo, ...extra },
      });

      function revisar({ ConditionExpression: expr, ExpressionAttributeNames: nombres, ExpressionAttributeValues: valores }) {
        const usados = (re) => [...new Set((expr || '').match(re) || [])].sort();
        const faltan = (dados, refs) => !igual(Object.keys(dados || {}).sort(), refs);
        if (valores && !Object.keys(valores).length) return 'ExpressionAttributeValues must not be empty';
        if (faltan(nombres, usados(/#\w+/g)) || faltan(valores, usados(/:\w+/g))) return 'nombres o valores sin usar o que faltan';
        return null;
      }

      function cumple(entrada, clave) {
        const actual = items.get(id(clave));
        const expr = entrada.ConditionExpression;
        const ver = entrada.ExpressionAttributeNames?.['#ver'];
        if (expr === undefined) return true;
        if (expr === 'attribute_not_exists(pk)') return !actual;
        if (expr === 'attribute_exists(pk)') return Boolean(actual);
        if (expr === 'attribute_exists(pk) AND attribute_not_exists(#ver)') return Boolean(actual) && !(ver in actual);
        if (expr === '#ver = :ver') return Boolean(actual) && ver in actual && igual(actual[ver], entrada.ExpressionAttributeValues[':ver']);
        throw new Error(`Condición que el DynamoDB falso no conoce: ${expr}`);
      }

      function aplicar(op, entrada) {
        if (op === 'Put') items.set(id(entrada.Item), entrada.Item);
        if (op === 'Delete') items.delete(id(entrada.Key));
      }

      function atender(op, entrada) {
        if (op === 'GetItem') return { cuerpo: items.has(id(entrada.Key)) ? { Item: items.get(id(entrada.Key)) } : {} };
        if (op === 'PutItem' || op === 'DeleteItem') {
          const malo = revisar(entrada);
          if (malo) return error('ValidationException', { message: malo });
          if (!cumple(entrada, entrada.Item || entrada.Key)) return error('ConditionalCheckFailedException');
          aplicar(op === 'PutItem' ? 'Put' : 'Delete', entrada);
          return { cuerpo: {} };
        }
        if (op === 'TransactWriteItems') {
          const partes = entrada.TransactItems.map((t) => Object.entries(t)[0]);
          const malo = partes.map(([, e]) => revisar(e)).find(Boolean);
          if (malo) return error('ValidationException', { message: malo });
          const razones = partes.map(([, e]) => ({ Code: cumple(e, e.Item || e.Key) ? 'None' : 'ConditionalCheckFailed' }));
          if (razones.some((r) => r.Code !== 'None')) return error('TransactionCanceledException', { CancellationReasons: razones });
          partes.forEach(([tipo, e]) => aplicar(tipo, e));
          return { cuerpo: {} };
        }
        if (op === 'BatchGetItem') {
          const [[tabla, { Keys }]] = Object.entries(entrada.RequestItems);
          const faltan = sinLeer(Keys, pedidos.length - 1);
          const leidas = Keys.filter((k) => !faltan.includes(k) && items.has(id(k))).map((k) => items.get(id(k)));
          return {
            cuerpo: {
              Responses: { [tabla]: leidas },
              ...(faltan.length && { UnprocessedKeys: { [tabla]: { Keys: faltan, ConsistentRead: true } } }),
            },
          };
        }
        throw new Error(`Operación que el DynamoDB falso no conoce: ${op}`);
      }

      const requestHandler = {
        async handle(req) {
          const op = req.headers['x-amz-target'].split('.')[1];
          const texto = typeof req.body === 'string' ? req.body : new TextDecoder().decode(req.body);
          const entrada = JSON.parse(texto);
          pedidos.push({ op, entrada });
          const { statusCode = 200, cuerpo } = atender(op, entrada);
          return {
            response: {
              statusCode,
              headers: { 'content-type': 'application/x-amz-json-1.0' },
              body: new TextEncoder().encode(JSON.stringify(cuerpo)),
            },
          };
        },
      };
      const cliente = new DynamoDBClient({
        region: 'us-east-1',
        credentials: { accessKeyId: 'prueba', secretAccessKey: 'prueba' },
        maxAttempts: 1,
        requestHandler,
      });
      // Sin tercer parámetro: el DocumentClient se arma igual que en la Lambda.
      return { mesa: crearMesaDynamo(TABLA, cliente), pedidos, items };
    }

    /** Lo que pasó al escribir: 'ok' o los índices del Conflicto. */
    async function resultado(mesa, ops) {
      try {
        await mesa.escribir(ops);
        return 'ok';
      } catch (err) {
        if (err instanceof Conflicto) return err.fallos;
        throw err;
      }
    }

    const inicio = () => [{ pk: 'A', sk: 'sin-ver', x: 0 }, { pk: 'A', sk: 'con-ver', ver: 3 }];

    test('lee y escribe con el formato de DynamoDB; los campos undefined no viajan', async () => {
      const { mesa, pedidos } = dynamoFalso();
      await mesa.escribir([{ poner: { pk: 'A', sk: '1', ver: 1, nota: undefined } }]);
      assert.deepEqual(pedidos[0].entrada.Item, { pk: { S: 'A' }, sk: { S: '1' }, ver: { N: '1' } });
      assert.deepEqual(await mesa.leer('A', '1'), { pk: 'A', sk: '1', ver: 1 });
      assert.equal(await mesa.leer('A', '2'), null);
    });

    test('cada condición da lo mismo que la tabla en memoria', async () => {
      const condiciones = [undefined, 'nuevo', 'existe', { ver: 3 }, { ver: 4 }, { ver: undefined }];
      const elementos = ['sin-ver', 'con-ver', 'no-existe'];
      for (const si of condiciones) {
        for (const sk of elementos) {
          for (const forma of ['poner', 'borrar']) {
            const op = forma === 'poner' ? { poner: { pk: 'A', sk, x: 9, ver: 5 }, si } : { borrar: { pk: 'A', sk }, si };
            const memoria = new MesaMemoria({ datos: inicio() });
            const dynamo = dynamoFalso();
            for (const el of inicio()) await dynamo.mesa.escribir([{ poner: el }]);
            const caso = `${forma} ${sk} si=${JSON.stringify(si) ?? 'nada'}`;
            assert.deepEqual(await resultado(dynamo.mesa, [op]), await resultado(memoria, [op]), caso);
            assert.deepEqual(await dynamo.mesa.leer('A', sk), await memoria.leer('A', sk), caso);
          }
        }
      }
    });

    test('en una transacción también: mismos índices fallidos que la tabla en memoria', async () => {
      const casos = [
        [{ poner: { pk: 'A', sk: 'sin-ver', x: 1 }, si: { ver: undefined } }, { comprobar: { pk: 'A', sk: 'con-ver' }, si: { ver: 3 } }],
        [{ poner: { pk: 'A', sk: 'con-ver', x: 1 }, si: { ver: undefined } }, { borrar: { pk: 'A', sk: 'nada' }, si: 'existe' }],
        [{ poner: { pk: 'A', sk: 'nuevo' }, si: 'nuevo' }, { comprobar: { pk: 'A', sk: 'nada' }, si: { ver: undefined } }],
        [{ poner: { pk: 'A', sk: 'sin-ver' }, si: 'nuevo' }, { borrar: { pk: 'A', sk: 'con-ver' }, si: { ver: 3 } }],
      ];
      for (const ops of casos) {
        const memoria = new MesaMemoria({ datos: inicio() });
        const dynamo = dynamoFalso();
        for (const el of inicio()) await dynamo.mesa.escribir([{ poner: el }]);
        const caso = JSON.stringify(ops);
        assert.deepEqual(await resultado(dynamo.mesa, ops), await resultado(memoria, ops), caso);
        assert.deepEqual(
          (await dynamo.mesa.leerVarios(inicio())).sort((a, b) => a.sk.localeCompare(b.sk)),
          (await memoria.leerVarios(inicio())).sort((a, b) => a.sk.localeCompare(b.sk)),
          caso,
        );
      }
    });

    test('los errores de AWS llegan con el nombre y las razones que lee el adaptador', async () => {
      // Un DynamoDB que siempre responde con ese error, para ver cómo lo entrega el SDK de verdad.
      const conError = (tipo, extra) => crearMesaDynamo(TABLA, new DynamoDBClient({
        region: 'us-east-1',
        credentials: { accessKeyId: 'prueba', secretAccessKey: 'prueba' },
        maxAttempts: 1,
        requestHandler: {
          async handle() {
            const cuerpo = { __type: `com.amazonaws.dynamodb.v20120810#${tipo}`, message: tipo, ...extra };
            return { response: { statusCode: 400, headers: {}, body: new TextEncoder().encode(JSON.stringify(cuerpo)) } };
          },
        },
      }));
      const dos = [{ poner: { pk: 'A', sk: '1' } }, { poner: { pk: 'A', sk: '2' }, si: 'nuevo' }];
      await conflicto(conError('TransactionConflictException').escribir([{ poner: { pk: 'A', sk: '1' } }]), []);
      await conflicto(conError('TransactionConflictException').escribir(dos), []);
      const razones = (...c) => ({ CancellationReasons: c.map((Code) => ({ Code })) });
      await conflicto(conError('TransactionCanceledException', razones('TransactionConflict', 'None')).escribir(dos), []);
      await conflicto(conError('TransactionCanceledException', razones('TransactionConflict', 'ConditionalCheckFailed')).escribir(dos), [1]);
      await assert.rejects(conError('ValidationException').escribir(dos), (err) => err.name === 'ValidationException');
    });

    test('leerVarios vuelve a pedir las claves sin leer y entrega los elementos ya traducidos', async () => {
      const dynamo = dynamoFalso({ sinLeer: (keys, n) => (n === 0 ? keys.slice(0, 2) : []) });
      const claves = Array.from({ length: 5 }, (_, i) => ({ pk: 'A', sk: String(i) }));
      for (const c of claves) await dynamo.mesa.escribir([{ poner: { ...c, ver: 1 } }]);
      dynamo.pedidos.length = 0;
      const r = await dynamo.mesa.leerVarios(claves);
      assert.deepEqual(r.map((x) => x.sk).sort(), ['0', '1', '2', '3', '4']);
      assert.ok(r.every((x) => x.ver === 1));
      assert.deepEqual(dynamo.pedidos.map((p) => p.entrada.RequestItems[TABLA].Keys.length), [5, 2]);
    });
  });
});
