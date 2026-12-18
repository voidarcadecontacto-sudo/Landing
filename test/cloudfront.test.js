// Prueba las funciones de CloudFront de infra/web.yaml (Rutas e Ip) tal como están escritas ahí.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { crearRutas, funcionDe } from '../infra/cloudfront.mjs';

const url = (ruta) => new URL(ruta, 'https://voidarcadecy.com');

describe('función Rutas (CloudFront)', () => {
  const rutas = crearRutas();
  const conDominio = crearRutas('voidarcadecy.com');

  test('/links lleva a /enlaces/ sin perder la campaña', () => {
    const bio = '?utm_source=instagram&utm_medium=bio';
    for (const r of [rutas, conDominio]) {
      assert.deepEqual(r(url(`/links${bio}`), 'voidarcadecy.com'), { estado: 302, redirige: `/enlaces/${bio}` });
      assert.deepEqual(r(url(`/links/${bio}`), 'voidarcadecy.com'), { estado: 302, redirige: `/enlaces/${bio}` });
      assert.deepEqual(r(url('/links'), 'voidarcadecy.com'), { estado: 302, redirige: '/enlaces/' });
    }
    // Desde www: primero /links -> /enlaces/ y luego al dominio, con la campaña todo el camino.
    const paso = conDominio(url(`/links${bio}`), 'www.voidarcadecy.com');
    assert.equal(paso.redirige, `/enlaces/${bio}`);
    assert.deepEqual(conDominio(url(paso.redirige), 'www.voidarcadecy.com'), {
      estado: 301, redirige: `https://voidarcadecy.com/enlaces/${bio}`,
    });
    assert.deepEqual(conDominio(url(`/enlaces/${bio}`), 'voidarcadecy.com'), { archivo: '/enlaces/index.html' });
  });

  test('los PDF viejos conservan la consulta, antes del ancla', () => {
    assert.deepEqual(rutas(url('/docs/menu-completo.pdf?utm_source=qr')), { estado: 301, redirige: '/?utm_source=qr#menu' });
    assert.deepEqual(rutas(url('/docs/menu-juegos.pdf')), { estado: 301, redirige: '/#tarifas' });
    assert.deepEqual(rutas(url('/docs/fiestas-eventos.pdf?utm_source=qr')), { estado: 301, redirige: '/fiestas/?utm_source=qr' });
  });

  test('carpetas sin barra y dominio oficial, con la consulta', () => {
    assert.deepEqual(rutas(url('/pase?q=V-0001')), { estado: 301, redirige: '/pase/?q=V-0001' });
    assert.deepEqual(rutas(url('/menu/')), { archivo: '/menu/index.html' });
    assert.deepEqual(conDominio(url('/?utm_source=x'), 'd123.cloudfront.net'), { estado: 301, redirige: 'https://voidarcadecy.com/?utm_source=x' });
  });
});

describe('función Ip (CloudFront)', () => {
  const ip = funcionDe('Ip');
  const pasar = (headers) => ip({ viewer: { ip: '203.0.113.7' }, request: { headers } }).headers;

  test('manda la IP y la dirección del visitante, encima de lo que él mande', () => {
    const h = pasar({
      host: { value: 'voidarcadecy.com' },
      'x-ip-visitante': { value: '1.1.1.1' },
      'x-host-visitante': { value: 'otro.co' },
    });
    assert.equal(h['x-ip-visitante'].value, '203.0.113.7');
    assert.equal(h['x-host-visitante'].value, 'voidarcadecy.com');
  });

  test('sin host no deja pasar una dirección inventada', () => {
    const h = pasar({ 'x-host-visitante': { value: 'otro.co' } });
    assert.equal(h['x-host-visitante'], undefined);
    assert.equal(h['x-ip-visitante'].value, '203.0.113.7');
  });
});
