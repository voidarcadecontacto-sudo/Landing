// Pruebas de la lógica pura del Pase VOID. Correr con: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  aliasPublico,
  claveIniciales,
  clasificarConsulta,
  claveEstacion,
  contarSellos,
  enTemporada,
  esFechaValida,
  estadoHistoria,
  estadoPremios,
  estadoTarjeta,
  evaluarAnulacion,
  evaluarCanje,
  evaluarHistoria,
  evaluarSellos,
  fechaBogota,
  fechaLarga,
  inicioDiaBogotaUtc,
  inicioVigencia,
  lunesDe,
  mensajeFueraDeTemporada,
  nombreCorto,
  normalizarCodigo,
  normalizarEstacion,
  normalizarIg,
  normalizarIniciales,
  normalizarTelefono,
  ordenarRanking,
  parsearAhora,
  pinNuevoValido,
  pinValido,
  porcentaje,
  promedio,
  resolverAhora,
  semanaDe,
  sumarDias,
  vencimientoHoraHistoria,
  vencimientoTarjeta,
  vistaTarjeta,
} from '../api/reglas.js';
import { hashPin, redDeIp } from '../api/auth.js';
import { K } from '../api/db.js';
import { MesaMemoria } from '../api/mesa.js';
import worker from '../api/worker.js';

describe('fechas en Bogotá', () => {
  test('el día cambia a las 7 p. m. UTC−5 = 00:00 UTC', () => {
    // 18:59 en Bogotá del 5 dic = 23:59 UTC → sigue siendo 5 dic
    assert.equal(fechaBogota(new Date('2026-12-05T23:59:59Z')), '2026-12-05');
    // 7 p. m. hora Bogotá = 00:00 UTC del 6: en Bogotá sigue siendo 5 dic
    assert.equal(fechaBogota(new Date('2026-12-06T00:00:00Z')), '2026-12-05');
    // Medianoche en Bogotá = 05:00 UTC
    assert.equal(fechaBogota(new Date('2026-12-06T04:59:59Z')), '2026-12-05');
    assert.equal(fechaBogota(new Date('2026-12-06T05:00:00Z')), '2026-12-06');
  });

  test('inicio del día en Bogotá en UTC', () => {
    assert.equal(inicioDiaBogotaUtc('2026-12-01'), '2026-12-01T05:00:00.000Z');
  });

  test('sumarDias cruza meses y años', () => {
    assert.equal(sumarDias('2026-12-31', 1), '2027-01-01');
    assert.equal(sumarDias('2027-03-01', -1), '2027-02-28');
    assert.equal(sumarDias('2026-12-10', -10), '2026-11-30');
  });

  test('semana lunes–domingo', () => {
    assert.equal(lunesDe('2026-12-07'), '2026-12-07'); // lunes
    assert.equal(lunesDe('2026-12-13'), '2026-12-07'); // domingo
    assert.equal(lunesDe('2026-12-14'), '2026-12-14');
  });

  test('semana que cruza el año 2026 → 2027', () => {
    // 1 ene 2027 es viernes: su semana empieza el lunes 28 dic 2026
    assert.equal(lunesDe('2027-01-01'), '2026-12-28');
    assert.equal(lunesDe('2027-01-03'), '2026-12-28');
    assert.equal(lunesDe('2027-01-04'), '2027-01-04');
    assert.deepEqual(semanaDe('2026-12-31'), { desde: '2026-12-28', hasta: '2027-01-03' });
  });

  test('fechas válidas', () => {
    assert.ok(esFechaValida('2026-12-01'));
    assert.ok(!esFechaValida('2026-02-30'));
    assert.ok(!esFechaValida('2026-12-1'));
    assert.ok(!esFechaValida(null));
  });

  test('fecha larga en español', () => {
    assert.equal(fechaLarga('2026-12-01'), '1 de diciembre de 2026');
    assert.equal(fechaLarga('2027-01-10'), '10 de enero de 2027');
  });
});

describe('DEV_NOW', () => {
  test('sin DEV_NOW se usa el reloj real y se ignora la cabecera', () => {
    const real = new Date('2026-11-27T15:00:00Z');
    assert.equal(resolverAhora(undefined, '2030-01-01', real), real);
    assert.equal(resolverAhora('', '2030-01-01', real), real);
  });

  test('con DEV_NOW se usa ese valor o la cabecera', () => {
    assert.equal(resolverAhora('2026-12-05', null).toISOString(), '2026-12-05T17:00:00.000Z');
    assert.equal(resolverAhora('2026-12-05', '2026-12-20T10:00').toISOString(), '2026-12-20T15:00:00.000Z');
    assert.equal(resolverAhora('basura', null), null);
  });

  test('formatos aceptados', () => {
    assert.equal(parsearAhora('2026-12-05').toISOString(), '2026-12-05T17:00:00.000Z'); // mediodía Bogotá
    assert.equal(parsearAhora('2026-12-05T19:30').toISOString(), '2026-12-06T00:30:00.000Z');
    assert.equal(parsearAhora('2026-12-05T19:30:00Z').toISOString(), '2026-12-05T19:30:00.000Z');
    assert.equal(parsearAhora('2026-02-30'), null);
    assert.equal(parsearAhora(''), null);
  });
});

describe('temporada', () => {
  test('inclusive en ambos extremos', () => {
    assert.ok(!enTemporada('2026-11-30', '2026-12-01', '2027-01-10'));
    assert.ok(enTemporada('2026-12-01', '2026-12-01', '2027-01-10'));
    assert.ok(enTemporada('2027-01-10', '2026-12-01', '2027-01-10'));
    assert.ok(!enTemporada('2027-01-11', '2026-12-01', '2027-01-10'));
  });

  test('mensajes fuera de temporada', () => {
    assert.match(mensajeFueraDeTemporada('2026-11-27', '2026-12-01', '2027-01-10'), /arranca el 1 de diciembre de 2026/);
    assert.match(mensajeFueraDeTemporada('2027-01-11', '2026-12-01', '2027-01-10'), /terminó el 10 de enero de 2027/);
  });
});

describe('normalización', () => {
  test('teléfonos colombianos', () => {
    assert.equal(normalizarTelefono('+57 310 342 0856'), '573103420856');
    assert.equal(normalizarTelefono('310 342 0856'), '573103420856');
    assert.equal(normalizarTelefono('573103420856'), '573103420856');
    assert.equal(normalizarTelefono('3103420856'), '573103420856');
    assert.equal(normalizarTelefono('(310) 342-0856'), '573103420856');
    assert.equal(normalizarTelefono('0057 3103420856'), '573103420856');
    assert.equal(normalizarTelefono('601 234 5678'), '576012345678'); // fijo
    assert.equal(normalizarTelefono('342 0856'), null);
    assert.equal(normalizarTelefono('1103420856'), null);
    assert.equal(normalizarTelefono(''), null);
    assert.equal(normalizarTelefono(null), null);
  });

  test('instagram', () => {
    assert.equal(normalizarIg('@VoidArcadeCY'), 'voidarcadecy');
    assert.equal(normalizarIg('  @@david.ruiz_ '), 'david.ruiz_');
    assert.equal(normalizarIg('https://www.instagram.com/voidarcadecy/'), 'voidarcadecy');
    assert.equal(normalizarIg('instagram.com/voidarcadecy?igsh=abc'), 'voidarcadecy');
    assert.equal(normalizarIg('con espacio'), null);
    assert.equal(normalizarIg('@'), null);
    assert.equal(normalizarIg('a'.repeat(31)), null);
  });

  test('código de jugador', () => {
    assert.equal(normalizarCodigo('V-0012'), 'V-0012');
    assert.equal(normalizarCodigo('v-12'), 'V-0012');
    assert.equal(normalizarCodigo('v0012'), 'V-0012');
    assert.equal(normalizarCodigo('V 7'), 'V-0007');
    assert.equal(normalizarCodigo('V-12345'), 'V-12345');
    assert.equal(normalizarCodigo('V-0000'), null);
    assert.equal(normalizarCodigo('X-0012'), null);
  });

  test('clasificar la consulta pública', () => {
    assert.deepEqual(clasificarConsulta('+57 310 342 0856'), { tipo: 'telefono', valor: '573103420856' });
    assert.deepEqual(clasificarConsulta('310 342 0856'), { tipo: 'telefono', valor: '573103420856' });
    assert.deepEqual(clasificarConsulta('573103420856'), { tipo: 'telefono', valor: '573103420856' });
    assert.deepEqual(clasificarConsulta('@VoidArcadeCY'), { tipo: 'ig', valor: 'voidarcadecy' });
    assert.deepEqual(clasificarConsulta('voidarcadecy'), { tipo: 'ig', valor: 'voidarcadecy' });
    assert.deepEqual(clasificarConsulta('v-12'), { tipo: 'codigo', valor: 'V-0012' });
    assert.deepEqual(clasificarConsulta('12345'), { tipo: 'telefono', valor: null });
    assert.equal(clasificarConsulta('   '), null);
  });

  test('estación, iniciales y PIN', () => {
    assert.equal(normalizarEstacion('  ps5   1 '), 'PS5 1');
    assert.equal(normalizarEstacion(''), null);
    assert.equal(normalizarIniciales('dr'), 'DR');
    assert.equal(normalizarIniciales('d.r'), null);
    for (const raro of [{ toString: 1 }, ['DR'], 7, undefined]) assert.equal(normalizarIniciales(raro), null);
    assert.ok(pinValido('1234'));
    assert.ok(pinValido('12345678'));
    assert.ok(!pinValido('123'));
    assert.ok(!pinValido('123456789'));
    assert.ok(!pinValido('12a4'));
    assert.ok(!pinValido(1234));
    // Para comparar, "áp", "Ap" y "AP" son las mismas iniciales.
    assert.equal(claveIniciales(' áp '), 'AP');
    assert.equal(claveIniciales(null), null);
  });

  test('PIN nuevo: 6 a 8 dígitos y nada fácil de adivinar', () => {
    for (const pin of ['847305', '580274', '9071536', '40718293']) assert.ok(pinNuevoValido(pin), `${pin} debe servir`);
    for (const pin of [
      '1357', '123456789', '84730a', 847305, // formato
      '000000', '7777777', '123123', '121212', '12341234', // repetidos
      '123456', '654321', '345678', '890123', '13579135', '87654321', // secuencias y saltos iguales
      '112233', '99887766', '222333', '999888', '000001', '100000', '1111211', // grupos y un solo dígito distinto
      '147258', '159753', '123789', '789123', '258456', '963852', '951753', // líneas del teclado
      '246810', '123457', '112358', '314159', '14789632', // lista
      '031226', '150890', '900815', '081990', '199008', '15081990', '19900815', // fechas
    ]) assert.ok(!pinNuevoValido(pin), `${pin} no debe servir`);
  });

  test('clave de estación: la misma estación escrita distinto es la misma', () => {
    assert.equal(claveEstacion('PS5-1'), 'PS51');
    assert.equal(claveEstacion('ps5 1'), 'PS51');
    assert.equal(claveEstacion(' PS51 '), 'PS51');
    assert.equal(claveEstacion('Xbox Series S'), 'XBOXSERIESS');
    assert.equal(claveEstacion('Simulación'), 'SIMULACION');
    assert.equal(claveEstacion(' - '), null);
    assert.equal(normalizarEstacion('---'), null);
    assert.equal(normalizarEstacion('ps5-1'), 'PS5-1');
  });

  test('red de origen para el bloqueo: IPv4 completa, IPv6 por /64', () => {
    assert.equal(redDeIp('190.85.10.4'), '190.85.10.4');
    assert.equal(redDeIp('::ffff:190.85.10.4'), '190.85.10.4');
    assert.equal(redDeIp('2001:db8:1:1::1'), '2001:db8:1:1::/64');
    assert.equal(redDeIp('2001:db8:1:1::2'), '2001:db8:1:1::/64');
    assert.equal(redDeIp('2001:0db8:0001:0001:aaaa:bbbb:cccc:dddd'), '2001:db8:1:1::/64');
    assert.equal(redDeIp('2001:db8::5'), '2001:db8:0:0::/64');
    assert.notEqual(redDeIp('2001:db8:1:2::1'), redDeIp('2001:db8:1:1::1'));
    assert.equal(redDeIp(''), 'local');
  });
});

describe('alias público enmascarado', () => {
  test('con Instagram muestra solo 3 letras', () => {
    assert.equal(aliasPublico({ name: 'David Ruiz', ig: 'davidruiz', code: 'V-0001', is_minor: 0 }), '@dav***');
    assert.equal(aliasPublico({ name: 'Al', ig: 'al', code: 'V-0002', is_minor: 0 }), '@a***');
  });

  test('sin Instagram: nombre e inicial del apellido', () => {
    assert.equal(aliasPublico({ name: 'david ruiz pérez', ig: null, code: 'V-0003', is_minor: 0 }), 'David R.');
    assert.equal(nombreCorto('Valentina'), 'Valentina');
    assert.equal(nombreCorto('  '), 'Jugador');
  });

  test('menores: ni el nombre ni el código completo', () => {
    const alias = aliasPublico({ name: 'Tomás Gómez', ig: null, code: 'V-0012', is_minor: 1 });
    assert.equal(alias, 'Jugador V-00**');
    assert.ok(!alias.includes('Tom'));
  });
});

describe('tarjetas', () => {
  test('vencimiento a 30 días (inclusive)', () => {
    assert.equal(vencimientoTarjeta('2026-12-01'), '2026-12-31');
    assert.equal(vencimientoTarjeta('2026-12-15'), '2027-01-14');
    const t = { completed_at: null, expires_at: vencimientoTarjeta('2026-12-01') };
    assert.equal(estadoTarjeta(t, '2026-12-30'), 'activa');
    assert.equal(estadoTarjeta(t, '2026-12-31'), 'activa'); // día 30: aún sirve
    assert.equal(estadoTarjeta(t, '2027-01-01'), 'vencida'); // día 31
    assert.equal(estadoTarjeta({ ...t, completed_at: '2026-12-10T20:00:00Z' }, '2026-12-11'), 'completada');
  });

  test('el vencimiento nunca pasa del fin de temporada', () => {
    assert.equal(vencimientoTarjeta('2026-12-05', '2027-01-10'), '2027-01-04');
    assert.equal(vencimientoTarjeta('2026-12-28', '2027-01-10'), '2027-01-10');
    // Tarjeta vieja con expires_at después del cierre: vence con la temporada
    const t = { completed_at: null, expires_at: '2027-01-27' };
    assert.equal(estadoTarjeta(t, '2027-01-10', '2027-01-10'), 'activa');
    assert.equal(estadoTarjeta(t, '2027-01-11', '2027-01-10'), 'vencida');
  });

  test('después de la temporada no se ofrecen premios', () => {
    const card = { id: 9, seq: 1, issued_at: '2026-12-28T20:00:00.000Z', expires_at: '2027-01-27', completed_at: null };
    const sellos = [
      { kind: 'comida', visit_date: '2026-12-28' },
      { kind: 'comida', visit_date: '2026-12-28' },
      { kind: 'horas', visit_date: '2026-12-29' },
    ];
    const enTemp = vistaTarjeta(card, sellos, [], '2027-01-09', '2027-01-10');
    assert.equal(enTemp.status, 'activa');
    assert.equal(enTemp.expiresAt, '2027-01-10');
    assert.equal(enTemp.prize3, 'disponible');

    const despues = vistaTarjeta(card, sellos, [], '2027-01-12', '2027-01-10');
    assert.equal(despues.status, 'vencida');
    assert.equal(despues.expiresAt, '2027-01-10');
    assert.equal(despues.prize3, 'bloqueado');
    assert.match(despues.missing, /temporada del Pase VOID terminó el 10 de enero/);
    assert.ok(!/listo para reclamar|próximo sello/.test(despues.missing));

    const completada = vistaTarjeta({ ...card, completed_at: '2027-01-08T20:00:00Z' }, sellos, [{ tier: 5 }], '2027-01-12', '2027-01-10');
    assert.match(completada.missing, /Completaste esta tarjeta\. La temporada/);
  });

  test('inscripción antes de la temporada no pierde días', () => {
    assert.equal(inicioVigencia('2026-11-27', '2026-12-01'), '2026-12-01');
    assert.equal(inicioVigencia('2026-12-05', '2026-12-01'), '2026-12-05');
  });

  test('contar sellos ignora anulados', () => {
    const sellos = [
      { kind: 'horas' }, { kind: 'horas', voided_at: '2026-12-01T20:00:00Z' }, { kind: 'comida' },
    ];
    assert.deepEqual(contarSellos(sellos), { total: 2, horas: 1, comida: 1 });
  });

  test('estado de premios', () => {
    assert.deepEqual(estadoPremios({ estado: 'activa', total: 2, comida: 0 }), { prize3: 'bloqueado', prize5: 'bloqueado' });
    assert.deepEqual(estadoPremios({ estado: 'activa', total: 3, comida: 0 }), { prize3: 'disponible', prize5: 'bloqueado' });
    assert.deepEqual(estadoPremios({ estado: 'activa', total: 5, comida: 2, canjeado3: true }), { prize3: 'canjeado', prize5: 'disponible' });
    assert.deepEqual(estadoPremios({ estado: 'activa', total: 5, comida: 1 }), { prize3: 'disponible', prize5: 'bloqueado' });
    assert.deepEqual(estadoPremios({ estado: 'vencida', total: 4, comida: 1 }), { prize3: 'bloqueado', prize5: 'bloqueado' });
  });

  test('vista de tarjeta y texto de lo que falta', () => {
    const card = { id: 1, seq: 1, issued_at: '2026-12-01T15:00:00.000Z', expires_at: '2026-12-31', completed_at: null };
    const sellos = [
      { kind: 'horas', visit_date: '2026-12-01' },
      { kind: 'horas', visit_date: '2026-12-01' },
      { kind: 'horas', visit_date: '2026-12-02' },
    ];
    const v = vistaTarjeta(card, sellos, [], '2026-12-03');
    assert.equal(v.status, 'activa');
    assert.equal(v.total, 3);
    assert.equal(v.prize3, 'disponible');
    assert.equal(v.prize5, 'bloqueado');
    assert.deepEqual(v.stamps[0], { kind: 'horas', date: '2026-12-01' });
    assert.match(v.missing, /premio de 3 está listo/);
    assert.match(v.missing, /faltan 2 sellos para el premio de 5 \(todos deben ser de comida/);

    const vacia = vistaTarjeta(card, [], [], '2026-12-03');
    assert.match(vacia.missing, /Te faltan 3 sellos para el premio de 3 y 5 sellos para el de 5 \(mínimo 2 deben ser de comida/);

    const vencida = vistaTarjeta(card, sellos, [], '2027-01-01');
    assert.equal(vencida.status, 'vencida');
    assert.match(vencida.missing, /venció el 31 de diciembre/);

    const llena = vistaTarjeta(
      card,
      [...sellos, { kind: 'comida', visit_date: '2026-12-04' }, { kind: 'comida', visit_date: '2026-12-04' }],
      [{ tier: 3 }],
      '2026-12-04',
    );
    assert.equal(llena.prize3, 'canjeado');
    assert.equal(llena.prize5, 'disponible');
    assert.match(llena.missing, /Tarjeta llena/);

    // Premio de 3 ya canjeado y luego un sello anulado: no se vuelve a ofrecer el de 3
    const conAnulado = vistaTarjeta(
      card,
      [sellos[0], { kind: 'comida', visit_date: '2026-12-02' }, { kind: 'horas', visit_date: '2026-12-02', voided_at: 'x' }],
      [{ tier: 3 }],
      '2026-12-03',
    );
    assert.equal(conAnulado.prize3, 'canjeado');
    assert.equal(conAnulado.missing, 'Te faltan 3 sellos para el premio de 5 (mínimo 1 debe ser de comida de $20.000 o más).');
  });
});

describe('reglas de sellos', () => {
  const vacia = { total: 0, horas: 0, comida: 0 };

  test('máximo 2 por visita', () => {
    assert.ok(evaluarSellos({ kind: 'horas', count: 2, sellosHoy: 0, tarjeta: vacia }).ok);
    assert.ok(evaluarSellos({ kind: 'comida', count: 1, sellosHoy: 1, tarjeta: vacia }).ok);
    const tercero = evaluarSellos({ kind: 'comida', count: 1, sellosHoy: 2, tarjeta: vacia });
    assert.equal(tercero.ok, false);
    assert.equal(tercero.status, 409);
    assert.match(tercero.error, /ya tiene 2 sellos hoy/);
    const dosConUno = evaluarSellos({ kind: 'horas', count: 2, sellosHoy: 1, tarjeta: vacia });
    assert.equal(dosConUno.ok, false);
    assert.match(dosConUno.error, /solo le queda 1 sello/);
  });

  test('4.º sello de horas se rechaza', () => {
    const r = evaluarSellos({ kind: 'horas', count: 1, sellosHoy: 0, tarjeta: { total: 3, horas: 3, comida: 0 } });
    assert.equal(r.ok, false);
    assert.equal(r.status, 409);
    assert.match(r.error, /3 sellos de horas/);
    // pero sí acepta comida
    assert.ok(evaluarSellos({ kind: 'comida', count: 1, sellosHoy: 0, tarjeta: { total: 3, horas: 3, comida: 0 } }).ok);
    // 2 de horas con 2 ya puestos tampoco caben
    assert.equal(evaluarSellos({ kind: 'horas', count: 2, sellosHoy: 0, tarjeta: { total: 2, horas: 2, comida: 0 } }).ok, false);
  });

  test('tarjeta llena no recibe más sellos', () => {
    const r = evaluarSellos({ kind: 'comida', count: 1, sellosHoy: 0, tarjeta: { total: 5, horas: 3, comida: 2 } });
    assert.equal(r.ok, false);
    assert.match(r.error, /Canjea el premio de 5/);
    assert.equal(evaluarSellos({ kind: 'comida', count: 2, sellosHoy: 0, tarjeta: { total: 4, horas: 3, comida: 1 } }).ok, false);
  });
});

describe('reglas de canje', () => {
  const base = { estado: 'activa', canjeado3: false, canjeado5: false, historiaHoy: false };

  test('premio de 3', () => {
    assert.ok(evaluarCanje({ ...base, tier: 3, total: 3, comida: 0 }).ok);
    assert.match(evaluarCanje({ ...base, tier: 3, total: 2, comida: 0 }).error, /Faltan 1 sello/);
    assert.match(evaluarCanje({ ...base, tier: 3, total: 4, comida: 1, canjeado3: true }).error, /ya se canjeó/);
  });

  test('premio de 5 con solo 1 sello de comida se rechaza', () => {
    const r = evaluarCanje({ ...base, tier: 5, total: 5, comida: 1, canjeado3: true });
    assert.equal(r.ok, false);
    assert.equal(r.status, 409);
    assert.match(r.error, /mínimo 2 sellos de comida/);
  });

  test('premio de 5 válido, con aviso si el de 3 no se canjeó', () => {
    const conAviso = evaluarCanje({ ...base, tier: 5, total: 5, comida: 2 });
    assert.ok(conAviso.ok);
    assert.match(conAviso.aviso, /premio de 3/);
    const sinAviso = evaluarCanje({ ...base, tier: 5, total: 5, comida: 2, canjeado3: true });
    assert.ok(sinAviso.ok);
    assert.equal(sinAviso.aviso, undefined);
    assert.match(evaluarCanje({ ...base, tier: 5, total: 4, comida: 2 }).error, /Faltan 1 sello para el premio de 5/);
  });

  test('tarjeta vencida o completada no canjea', () => {
    assert.match(evaluarCanje({ ...base, estado: 'vencida', tier: 3, total: 4, comida: 1 }).error, /vencida/);
    assert.match(evaluarCanje({ ...base, estado: 'completada', tier: 3, total: 5, comida: 2 }).error, /completada/);
  });

  test('no acumulable con la historia del mismo día', () => {
    const r = evaluarCanje({ ...base, tier: 3, total: 3, comida: 0, historiaHoy: true });
    assert.equal(r.ok, false);
    assert.match(r.error, /no es acumulable/);
  });
});

describe('reglas de historia', () => {
  const base = {
    paidHourConfirmed: true, historiaSemana: false, estacionReciente: false, estacion: 'PS5-1',
    force: false, canjeHoy: false, proximoLunes: '2026-12-14',
  };

  test('requiere confirmar la hora pagada', () => {
    const r = evaluarHistoria({ ...base, paidHourConfirmed: false });
    assert.equal(r.status, 400);
    assert.equal(evaluarHistoria({ ...base, paidHourConfirmed: 'true' }).ok, false);
    assert.ok(evaluarHistoria(base).ok);
  });

  test('1 vez por semana por cuenta', () => {
    const r = evaluarHistoria({ ...base, historiaSemana: true });
    assert.equal(r.status, 409);
    assert.match(r.error, /desde el lunes 14 de diciembre/);
  });

  test('no acumulable con canje del Pase el mismo día', () => {
    const r = evaluarHistoria({ ...base, canjeHoy: true });
    assert.equal(r.status, 409);
    assert.match(r.error, /no es acumulable/);
  });

  test('1 premio por estación: pide confirmación y acepta force', () => {
    const r = evaluarHistoria({ ...base, estacionReciente: true });
    assert.equal(r.status, 409);
    assert.equal(r.requiresForce, true);
    assert.match(r.error, /PS5-1/);
    assert.ok(evaluarHistoria({ ...base, estacionReciente: true, force: true }).ok);
  });

  test('vigencia de la hora gratis: 7 días', () => {
    assert.equal(vencimientoHoraHistoria('2026-12-28'), '2027-01-04');
    const h = { used_at: null, expires_on: '2026-12-12' };
    assert.equal(estadoHistoria(h, '2026-12-12'), 'pendiente');
    assert.equal(estadoHistoria(h, '2026-12-13'), 'vencida');
    assert.equal(estadoHistoria({ ...h, used_at: '2026-12-06T20:00:00Z' }, '2026-12-20'), 'usada');
  });
});

describe('anular sellos', () => {
  const sello = { staff_id: 2, visit_date: '2026-12-05', voided_at: null };

  test('admin siempre puede', () => {
    assert.ok(evaluarAnulacion({ sello, staff: { id: 1, role: 'admin' }, hoy: '2026-12-20' }).ok);
  });

  test('cajero solo los suyos del mismo día', () => {
    assert.ok(evaluarAnulacion({ sello, staff: { id: 2, role: 'cajero' }, hoy: '2026-12-05' }).ok);
    assert.equal(evaluarAnulacion({ sello, staff: { id: 2, role: 'cajero' }, hoy: '2026-12-06' }).status, 403);
    assert.equal(evaluarAnulacion({ sello, staff: { id: 3, role: 'cajero' }, hoy: '2026-12-05' }).status, 403);
  });

  test('no se anula dos veces', () => {
    const r = evaluarAnulacion({ sello: { ...sello, voided_at: 'x' }, staff: { id: 1, role: 'admin' }, hoy: '2026-12-05' });
    assert.equal(r.status, 409);
  });
});

describe('ranking y métricas', () => {
  test('más sellos primero; empate: quien llegó antes', () => {
    const r = ordenarRanking([
      { playerId: 1, stamps: 4, reachedAt: '2026-12-05T20:00:00Z' },
      { playerId: 2, stamps: 6, reachedAt: '2026-12-09T20:00:00Z' },
      { playerId: 3, stamps: 4, reachedAt: '2026-12-04T20:00:00Z' },
      { playerId: 4, stamps: 4, reachedAt: '2026-12-04T20:00:00Z' },
    ]);
    assert.deepEqual(r.map((x) => [x.pos, x.playerId]), [[1, 2], [2, 3], [3, 4], [4, 1]]);
  });

  test('porcentajes y promedios', () => {
    assert.equal(porcentaje(1, 3), 33.3);
    assert.equal(porcentaje(0, 0), null);
    assert.equal(promedio(5, 3), 1.67);
    assert.equal(promedio(0, 0), 0);
  });
});

// ── Base de datos: datos de antes (iniciales repetidas, PIN débiles) y borrado ──

describe('tabla con datos de antes del ingreso con iniciales', () => {
  /** La API sobre una tabla en memoria sembrada como la dejaría la base vieja, con datos reales. */
  async function conBaseVieja() {
    const datos = [];
    const poner = (el) => datos.push(el);
    // Dos personas activas con las mismas iniciales, y PIN que hoy se rechazarían por débiles.
    const equipo = [['Diana Rojas', 'DR', 'admin', '123456', 1], ['Darío Rey', 'DR', 'cajero', '4321', 1], ['Ex Cajero', 'EX', 'cajero', '222222', 0]];
    for (const [i, [name, initials, role, pin, active]] of equipo.entries()) {
      const { hash, salt } = await hashPin(pin);
      const id = i + 1;
      poner({ ...K.staff(id), id, name, initials, role, pin_hash: hash, pin_salt: salt, active, created_at: '2026-11-20T15:00:00.000Z', ver: 1 });
    }
    poner({ ...K.contador('staff'), n: 3, ver: 1 });
    const jugador = (id, name, phone, ig, is_minor, sellos) => ({
      ...K.jugador(id), id, code: `V-000${id}`, name, phone, ig, is_minor, created_at: '2026-12-03T15:00:00.000Z', created_by: 1,
      consent_at: null, consent_by: null, deleted_at: null, deleted_by: null, sec: sellos, tarjetas_completas: 0, ver: 1,
      visitas: sellos ? { '2026-12-03': [1, '2026-12-03T15:00:00.000Z'] } : {},
    });
    poner(jugador(1, 'Clienta Viejísima', '573001112233', 'clienta.vieja', 0, 2));
    poner(jugador(2, 'Niño Antiguo', null, null, 1, 0));
    poner({ ...K.contador('jugador'), n: 2, ver: 1 });
    poner({ ...K.unico('tel#573001112233'), id: 1 });
    poner({ ...K.unico('ig#clienta.vieja'), id: 1 });
    for (const pid of [1, 2]) {
      poner({ ...K.tarjeta(pid, 1), id: pid * 10000 + 1, player_id: pid, seq: 1, issued_at: '2026-12-03T15:00:00.000Z', expires_at: '2027-01-02', completed_at: null, issued_by: 1 });
    }
    const sello = (n, extra) => ({
      ...K.sello(1, n), id: 1_000_000 + n, card_id: 10001, player_id: 1, kind: 'horas', visit_date: '2026-12-03', staff_id: 2,
      created_at: `2026-12-03T15:0${n - 1}:00.000Z`, voided_at: null, void_reason: null, voided_by: null, ...extra,
    });
    poner(sello(1));
    poner(sello(2, { voided_at: '2026-12-03T15:02:00.000Z', void_reason: 'era de Pepita Secreta', voided_by: 1 }));
    // Dos historias de la misma clienta en una semana: una vinculada después y otra con un @ anterior.
    const historia = (id, ig, visit_date, station) => ({
      ...K.historia(id), id, player_id: 1, ig, week_start: '2026-11-30', visit_date, station, station_key: station.replace(/\W/g, ''),
      with_drink: 0, first_visit: 0, expires_on: '2026-12-10', used_at: null, used_by: null, staff_id: 2, created_at: `${visit_date}T15:00:00.000Z`, ver: 1,
    });
    poner(historia(1, 'cuenta.anterior', '2026-12-03', 'PS5 ZORAIDA'));
    poner(historia(2, 'clienta.vieja', '2026-12-04', 'SWITCH'));
    poner({ ...K.contador('historia'), n: 2, ver: 1 });
    for (const [h, ig] of [[1, 'cuenta.anterior'], [2, 'clienta.vieja']]) poner({ ...K.unico(`semana#2026-11-30#ig#${ig}`), id: h });
    poner({ ...K.unico('semana#2026-11-30#p#1'), id: 1 });
    poner({ pk: 'INTENTO', sk: `${new Date().toISOString()}#viejo`, kind: 'nuevo', ip: '10.0.0.1', device: null, account: 'ZZ', at: new Date().toISOString() });

    const mesa = new MesaMemoria({ datos });
    const env = { DEV_NOW: '2026-12-05', PROGRAM_START: '2026-12-03', PROGRAM_END: '2027-01-12', DB: { mesa, cupos: new Map() }, alGuardar() {} };
    const pedir = async (metodo, ruta, body, cookie = '', dia = '2026-12-05') => {
      const res = await worker.fetch(new Request(`http://x${ruta}`, {
        method: metodo,
        headers: { 'content-type': 'application/json', 'x-ip-visitante': '10.0.0.1', 'x-dev-now': dia, cookie },
        body: metodo === 'GET' ? undefined : JSON.stringify(body || {}),
      }), env);
      return { status: res.status, data: await res.json(), cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
    };
    return { pedir, archivo: () => JSON.stringify(mesa.volcar()), limpiar: () => {} };
  }

  test('nadie queda sin ingreso, las iniciales repetidas se corrigen y los datos se borran del archivo', async (t) => {
    const { pedir, archivo, limpiar } = await conBaseVieja();
    t.after(limpiar);
    const entrar = (initials, pin, cookie) => pedir('POST', '/api/staff/login', { initials, pin }, cookie);

    // Con las mismas iniciales, el PIN decide quién entra.
    const diana = await entrar('dr', '123456');
    assert.deepEqual([diana.status, diana.data.staff?.name], [200, 'Diana Rojas']);
    const dario = await entrar('DR', '4321');
    assert.deepEqual([dario.status, dario.data.staff?.name], [200, 'Darío Rey']);
    assert.equal((await entrar('EX', '222222')).status, 401, 'un desactivado no entra');

    // Primero se corrigen las iniciales; después se puede cambiar el PIN.
    const editar = (id, body) => pedir('PATCH', `/api/staff/equipo/${id}`, body, diana.cookie);
    assert.equal((await editar(2, { pin: '847305' })).status, 409);
    assert.equal((await editar(2, { initials: 'DRE' })).status, 200);
    assert.equal((await entrar('DRE', '4321')).status, 200, 'el mismo PIN con las iniciales nuevas');
    assert.equal((await editar(2, { pin: '847305' })).status, 200);
    assert.equal((await pedir('GET', '/api/staff/me', null, dario.cookie)).status, 401, 'cambiar el PIN cierra sus sesiones');

    // Jugadores de antes: siguen ahí, sin autorización registrada hasta que alguien la anote.
    const ficha = await pedir('GET', '/api/staff/jugadores/1', null, diana.cookie);
    assert.deepEqual([ficha.data.player.name, ficha.data.player.consentAt, ficha.data.card.total], ['Clienta Viejísima', null, 1]);
    const conPermiso = await pedir('PATCH', '/api/staff/jugadores/1', { consent: true }, diana.cookie);
    assert.deepEqual([conPermiso.data.player.consentAt?.slice(0, 10), conPermiso.data.player.consentBy], ['2026-12-05', 'DR']);

    // Borrar: la tabla ya no trae el texto en ningún elemento.
    const datos = ['ZORAIDA', 'Clienta Viej', '573001112233', 'clienta.vieja', 'cuenta.anterior', 'Pepita Secreta'];
    for (const x of datos) assert.ok(archivo().includes(x), `antes de borrar está "${x}"`);
    assert.equal((await pedir('POST', '/api/staff/jugadores/1/borrar', { confirm: 'V-0001' }, diana.cookie)).status, 200);
    for (const x of datos) assert.ok(!archivo().includes(x), `quedó "${x}" en la tabla`);
    assert.ok(archivo().includes('Antiguo'), 'los demás jugadores siguen');
    const metricas = (await pedir('GET', '/api/staff/metricas', null, diana.cookie)).data;
    assert.deepEqual([metricas.historias, metricas.sellosHoras, metricas.jugadoresConPase], [2, 1, 1], 'se conservan los conteos');

    // Al cerrar la temporada tampoco queda la IP de los ingresos fallidos.
    assert.ok(archivo().includes('10.0.0.1'));
    const todo = await pedir('POST', '/api/staff/datos/borrar', { confirm: 'BORRAR TODO' }, diana.cookie, '2027-01-13');
    assert.deepEqual([todo.status, todo.data], [200, { jugadores: 1, historias: 0 }]);
    for (const x of ['10.0.0.1', 'Antiguo']) assert.ok(!archivo().includes(x), `quedó "${x}" tras borrar todo`);
  });
});

// ── /pase/: la API caída no es lo mismo que "no existe ese jugador" ────────

describe('pase.js distingue un fallo del servicio de un jugador inexistente', () => {
  const codigo = readFileSync(join(import.meta.dirname, '../web/scripts/pase.js'), 'utf8');

  /** Corre la página con un código recordado y una API que responde `consulta`. */
  async function abrir(consulta, search = '') {
    const elementos = {};
    const elemento = () => ({
      dataset: { inicio: '2026-12-03', fin: '2027-01-12', api: '' },
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {}, setAttribute() {}, removeAttribute() {}, focus() {}, scrollIntoView() {},
      querySelector: () => elemento(), querySelectorAll: () => [],
      innerHTML: '', textContent: '', value: '', hidden: true,
    });
    const guardado = { 'voidPase.codigo': 'V-0012' };
    const location = { pathname: '/pase/', search, hash: '', origin: 'https://x' };
    const contexto = {
      document: { querySelector: (s) => (elementos[s] ??= elemento()) },
      localStorage: { getItem: (k) => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = v; }, removeItem: (k) => { delete guardado[k]; } },
      history: { replaceState: (a, b, url) => { location.url = url; } },
      location,
      URLSearchParams,
      setTimeout: () => 0,
      fetch: async (ruta) => (ruta.endsWith('/consulta') ? consulta() : new Response('<!doctype html>', { status: 404 })),
    };
    contexto.window = contexto;
    runInNewContext(codigo, contexto);
    await new Promise((listo) => setTimeout(listo, 20));
    return { recordado: guardado['voidPase.codigo'], url: location.url, texto: elementos['#mi-pase-cuerpo'].innerHTML };
  }
  const json = (status, data) => () => Response.json(data, { status });

  for (const [caso, respuesta, aviso] of [
    ['404 en HTML (no hay API en ese servidor)', () => new Response('<!doctype html>', { status: 404 }), /no está disponible/],
    ['405 en HTML (hosting que no acepta POST)', () => new Response('<!doctype html>', { status: 405 }), /no está disponible/],
    ['200 en HTML', () => new Response('<!doctype html>', { status: 200 }), /no está disponible/],
    ['503 con JSON', json(503, { error: 'El sistema no respondió.' }), /no está disponible/],
    ['sin red', () => { throw new TypeError('Failed to fetch'); }, /Revisa tu internet/],
    ['429', json(429, { error: 'Muchas.' }), /muchas consultas/],
    ['429 de API Gateway', json(429, { message: 'Too Many Requests' }), /muchas consultas/],
  ]) {
    test(`${caso}: avisa y conserva el código`, async () => {
      const r = await abrir(respuesta);
      assert.equal(r.recordado, 'V-0012');
      assert.match(r.texto, aviso);
      assert.doesNotMatch(r.texto, /No encontramos/);
      assert.equal(r.url, '/pase/?q=V-0012', 'recargar vuelve a intentar');
    });
  }

  test('404 de la API: el jugador no existe y se olvida el código', async () => {
    const r = await abrir(json(404, { error: 'No encontramos ese jugador.' }));
    assert.equal(r.recordado, undefined);
    assert.match(r.texto, /No encontramos ese jugador/);
    assert.equal(r.url, '/pase/');
  });

  test('un enlace a un jugador que no existe no borra el código propio', async () => {
    const r = await abrir(json(404, { error: 'No encontramos ese jugador.' }), '?q=V-0007');
    assert.equal(r.recordado, 'V-0012');
    assert.match(r.texto, /No encontramos ese jugador/);
  });

  test('200: pinta el pase', async () => {
    const r = await abrir(json(200, {
      alias: '@ana***', code: 'V-0012', season: { stamps: 1, cardsCompleted: 0, rank: 1 }, storyThisWeek: { used: true, rewardPending: true },
      card: { seq: 1, expiresAt: '2027-01-02', status: 'activa', stamps: [{ kind: 'comida' }], total: 1, comida: 1, horas: 0, prize3: 'bloqueado', prize5: 'bloqueado', missing: 'Te falta.' },
      program: { start: '2026-12-03', end: '2027-01-12' },
    }));
    assert.equal(r.recordado, 'V-0012');
    assert.match(r.texto, />Comida</);
    assert.doesNotMatch(r.texto, /undefined|NaN|Invalid/);
  });
});
