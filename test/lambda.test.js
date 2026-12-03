// Prueba la entrada de la API en AWS (infra/lambda.mjs) sin conectarse a nada.
// @aws-sdk ya viene en la Lambda y no se instala aquí: se cambia por un S3 simulado en memoria.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';

const SECRETO = 'secreto-de-prueba-de-32-caracteres';
const carpeta = mkdtempSync(join(tmpdir(), 'void-lambda-'));
Object.assign(process.env, {
  TMPDIR: carpeta, DB_BUCKET: 'base', ORIGEN_SECRETO: SECRETO, SETUP_KEY: 'clave-de-prueba',
  PROGRAM_START: '2026-12-03', PROGRAM_END: '2027-01-12',
});
after(() => rmSync(carpeta, { recursive: true, force: true }));

// ── S3 simulado: un solo archivo, con las mismas reglas de If-Match ──
const s3 = { objeto: null, version: 0, pedidos: [], fallo: null, respuestaPerdida: null };
const errorS3 = (name, httpStatusCode) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode } });
globalThis.s3Simulado = async ({ tipo, entrada }) => {
  s3.pedidos.push(tipo);
  if (s3.fallo) s3.fallo(tipo);
  if (tipo === 'Get') {
    if (!s3.objeto) throw errorS3('NoSuchKey', 404);
    if (entrada.IfNoneMatch === s3.objeto.ETag) throw errorS3('304', 304);
    return { ...s3.objeto, Body: { transformToByteArray: async () => s3.objeto.datos } };
  }
  const calza = s3.objeto ? entrada.IfMatch === s3.objeto.ETag : entrada.IfNoneMatch === '*';
  if (!calza) throw errorS3('PreconditionFailed', 412);
  s3.objeto = { ETag: `"${++s3.version}"`, Metadata: entrada.Metadata, datos: entrada.Body };
  s3.respuestaPerdida?.();
  return { ETag: s3.objeto.ETag };
};
const SDK = `
  export class S3Client { send(c) { return globalThis.s3Simulado(c); } }
  export class GetObjectCommand { tipo = 'Get'; constructor(e) { this.entrada = e; } }
  export class PutObjectCommand { tipo = 'Put'; constructor(e) { this.entrada = e; } }`;
registerHooks({
  resolve: (nombre, contexto, seguir) =>
    nombre === '@aws-sdk/client-s3'
      ? { url: `data:text/javascript,${encodeURIComponent(SDK)}`, shortCircuit: true }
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
  beforeEach(() => { s3.pedidos = []; s3.fallo = null; s3.respuestaPerdida = null; });

  test('sin el secreto de CloudFront no pasa nada, ni siquiera se lee la base', async () => {
    for (const valor of [undefined, '', 'otro', `${SECRETO}x`, SECRETO.replace(/.$/, 'X')]) {
      for (const [metodo, ruta] of [['GET', '/api/pase/programa'], ['OPTIONS', '/api/pase/consulta'], ['POST', '/api/evento']]) {
        const r = await pedir(metodo, ruta, { headers: { 'x-origen-secreto': valor } });
        assert.equal(r.statusCode, 401, `${metodo} ${ruta} con ${valor}`);
        assert.equal(typeof JSON.parse(r.body).error, 'string');
      }
    }
    assert.deepEqual(s3.pedidos, []);
  });

  test('la primera petición crea la base; las siguientes no la vuelven a subir', async () => {
    const r = await pedir('GET', '/api/pase/programa');
    assert.equal(r.statusCode, 200);
    assert.equal(JSON.parse(r.body).start, '2026-12-03');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.deepEqual(s3.pedidos, ['Get', 'Put']);
    s3.pedidos = [];
    assert.equal((await pedir('GET', '/api/pase/programa')).statusCode, 200);
    assert.deepEqual(s3.pedidos, ['Get']);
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
    assert.deepEqual(s3.pedidos, []);
  });

  test('un 403 de la API sale como 422, con su mensaje', async () => {
    const r = await pedir('POST', '/api/staff/setup', { body: { setupKey: 'mala', name: 'Ana', initials: 'AN', pin: '482915' } });
    assert.equal(r.statusCode, 422);
    assert.match(JSON.parse(r.body).error, /clave/);
  });

  test('si S3 falla responde 503 y luego se recupera', async (t) => {
    const registro = t.mock.method(console, 'error', () => {});
    s3.fallo = () => { throw errorS3('InternalError', 500); };
    const r = await pedir('GET', '/api/pase/programa');
    assert.equal(r.statusCode, 503);
    assert.equal(typeof JSON.parse(r.body).error, 'string');
    assert.ok(!r.body.includes('InternalError'), 'el detalle del error no sale al público');
    assert.equal(registro.mock.callCount(), 1);
    s3.fallo = null;
    assert.equal((await pedir('GET', '/api/pase/programa')).statusCode, 200);
  });

  test('/api/evento cuenta los tipos de la lista con una línea JSON y sin abrir la base', async (t) => {
    const registro = t.mock.method(console, 'log', () => {});
    const tipos = ['whatsapp', 'reserva', 'llamar', 'llegar', 'pase'];
    for (const tipo of tipos) {
      const r = await pedir('POST', '/api/evento', { body: { tipo } });
      assert.equal(r.statusCode, 204);
      assert.equal(r.body, '');
      assert.equal(r.headers['cache-control'], 'no-store');
    }
    // API Gateway puede mandar el cuerpo en base64.
    const enBase64 = await pedir('POST', '/api/evento', {
      body: {}, cuerpo: Buffer.from('{"tipo":"pase"}').toString('base64'),
    });
    assert.equal(enBase64.statusCode, 204);
    assert.deepEqual(registro.mock.calls.map((c) => JSON.parse(c.arguments[0])), [...tipos, 'pase'].map((tipo) => ({ evento: 'clic', tipo })));
    assert.deepEqual(s3.pedidos, []);
  });

  test('/api/evento rechaza lo demás y no lo escribe en el registro', async (t) => {
    const registro = t.mock.method(console, 'log', () => {});
    const malos = [{ tipo: 'otro' }, { tipo: ['pase'] }, {}, null, 'pase', { tipo: 'pase', relleno: 'x'.repeat(200) }];
    for (const body of malos) {
      const r = await pedir('POST', '/api/evento', { body, headers: { 'content-type': 'application/json' } });
      assert.equal(r.statusCode, 400, JSON.stringify(body));
    }
    // Lo que puede mandar un formulario de otro sitio: no es JSON declarado.
    assert.equal((await pedir('POST', '/api/evento', { body: { tipo: 'pase' }, headers: { 'content-type': 'text/plain' } })).statusCode, 400);
    assert.equal((await pedir('GET', '/api/evento')).statusCode, 405);
    assert.equal(registro.mock.callCount(), 0);
    assert.deepEqual(s3.pedidos, []);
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
    const fallarPut = (veces, error) => { s3.fallo = (tipo) => { if (tipo === 'Put' && veces-- > 0) throw error; }; };

    const { staff } = await panel('POST', 'setup', { setupKey: 'clave-de-prueba', name: 'Ana', initials: 'AN', pin: '482915' });
    const alta = async (n) => (await panel('POST', 'jugadores', { name: `Secreto ${n}`, phone: `300000000${n}`, consent: true })).player;
    const borrar = ({ id, code }) => panel('POST', `jugadores/${id}/borrar`, { confirm: code });
    const historia = await panel('POST', 'historias', { ig: '@secreto.ig', station: 'PC 1', paidHourConfirmed: true, consent: true });
    const [uno, dos] = [await alta(1), await alta(2)];
    const base = { evento: 'borrado', fecha: '2026-12-10T20:00:00.000Z', empleado: staff.id };

    // Código de otro, o S3 caído: no se borró nada.
    assert.equal((await borrar({ ...uno, code: dos.code })).estado, 400);
    fallarPut(1, errorS3('InternalError', 500));
    assert.equal((await borrar(uno)).estado, 503);
    s3.fallo = null;
    assert.equal((await panel('GET', `jugadores/${uno.id}`)).estado, 200, 'sigue ahí');
    assert.deepEqual(lineas(), []);

    // Otra caja escribió primero dos veces: la petición se repite, la línea sale una vez.
    fallarPut(2, errorS3('PreconditionFailed', 412));
    s3.pedidos = [];
    assert.equal((await borrar(uno)).estado, 200);
    assert.equal(s3.pedidos.filter((p) => p === 'Put').length, 3);
    assert.deepEqual(lineas(), [{ ...base, tipo: 'jugador', codigo: uno.code }]);

    // La subida quedó, pero se perdió la respuesta: el borrado sí ocurrió.
    s3.respuestaPerdida = () => { throw errorS3('TimeoutError', 500); };
    assert.equal((await borrar(dos)).estado, 200);
    s3.respuestaPerdida = null;
    assert.deepEqual(lineas(), [{ ...base, tipo: 'jugador', codigo: dos.code }]);
    assert.equal((await borrar(dos)).estado, 404);

    assert.equal((await panel('POST', `historias/${historia.story.id}/borrar-cuenta`)).estado, 200);
    assert.deepEqual(lineas(), [{ ...base, tipo: 'historia', id: historia.story.id }]);
    assert.equal((await panel('POST', `historias/${historia.story.id}/borrar-cuenta`)).estado, 200);
    assert.deepEqual(lineas(), [], 'ya estaba borrada');

    assert.equal((await panel('POST', 'datos/borrar', { confirm: 'BORRAR TODO' })).estado, 409, 'en temporada');
    t.mock.timers.setTime(new Date('2027-01-20T20:00:00Z').getTime());
    await panel('POST', 'login', { initials: 'AN', pin: '482915' });
    await alta(3);
    assert.equal((await panel('POST', 'datos/borrar', { confirm: 'BORRAR TODO' })).jugadores, 1);
    assert.deepEqual(lineas(), [{ ...base, fecha: '2027-01-20T20:00:00.000Z', tipo: 'temporada' }]);
    assert.equal((await panel('POST', 'datos/borrar', { confirm: 'BORRAR TODO' })).jugadores, 0);
    assert.deepEqual(lineas(), [], 'no había nada que borrar');
  });
});
