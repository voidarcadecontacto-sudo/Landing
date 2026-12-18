// Prueba la entrada de la API en AWS (infra/lambda.mjs) sin conectarse a nada.
// La tabla de DynamoDB (infra/dynamo.mjs) se cambia por la tabla en memoria, con fallos a pedido.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, describe, test } from 'node:test';
import { Conflicto, MesaMemoria } from '../api/mesa.js';

const SECRETO = 'secreto-de-prueba-de-32-caracteres';
Object.assign(process.env, {
  DB_TABLA: 'pase', ORIGEN_SECRETO: SECRETO, SETUP_KEY: 'clave-de-prueba',
  PROGRAM_START: '2026-12-03', PROGRAM_END: '2027-01-12',
});

// ── Tabla simulada: anota cada operación y puede fallar a pedido ──
const tabla = { mesa: new MesaMemoria(), pedidos: [], fallo: null };
const errorAws = (name) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode: 500 } });
const simulada = new Proxy({}, {
  get: (_, metodo) => async (...args) => {
    tabla.pedidos.push(metodo);
    tabla.fallo?.(metodo);
    return tabla.mesa[metodo](...args);
  },
});
globalThis.tablaSimulada = simulada;
const DYNAMO = 'export const crearMesaDynamo = () => globalThis.tablaSimulada;';
registerHooks({
  resolve: (nombre, contexto, seguir) =>
    nombre === './dynamo.mjs' && contexto.parentURL?.endsWith('/infra/lambda.mjs')
      ? { url: `data:text/javascript,${encodeURIComponent(DYNAMO)}`, shortCircuit: true }
      : seguir(nombre, contexto),
});
const { handler } = await import('../infra/lambda.mjs');

/** Una petición como la manda API Gateway (HTTP API, payload 2.0). */
function pedir(method, rawPath, { headers = {}, body, cuerpo /* ya en base64 */ } = {}) {
  return handler({
    rawPath, rawQueryString: '', body: cuerpo ?? (body && JSON.stringify(body)), isBase64Encoded: Boolean(cuerpo),
    headers: { 'x-origen-secreto': SECRETO, 'x-ip-visitante': '203.0.113.7', ...(body && { 'content-type': 'application/json' }), ...headers },
    requestContext: { http: { method } },
  });
}

describe('infra/lambda.mjs', () => {
  beforeEach(() => { tabla.pedidos = []; tabla.fallo = null; });

  test('sin el secreto de CloudFront no pasa nada, ni siquiera se lee la base', async () => {
    for (const valor of [undefined, '', 'otro', `${SECRETO}x`, SECRETO.replace(/.$/, 'X')]) {
      for (const [metodo, ruta] of [['GET', '/api/pase/programa'], ['OPTIONS', '/api/pase/consulta'], ['POST', '/api/evento']]) {
        const r = await pedir(metodo, ruta, { headers: { 'x-origen-secreto': valor } });
        assert.equal(r.statusCode, 401, `${metodo} ${ruta} con ${valor}`);
        assert.equal(typeof JSON.parse(r.body).error, 'string');
      }
    }
    assert.deepEqual(tabla.pedidos, []);
  });

  test('las consultas públicas solo leen; nada se escribe sin necesidad', async () => {
    const r = await pedir('GET', '/api/pase/programa');
    assert.equal(r.statusCode, 200);
    assert.equal(JSON.parse(r.body).start, '2026-12-03');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.deepEqual(tabla.pedidos, [], 'el programa sale de la configuración');
    assert.equal((await pedir('GET', '/api/pase/ranking')).statusCode, 200);
    assert.ok(!tabla.pedidos.includes('escribir'));
  });

  test('CORS: solo /api/pase/* y solo para los dominios propios', async () => {
    const permitido = async (origin, ruta) =>
      (await pedir('GET', ruta, { headers: { origin } })).headers['access-control-allow-origin'];
    for (const o of ['https://voidarcadecy.com', 'https://www.voidarcadecy.com']) {
      assert.equal(await permitido(o, '/api/pase/programa'), o);
      assert.equal(await permitido(o, '/api/staff/me'), undefined);
      assert.equal(await permitido(o, '/api/evento'), undefined);
    }
    for (const o of ['https://voidarcadecy.com.malo.co', 'http://voidarcadecy.com', 'null']) {
      assert.equal(await permitido(o, '/api/pase/programa'), undefined);
    }
  });

  test('OPTIONS responde 204 sin abrir la base y nunca autoriza cookies', async () => {
    const origin = 'https://voidarcadecy.com';
    const publica = await pedir('OPTIONS', '/api/pase/consulta', { headers: { origin } });
    assert.equal(publica.statusCode, 204);
    assert.equal(publica.headers['access-control-allow-origin'], origin);
    assert.equal(publica.headers['access-control-allow-credentials'], undefined);
    assert.deepEqual((await pedir('OPTIONS', '/api/staff/login', { headers: { origin } })).headers, {});
    assert.deepEqual(tabla.pedidos, []);
  });

  test('un 403 de la API sale como 422, con su mensaje', async () => {
    const r = await pedir('POST', '/api/staff/setup', { body: { setupKey: 'mala', name: 'Ana', initials: 'AN', pin: '482915' } });
    assert.equal(r.statusCode, 422);
    assert.match(JSON.parse(r.body).error, /clave/);
  });

  test('si DynamoDB falla responde un error sin detalles y luego se recupera', async (t) => {
    const registro = t.mock.method(console, 'error', () => {});
    tabla.fallo = () => { throw errorAws('InternalServerError'); };
    const r = await pedir('GET', '/api/pase/ranking');
    assert.equal(r.statusCode, 500);
    assert.equal(typeof JSON.parse(r.body).error, 'string');
    assert.ok(!r.body.includes('InternalServerError'), 'el detalle del error no sale al público');
    assert.equal(registro.mock.callCount(), 1);
    tabla.fallo = null;
    assert.equal((await pedir('GET', '/api/pase/ranking')).statusCode, 200);
  });

  // Lo que manda sendBeacon desde la página publicada, ya pasado por la función Ip de CloudFront.
  const DESDE_LA_PAGINA = { origin: 'https://voidarcadecy.com', 'x-host-visitante': 'voidarcadecy.com' };
  const clic = (body, headers = {}) => pedir('POST', '/api/evento', { body, headers: { ...DESDE_LA_PAGINA, ...headers } });

  test('/api/evento cuenta los tipos de la lista con una línea JSON y sin abrir la base', async (t) => {
    const registro = t.mock.method(console, 'log', () => {});
    const tipos = ['whatsapp', 'llamar', 'llegar', 'reserva', 'resena', 'pase', 'instagram', 'tiktok', 'facebook'];
    for (const tipo of tipos) {
      const r = await clic({ tipo });
      assert.equal(r.statusCode, 204);
      assert.equal(r.body, '');
      assert.equal(r.headers['cache-control'], 'no-store');
    }
    // API Gateway puede mandar el cuerpo en base64.
    const enBase64 = await pedir('POST', '/api/evento', {
      body: {}, cuerpo: Buffer.from('{"tipo":"pase"}').toString('base64'), headers: DESDE_LA_PAGINA,
    });
    assert.equal(enBase64.statusCode, 204);
    assert.deepEqual(registro.mock.calls.map((c) => JSON.parse(c.arguments[0])), [...tipos, 'pase'].map((tipo) => ({ evento: 'clic', tipo })));
    assert.deepEqual(tabla.pedidos, []);
  });

  test('/api/evento rechaza lo demás y no lo escribe en el registro', async (t) => {
    const registro = t.mock.method(console, 'log', () => {});
    const malos = [{ tipo: 'otro' }, { tipo: ['pase'] }, {}, null, 'pase', { tipo: 'pase', relleno: 'x'.repeat(200) }];
    for (const body of malos) {
      const r = await clic(body, { 'content-type': 'application/json' });
      assert.equal(r.statusCode, 400, JSON.stringify(body));
    }
    // Lo que puede mandar un formulario: no es JSON declarado.
    assert.equal((await clic({ tipo: 'pase' }, { 'content-type': 'text/plain' })).statusCode, 400);
    assert.equal((await pedir('GET', '/api/evento')).statusCode, 405);
    assert.equal(registro.mock.callCount(), 0);
    assert.deepEqual(tabla.pedidos, []);
  });

  test('/api/evento solo cuenta los clics que vienen de la página', async (t) => {
    const registro = t.mock.method(console, 'log', () => {});
    const cuenta = async (headers) => {
      const r = await pedir('POST', '/api/evento', { body: { tipo: 'whatsapp' }, headers });
      return r.statusCode;
    };
    // El dominio y su www, aunque la función Ip no hubiera puesto la dirección.
    assert.equal(await cuenta({ origin: 'https://voidarcadecy.com' }), 204);
    assert.equal(await cuenta({ origin: 'https://www.voidarcadecy.com', 'x-host-visitante': 'www.voidarcadecy.com' }), 204);
    // Prueba (sin dominio): la página y la API comparten la dirección de CloudFront.
    assert.equal(await cuenta({ origin: 'https://d1prueba.cloudfront.net', 'x-host-visitante': 'd1prueba.cloudfront.net' }), 204);
    // Sin Origin, vale el sitio de Referer.
    assert.equal(await cuenta({ referer: 'https://voidarcadecy.com/enlaces/?utm_source=instagram' }), 204);
    assert.equal(registro.mock.callCount(), 4);

    // Otro sitio, o nada que diga de dónde viene: no se cuenta y no queda en el registro.
    const ajenos = [
      {},
      { origin: 'https://otro.co', 'x-host-visitante': 'voidarcadecy.com' },
      { origin: 'https://voidarcadecy.com.malo.co' },
      { origin: 'http://voidarcadecy.com' },
      { origin: 'null', referer: 'https://voidarcadecy.com/' },
      { origin: 'https://d1prueba.cloudfront.net', 'x-host-visitante': 'voidarcadecy.com' },
      { referer: 'https://otro.co/?voidarcadecy.com' },
      { referer: 'no es una dirección' },
    ];
    for (const headers of ajenos) assert.equal(await cuenta(headers), 422, JSON.stringify(headers));
    assert.equal(registro.mock.callCount(), 4);
    assert.deepEqual(tabla.pedidos, []);
  });

  test('cada borrado deja una línea en el registro, sin datos personales y solo si quedó guardado', async (t) => {
    const registro = t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'error', () => {});
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T20:00:00Z') });
    let cookie;
    const panel = async (method, ruta, body = {}) => {
      const r = await pedir(method, `/api/staff/${ruta}`, { body, headers: cookie && { cookie } });
      if (r.cookies?.length) cookie = r.cookies.map((c) => c.split(';')[0]).join('; ');
      return { estado: r.statusCode, ...JSON.parse(r.body) };
    };
    const lineas = () => {
      const l = registro.mock.calls.map((c) => JSON.parse(c.arguments[0]));
      registro.mock.resetCalls();
      return l;
    };
    const fallarEscritura = (veces, error) => { tabla.fallo = (m) => { if (m === 'escribir' && veces-- > 0) throw error; }; };

    const { staff } = await panel('POST', 'setup', { setupKey: 'clave-de-prueba', name: 'Ana', initials: 'AN', pin: '482915' });
    const alta = async (n) => (await panel('POST', 'jugadores', { name: `Secreto ${n}`, phone: `300000000${n}`, consent: true })).player;
    const borrar = ({ id, code }) => panel('POST', `jugadores/${id}/borrar`, { confirm: code });
    const historia = await panel('POST', 'historias', { ig: '@secreto.ig', station: 'PC 1', paidHourConfirmed: true, consent: true });
    const [uno, dos] = [await alta(1), await alta(2)];
    const base = { evento: 'borrado', fecha: '2026-12-10T20:00:00.000Z', empleado: staff.id };

    // Código de otro, o DynamoDB caído: no se borró nada y no queda línea.
    assert.equal((await borrar({ ...uno, code: dos.code })).estado, 400);
    fallarEscritura(1, errorAws('InternalServerError'));
    assert.equal((await borrar(uno)).estado, 500);
    tabla.fallo = null;
    assert.equal((await panel('GET', `jugadores/${uno.id}`)).estado, 200, 'sigue ahí');
    assert.deepEqual(lineas(), []);

    // Otra caja escribió primero dos veces: se repite con datos nuevos y la línea sale una vez.
    fallarEscritura(2, new Conflicto([0]));
    tabla.pedidos = [];
    assert.equal((await borrar(uno)).estado, 200);
    assert.equal(tabla.pedidos.filter((p) => p === 'escribir').length, 3);
    assert.deepEqual(lineas(), [{ ...base, tipo: 'jugador', codigo: uno.code }]);
    assert.equal((await borrar(uno)).estado, 404);

    assert.equal((await borrar(dos)).estado, 200);
    assert.deepEqual(lineas(), [{ ...base, tipo: 'jugador', codigo: dos.code }]);

    assert.equal((await panel('POST', `historias/${historia.story.id}/borrar-cuenta`)).estado, 200);
    assert.deepEqual(lineas(), [{ ...base, tipo: 'historia', id: historia.story.id }]);
    assert.equal((await panel('POST', `historias/${historia.story.id}/borrar-cuenta`)).estado, 200);
    assert.deepEqual(lineas(), [], 'ya estaba borrada');

    assert.equal((await panel('POST', 'datos/borrar', { confirm: 'BORRAR TODO' })).estado, 409, 'en temporada');
    await alta(3);
    t.mock.timers.setTime(new Date('2027-01-20T20:00:00Z').getTime());
    await panel('POST', 'login', { initials: 'AN', pin: '482915' });
    const tarde = await panel('POST', 'jugadores', { name: 'Secreto 4', phone: '3000000004', consent: true });
    assert.equal(tarde.estado, 409, 'después de la temporada no se registran jugadores');
    assert.match(tarde.error, /terminó el 12 de enero de 2027/);
    assert.equal((await panel('POST', 'datos/borrar', { confirm: 'BORRAR TODO' })).jugadores, 1);
    assert.deepEqual(lineas(), [{ ...base, fecha: '2027-01-20T20:00:00.000Z', tipo: 'temporada' }]);
    assert.equal((await panel('POST', 'datos/borrar', { confirm: 'BORRAR TODO' })).jugadores, 0);
    assert.deepEqual(lineas(), [], 'no había nada que borrar');
  });
});
