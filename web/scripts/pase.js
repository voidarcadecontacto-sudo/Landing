/* ==========================================================================
   Void Arcade · /pase · consulta pública del Pase VOID
   1. Estado de la temporada (GET /api/pase/programa)
   2. Consulta por teléfono, @instagram o código (POST /api/pase/consulta { q }:
      el teléfono y el Instagram nunca viajan en la URL)
      - Se recuerda en este dispositivo (localStorage, solo el código V-0000).
      - La URL acepta ?q= para compartir: se lee para consultar y se borra de
        la barra en seguida. El código nunca se escribe en la dirección; el
        botón Compartir arma su propio enlace.
   3. Ranking Top 10 (GET /api/pase/ranking)
   La dirección de la API y las fechas de la temporada llegan en los data-* de
   #consulta (salen de web/data/negocio.ts y config/temporada.json).
   Sin dependencias. El contrato de la API está en docs/pase-void.md.
   Google Analytics (scripts/analitica.js) solo recibe si la consulta salió bien,
   no encontró al jugador o falló: nunca lo que se escribió ni el código.
   ========================================================================== */
(function () {
  'use strict';

  var CLAVE = 'voidPase.codigo';
  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var MESES_L = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var PREMIOS = {
    3: { titulo: 'Premio de 3 sellos', premio: 'Bebida + 1 hora' },
    5: { titulo: 'Premio de 5 sellos', premio: 'Ramen + 2 horas' }
  };
  var ESTADO_PREMIO = {
    bloqueado: { texto: 'Bloqueado', badge: '', icono: 'i-lock' },
    disponible: { texto: 'Listo en caja', badge: 'badge--accent', icono: 'i-gift' },
    canjeado: { texto: 'Canjeado', badge: 'badge--ok', icono: 'i-check' }
  };

  var $ = function (sel) { return document.querySelector(sel); };
  var datos = $('#consulta').dataset;
  var form = $('#form-consulta');
  var input = $('#q');
  var errorCampo = $('#q-error');
  var boton = form.querySelector('button[type="submit"]');
  var botonTexto = boton.querySelector('[data-label]');
  var seccion = $('#mi-pase');
  var cuerpo = $('#mi-pase-cuerpo');
  var titulo = $('#t-mi-pase');
  var acciones = $('#mi-pase-acciones');
  var recordado = $('#mi-pase-recordado');
  var anuncio = $('#anuncio');
  var rankingCuerpo = $('#ranking-cuerpo');
  var rankingActualizado = $('#ranking-actualizado');

  var estado = {
    hoy: hoyBogota(),
    programa: { start: datos.inicio, end: datos.fin }, // lo reemplaza /api/pase/programa
    actual: null,   // última consulta exitosa
    ranking: null,
    pidiendo: 0     // para ignorar respuestas viejas
  };

  /* ---------- Utilidades de fecha (todo en fecha de Bogotá, YYYY-MM-DD) ---------- */

  // Bogotá es UTC-5 todo el año (sin horario de verano): restar 5 h da su fecha exacta.
  function hoyBogota() {
    return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function partes(f) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(f || ''));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  function utc(f) {
    var p = partes(f);
    return p ? Date.UTC(p[0], p[1] - 1, p[2]) : NaN;
  }
  function diasEntre(desde, hasta) {
    return Math.round((utc(hasta) - utc(desde)) / 86400000);
  }
  function sumarDias(f, n) {
    return new Date(utc(f) + n * 86400000).toISOString().slice(0, 10);
  }
  function fechaCorta(f) {
    var p = partes(f);
    return p ? p[2] + ' ' + MESES[p[1] - 1] : '';
  }
  function fechaLarga(f, conAnio) {
    var p = partes(f);
    if (!p) return '';
    return p[2] + ' de ' + MESES_L[p[1] - 1] + (conAnio ? ' de ' + p[0] : '');
  }
  function proximoLunes(f) {
    var dia = new Date(utc(f)).getUTCDay(); // 0 = domingo
    return sumarDias(f, ((8 - dia) % 7) || 7);
  }
  function horaBogota(iso) {
    try {
      return new Date(iso).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  /* ---------- Utilidades generales ---------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icono(id) {
    return '<svg width="16" height="16" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><use href="#' + id + '"/></svg>';
  }
  // Dibujo pixelado de /img/pixel (decorativo). El tamaño en pantalla lo da la clase.
  function dibujo(nombre, lado, clase) {
    return '<img class="sprite ' + (clase || '') + '" src="/img/pixel/' + nombre + '.webp" width="' + lado + '" height="' + lado + '" alt="">';
  }
  function plural(n, uno, varios) {
    return n === 1 ? '1 ' + uno : n + ' ' + varios;
  }

  var memoria = {
    leer: function () { try { return localStorage.getItem(CLAVE); } catch (e) { return null; } },
    guardar: function (v) { try { localStorage.setItem(CLAVE, v); } catch (e) { /* modo privado */ } },
    borrar: function () { try { localStorage.removeItem(CLAVE); } catch (e) { /* modo privado */ } }
  };

  // Borra ?q= de la barra (deja lo demás, como las campañas): así el código no queda en el
  // historial ni como página de origen de la siguiente visita.
  function quitarQDeUrl() {
    try {
      var params = new URLSearchParams(location.search);
      if (!params.has('q')) return;
      params.delete('q');
      var resto = params.toString();
      history.replaceState(history.state, '', location.pathname + (resto ? '?' + resto : '') + location.hash);
    } catch (e) { /* navegador viejo: se queda como está */ }
  }

  // Vacía = la API está en este mismo sitio. Se define al construir con PUBLIC_API_PASE.
  var API = (datos.api || '').replace(/\/$/, '');

  function api(ruta, cuerpo) {
    var opciones = { headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (cuerpo) {
      opciones.method = 'POST';
      opciones.headers['Content-Type'] = 'application/json';
      opciones.body = JSON.stringify(cuerpo);
    }
    return fetch(API + ruta, opciones)
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (data) {
          return { ok: r.ok, status: r.status, data: data };
        });
      })
      .catch(function () { return { ok: false, status: 0, data: null }; });
  }

  // La API siempre contesta JSON: los datos o { error }. Un 404 en HTML viene del servidor de la
  // página: ahí no hay API. Eso no dice nada del jugador.
  function servicioCaido(r) {
    if (r.status >= 500) return true;
    if (r.status === 0 || r.status === 429) return false; // sin internet o muchas consultas: llevan su propio mensaje
    return !(r.data && (r.ok ? r.data.code : r.data.error));
  }

  /* ---------- 1. Temporada ---------- */

  function pintarTemporada() {
    var caja = $('#estado-temporada');
    if (!caja) return;
    var texto = caja.querySelector('[data-texto]');
    var p = estado.programa;
    var inicio = p.start;
    var fin = p.end;
    var hoy = estado.hoy;
    var cual;
    if (hoy < inicio) {
      cual = 'antes';
      texto.textContent = 'Arranca el ' + fechaLarga(inicio) + '. Ya puedes pedir tu pase en caja.';
    } else if (hoy > fin) {
      cual = 'despues';
      texto.textContent = 'La temporada terminó el ' + fechaLarga(fin, true) + '. Gracias por jugar.';
    } else {
      cual = 'activa';
      texto.textContent = 'Temporada activa hasta el ' + fechaLarga(fin, true);
    }
    caja.setAttribute('data-estado', cual);
  }

  var programaListo = api('/api/pase/programa').then(function (r) {
    if (r.ok && r.data) {
      estado.programa = r.data;
      if (r.data.today) estado.hoy = r.data.today;
    }
    pintarTemporada();
  });
  pintarTemporada();

  /* ---------- 2. Consulta ---------- */

  function ocupado(si) {
    boton.disabled = si;
    boton.setAttribute('aria-busy', si ? 'true' : 'false');
    botonTexto.textContent = si ? 'Buscando…' : 'Ver mi pase';
  }
  function mostrarErrorCampo(msg) {
    errorCampo.textContent = msg;
    errorCampo.hidden = false;
    input.setAttribute('aria-invalid', 'true');
  }
  function limpiarErrorCampo() {
    errorCampo.textContent = '';
    errorCampo.hidden = true;
    input.removeAttribute('aria-invalid');
  }

  function abrirResultado(tituloTexto, html, conAcciones) {
    titulo.textContent = tituloTexto;
    cuerpo.innerHTML = html;
    acciones.hidden = !conAcciones;
    seccion.hidden = false;
  }

  function llevarAlResultado() {
    var reducir = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Primero el foco (para lectores de pantalla) y luego el desplazamiento:
    // en Chrome, enfocar después interrumpe el scroll suave.
    titulo.focus({ preventScroll: true });
    seccion.scrollIntoView({ behavior: reducir ? 'auto' : 'smooth', block: 'start' });
  }

  function consultar(q, origen) {
    q = String(q || '').trim();
    if (!q) {
      mostrarErrorCampo('Escribe tu teléfono, tu @instagram o tu número de tarjeta.');
      input.focus();
      return;
    }
    limpiarErrorCampo();
    ocupado(true);
    if (origen !== 'formulario' && seccion.hidden) {
      abrirResultado('Buscando tu pase', '<div class="skeleton" aria-hidden="true"><i></i><i></i><i></i></div>', false);
    }
    var turno = ++estado.pidiendo;

    Promise.all([api('/api/pase/consulta', { q: q }), programaListo]).then(function (res) {
      if (turno !== estado.pidiendo) return;
      var r = res[0];
      ocupado(false);

      var caido = servicioCaido(r);
      var noExiste = !caido && (r.status === 404 || r.status === 400);
      if (window.voidAnalitica) {
        window.voidAnalitica.medir('consulta_pase', { resultado: r.ok && !caido ? 'ok' : noExiste ? 'no_encontrado' : 'error', origen: origen });
      }
      if (r.ok && !caido) {
        estado.actual = r.data;
        memoria.guardar(r.data.code);
        input.value = r.data.code;
        recordado.hidden = origen !== 'memoria';
        pintarPase(r.data);
        marcarEnRanking();
        anuncio.textContent = 'Mostrando el Pase VOID de ' + r.data.alias + '.';
        if (origen === 'formulario') llevarAlResultado();
        return;
      }

      // Solo se olvida lo guardado si la API contestó que ESE jugador no existe: un enlace ajeno
      // dañado no borra el código propio.
      if (noExiste && memoria.leer() === q.toUpperCase()) memoria.borrar();
      estado.actual = null;
      marcarEnRanking();
      recordado.hidden = true;

      if (noExiste && r.status === 400) {
        seccion.hidden = true;
        mostrarErrorCampo((r.data && r.data.error) || 'Revisa lo que escribiste e inténtalo de nuevo.');
        input.focus();
        return;
      }
      if (noExiste) {
        abrirResultado('Resultado de tu consulta', noEncontrado(q), false);
        anuncio.textContent = 'No encontramos ese jugador. Pide en caja que te registren.';
        if (origen === 'formulario') llevarAlResultado();
        return;
      }
      var msg = caido
        ? 'El Pase VOID no está disponible en este momento. Vuelve en un rato o pregunta en caja: tus sellos no se borran.'
        : r.status === 0
          ? 'No pudimos conectarnos. Revisa tu internet e inténtalo de nuevo.'
          : r.status === 429
            ? 'Hiciste muchas consultas seguidas. Espera un momento e inténtalo de nuevo.'
            : (r.data && r.data.error) || 'Algo falló de nuestro lado. Inténtalo de nuevo en un momento.';
      estado.ultimaQ = q;
      abrirResultado('No pudimos consultar tu pase', fallo(msg), false);
      anuncio.textContent = msg;
    });
  }

  function noEncontrado(q) {
    return '<div class="empty marco">' +
      '<p class="empty__title">No encontramos ese jugador.</p>' +
      '<p class="body-text">Pide en caja que te registren. Solo necesitamos tu nombre y tu teléfono o tu @instagram.</p>' +
      '<p class="note">Buscaste: <strong>' + esc(q) + '</strong>. Si ya tienes pase, prueba con otro dato: tu teléfono, tu @instagram o el número de tarjeta que te dimos (como V-0012).</p>' +
      '<div class="empty__actions">' +
        '<button class="btn btn--primary btn--sm" type="button" data-enfocar>Probar con otro dato</button>' +
        '<a class="btn btn--oscuro btn--sm" href="#como-funciona">Cómo pedir mi pase</a>' +
      '</div></div>';
  }

  function fallo(msg) {
    return '<div class="empty empty--error marco">' +
      '<p class="empty__title">' + esc(msg) + '</p>' +
      '<div class="empty__actions"><button class="btn btn--primary btn--sm" type="button" data-reintentar>Intentar de nuevo</button></div>' +
      '</div>';
  }

  /* ---------- Tarjeta y detalle ---------- */

  function pintarPase(d) {
    var card = d.card;
    var season = d.season || {};
    var hoy = estado.hoy;
    var prog = d.program || estado.programa;
    var antes = hoy < prog.start;
    var despues = hoy > prog.end;

    var html = '<div class="result__grid">' + tarjeta(d, card, hoy, despues ? prog.end : null) + '<div class="result__side">';

    // Cifras de temporada
    html += '<div class="stats">' +
      '<div class="stat stat--rank marco">' +
        (season.rank ? '<span class="stat__value">#' + season.rank + '</span>' : '<span class="stat__value stat__value--muted">Sin puesto</span>') +
        '<span class="stat__label">' + (season.rank ? 'Puesto en el ranking' : 'Suma tu primer sello') + '</span></div>' +
      '<div class="stat marco"><span class="stat__value">' + (season.stamps || 0) + '</span><span class="stat__label">Sellos en la temporada</span></div>' +
      '<div class="stat marco"><span class="stat__value">' + (season.cardsCompleted || 0) + '</span><span class="stat__label">Tarjetas completas</span></div>' +
      '</div>';

    if (antes) {
      html += '<div class="panel panel--warn marco"><p class="panel__title">La temporada arranca el ' + esc(fechaLarga(prog.start)) + '</p>' +
        '<p class="panel__text">Ya estás registrado. Desde ese día empiezas a sumar sellos y tu tarjeta cuenta sus 30 días desde ahí.</p></div>';
    } else if (despues) {
      html += '<div class="panel marco"><p class="panel__title">La temporada terminó</p>' +
        '<p class="panel__text">El Pase VOID cerró el ' + esc(fechaLarga(prog.end, true)) + '. Desde ese día no se registran sellos ni se canjean premios. Gracias por jugar en Void.</p></div>';
    }

    // Lo que falta (después del cierre, el aviso de arriba ya lo dice todo)
    if (!despues && card) html += panelFalta(card);
    else if (!despues) {
      html += '<div class="panel marco"><p class="panel__title">Aún no tienes tarjeta activa</p>' +
        '<p class="panel__text">Con tu primer sello en caja te entregamos una tarjeta nueva.</p></div>';
    }

    // Historia de esta semana
    if (!despues) html += panelHistoria(d.storyThisWeek || {}, hoy, antes);

    html += '<p class="note">Los premios se reclaman en caja. Las horas gratis se juegan según la disponibilidad de consolas.</p>';
    html += '</div></div>';

    abrirResultado('Tu Pase VOID', html, true);
    var pass = cuerpo.querySelector('.pass');
    if (pass) {
      pass.classList.add('is-new');
      setTimeout(function () { pass.classList.remove('is-new'); }, 1600);
    }
  }

  function tarjeta(d, card, hoy, cierre) {
    var sellos = card ? card.stamps || [] : [];
    var slots = '';
    for (var i = 0; i < 5; i++) {
      var s = sellos[i];
      var n = i + 1;
      var premio = n === 3 || n === 5;
      var bandera = '';
      var etiqueta = 'Casilla ' + n + ': ';

      if (premio) {
        var est = card ? card['prize' + n] : 'bloqueado';
        var e = ESTADO_PREMIO[est] || ESTADO_PREMIO.bloqueado;
        bandera = '<span class="slot__flag slot__flag--' + esc(est) + '">' + icono(e.icono) + n + '</span>';
      } else {
        bandera = '<span class="slot__flag"></span>';
      }

      // Debajo de cada casilla va qué sello es: las fechas de visita no son públicas.
      var sello;
      var pie;
      if (s) {
        var horas = s.kind === 'horas';
        sello = dibujo(horas ? 'sello-horas' : 'sello-comida', 32, 'sello sello--puesto');
        pie = horas ? 'Horas' : 'Comida';
        etiqueta += 'sello de ' + pie.toLowerCase() + '.';
      } else {
        sello = dibujo('sello-vacio', 32, 'sello');
        pie = String(n);
        etiqueta += 'vacía.';
      }
      if (premio) {
        etiqueta += ' ' + PREMIOS[n].titulo + ' (' + PREMIOS[n].premio + '): ' +
          (ESTADO_PREMIO[card ? card['prize' + n] : 'bloqueado'] || ESTADO_PREMIO.bloqueado).texto.toLowerCase() + '.';
      }
      slots += '<li class="slot' + (premio ? ' slot--prize' : '') + '" aria-label="' + esc(etiqueta) + '">' +
        bandera + sello + '<span class="slot__pie" aria-hidden="true">' + pie + '</span></li>';
    }

    var meta = card ? 'Tarjeta n.º ' + card.seq + ' · ' + plural(card.total != null ? card.total : sellos.length, 'sello', 'sellos') + ' de 5' : 'Sin tarjeta activa';

    return '<article class="pass marco marco--acento" aria-label="Tarjeta del Pase VOID de ' + esc(d.alias) + '">' +
      '<div class="pass__top">' +
        dibujo('logo-pixel', 64, 'pass__logo') +
        '<div class="pass__id"><p class="pass__brand">Pase VOID</p><p class="pass__alias">' + esc(d.alias) + '</p><p class="pass__meta">' + esc(meta) + '</p></div>' +
        '<span class="pass__code">#' + esc(d.code) + '</span>' +
      '</div>' +
      (card ? '<div class="pass__state">' + estadoTarjeta(card, hoy, cierre) + '</div>' : '') +
      '<ol class="pass__slots">' + slots + '</ol>' +
      '<ul class="pass__prizes">' + premioFila(3, card) + premioFila(5, card) + '</ul>' +
      '</article>';
  }

  // `cierre` = fin de temporada si ya pasó: la tarjeta se muestra cerrada, sin cuenta regresiva.
  function estadoTarjeta(card, hoy, cierre) {
    if (card.status === 'completada') {
      return '<span class="badge badge--ok">Completada</span>';
    }
    if (cierre) {
      return '<span class="badge">Temporada cerrada</span><span class="pass__expiry">Cerró el ' + esc(fechaLarga(cierre)) + '</span>';
    }
    if (card.status === 'vencida') {
      return '<span class="badge badge--danger">Vencida</span><span class="pass__expiry">Venció el ' + esc(fechaLarga(card.expiresAt)) + '</span>';
    }
    var n = diasEntre(hoy, card.expiresAt);
    var cuando = n <= 0 ? 'Vence hoy' : n === 1 ? 'Vence mañana' : 'Vence en ' + n + ' días';
    var clase = n <= 5 ? 'badge--warn' : 'badge--ok';
    return '<span class="badge ' + clase + '">Activa</span><span class="pass__expiry">' + cuando + ' · ' + esc(fechaCorta(card.expiresAt)) + '</span>';
  }

  function premioFila(n, card) {
    var est = card ? card['prize' + n] : 'bloqueado';
    var e = ESTADO_PREMIO[est] || ESTADO_PREMIO.bloqueado;
    return '<li class="pprize pprize--' + esc(est) + '">' +
      '<span class="pprize__arte">' + dibujo(n === 3 ? 'com-gaseosa' : 'com-ramen', 48) + '</span>' +
      '<div><p class="pprize__label">' + PREMIOS[n].titulo + '</p><p class="pprize__prize">' + PREMIOS[n].premio + '</p></div>' +
      '<span class="badge ' + e.badge + '">' + icono(e.icono) + e.texto + '</span>' +
      '</li>';
  }

  function puntos(llenos, total, clase) {
    var h = '';
    for (var i = 0; i < total; i++) h += dibujo(i < llenos ? clase : 'sello-vacio', 32);
    return '<span class="pips__dots" aria-hidden="true">' + h + '</span>';
  }

  function panelFalta(card) {
    var comida = card.comida || 0;
    var horas = card.horas || 0;
    var faltaComida = Math.max(0, 2 - comida);
    var cerrada = card.status !== 'activa' || card.prize5 === 'canjeado';
    var listo = card.prize3 === 'disponible' || card.prize5 === 'disponible';

    var html = '<div class="panel marco' + (listo ? ' marco--acento' : '') + '">' +
      '<p class="panel__title">' + (listo ? 'Tienes un premio listo' : cerrada ? 'Tu tarjeta' : 'Lo que te falta') + '</p>' +
      '<p class="panel__text">' + esc(card.missing || '') + '</p>';

    if (!cerrada) {
      var hintComida = faltaComida === 0
        ? 'Ya tienes los sellos de comida que pide el premio de 5.'
        : 'Te ' + (faltaComida === 1 ? 'falta 1 sello' : 'faltan 2 sellos') + ' de comida para el premio de 5.';
      var hintHoras = horas >= 3
        ? 'Llegaste al máximo de sellos de horas en esta tarjeta.'
        : 'Puedes sumar ' + plural(3 - horas, 'sello más', 'sellos más') + ' de horas en esta tarjeta.';
      html += '<div class="pips">' +
        '<div class="pips__row"><span class="pips__label"><strong>Comida:</strong> ' + comida + ' de 2 mínimo</span>' + puntos(comida, 2, 'sello-comida') +
          '<span class="pips__hint">' + hintComida + '</span></div>' +
        '<div class="pips__row"><span class="pips__label"><strong>Horas:</strong> ' + horas + ' de 3 máximo</span>' + puntos(horas, 3, 'sello-horas') +
          '<span class="pips__hint">' + hintHoras + '</span></div>' +
        '</div>';
    }
    return html + '</div>';
  }

  function panelHistoria(h, hoy, antes) {
    var cab;
    var texto;
    var badge = '';
    if (antes) {
      cab = 'Historia de Instagram';
      texto = 'Desde el inicio de la temporada, cada semana puedes subir una historia y ganar 1 hora gratis.';
    } else if (h.rewardPending) {
      cab = 'Tienes 1 hora gratis';
      badge = '<span class="badge badge--accent">Pendiente</span>';
      texto = 'Es por tu historia de Instagram. Úsala dentro de los 7 días después de publicarla, según la disponibilidad de consolas. La fecha exacta te la dicen en caja.';
    } else if (h.used) {
      cab = 'Historia de esta semana';
      badge = '<span class="badge badge--ok">Usada</span>';
      texto = 'Ya participaste esta semana. Puedes volver a subir tu historia desde el lunes ' + esc(fechaLarga(proximoLunes(hoy))) + '.';
    } else {
      cab = 'Historia de esta semana';
      badge = '<span class="badge">Disponible</span>';
      texto = 'Aún no subes tu historia esta semana. Etiqueta a @voidarcadecy con la ubicación, muéstrala en caja y juega 1 hora gratis.';
    }
    return '<div class="panel marco"><p class="panel__title">' + cab + badge + '</p><p class="panel__text">' + texto + '</p></div>';
  }

  /* ---------- Acciones del resultado ---------- */

  acciones.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-accion]');
    if (!b) return;
    var accion = b.getAttribute('data-accion');

    if (accion === 'actualizar' && estado.actual) {
      consultar(estado.actual.code, 'actualizar');
    } else if (accion === 'no-soy-yo') {
      memoria.borrar();
      estado.pidiendo++;
      estado.actual = null;
      seccion.hidden = true;
      cuerpo.innerHTML = '';
      input.value = '';
      limpiarErrorCampo();
      marcarEnRanking();
      anuncio.textContent = 'Listo, olvidamos esa consulta en este dispositivo.';
      input.focus();
    } else if (accion === 'compartir' && estado.actual) {
      compartir(b, estado.actual);
    }
  });

  function compartir(b, d) {
    var url = location.origin + '/pase/?q=' + encodeURIComponent(d.code);
    var texto = b.querySelector('[data-label]');
    var avisar = function (t) {
      texto.textContent = t;
      setTimeout(function () { texto.textContent = 'Compartir'; }, 2200);
    };
    if (navigator.share) {
      navigator.share({ title: 'Mi Pase VOID', text: 'Así va mi Pase VOID en Void Arcade', url: url }).catch(function () {});
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { avisar('Enlace copiado'); }, function () { avisar(d.code); });
    } else {
      avisar(d.code);
    }
  }

  // Botones de los estados vacíos y de error del resultado
  cuerpo.addEventListener('click', function (ev) {
    if (ev.target.closest('[data-enfocar]')) {
      input.select();
      input.focus();
    } else if (ev.target.closest('[data-reintentar]') && estado.ultimaQ) {
      consultar(estado.ultimaQ, 'reintento');
    }
  });

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    consultar(input.value, 'formulario');
  });
  input.addEventListener('input', function () {
    if (!errorCampo.hidden) limpiarErrorCampo();
  });

  /* ---------- 3. Ranking ---------- */

  function cargarRanking() {
    api('/api/pase/ranking').then(function (r) {
      if (!r.ok || !r.data || !Array.isArray(r.data.top)) {
        rankingCuerpo.innerHTML = '<div class="empty empty--error marco"><p class="body-text">No pudimos cargar el ranking.</p>' +
          '<div class="empty__actions"><button class="btn btn--oscuro btn--sm" type="button" data-reintentar>Intentar de nuevo</button></div></div>';
        rankingCuerpo.querySelector('[data-reintentar]').addEventListener('click', function () {
          rankingCuerpo.innerHTML = '<p class="board__empty marco">Cargando el ranking…</p>';
          cargarRanking();
        });
        return;
      }
      estado.ranking = r.data;
      pintarRanking();
    });
  }

  function pintarRanking() {
    var data = estado.ranking;
    if (!data) return;
    if (!data.top.length) {
      programaListo.then(function () {
        var inicio = estado.programa.start;
        rankingCuerpo.innerHTML = '<p class="board__empty marco">' + (estado.hoy < inicio
          ? 'El ranking arranca el ' + esc(fechaLarga(inicio)) + ' con los primeros sellos de la temporada.'
          : estado.hoy > estado.programa.end
            ? 'La temporada terminó. Gracias por jugar.'
            : 'Todavía nadie suma sellos. El primer sello te pone de primero.') + '</p>';
      });
      rankingActualizado.textContent = '';
      return;
    }
    var filas = data.top.map(function (f) {
      return '<li class="board__row marco board__row--' + f.pos + '" data-pos="' + f.pos + '">' +
        '<span class="board__pos">' + f.pos + '</span>' +
        dibujo('avatar-' + ((f.pos + 2) % 8 + 1), 72, 'board__avatar') +
        '<span class="board__alias">' + esc(f.alias) + '</span>' +
        '<span class="board__cards">' + (f.cardsCompleted ? plural(f.cardsCompleted, 'tarjeta completa', 'tarjetas completas') : '') + '</span>' +
        '<span class="board__stamps"><strong>' + f.stamps + '</strong><span>' + (f.stamps === 1 ? 'sello' : 'sellos') + '</span></span>' +
        '</li>';
    }).join('');
    rankingCuerpo.innerHTML = '<ol class="board" aria-label="Top 10 del Pase VOID">' + filas + '</ol>';
    var hora = horaBogota(data.updatedAt);
    // toLocaleTimeString('es-CO') ya termina en "p. m.": no se agrega otro punto.
    rankingActualizado.textContent = hora ? 'Actualizado hoy a las ' + hora + (/\.$/.test(hora) ? '' : '.') : '';
    marcarEnRanking();
  }

  // Resalta la fila del jugador consultado (si está en el Top 10).
  function marcarEnRanking() {
    var filas = rankingCuerpo.querySelectorAll('.board__row');
    var pos = estado.actual && estado.actual.season ? estado.actual.season.rank : null;
    for (var i = 0; i < filas.length; i++) {
      var fila = filas[i];
      var esTu = pos && String(pos) === fila.getAttribute('data-pos');
      fila.classList.toggle('is-you', !!esTu);
      var marca = fila.querySelector('.board__you');
      if (esTu && !marca) {
        fila.querySelector('.board__alias').insertAdjacentHTML('beforeend', ' <span class="badge badge--accent board__you">Tú</span>');
      } else if (!esTu && marca) {
        marca.remove();
      }
    }
  }

  /* ---------- Arranque ---------- */

  // Un enlace compartido (?q=V-0012): se lee y se borra de la barra antes de cualquier otra cosa.
  var desdeUrl = null;
  try { desdeUrl = new URLSearchParams(location.search).get('q'); } catch (e) { /* navegador viejo */ }
  quitarQDeUrl();

  cargarRanking();

  if (desdeUrl && desdeUrl.trim()) {
    input.value = desdeUrl.trim();
    consultar(desdeUrl, 'enlace');
  } else {
    var guardado = memoria.leer();
    if (guardado) {
      input.value = guardado;
      consultar(guardado, 'memoria');
    }
  }
})();
