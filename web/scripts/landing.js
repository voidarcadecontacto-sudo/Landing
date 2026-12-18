/* ==========================================================================
   Void Arcade · comportamiento mínimo de la landing
   1. Cuenta regresiva de la temporada del Pase VOID.
   2. Cierra el menú del celular y abre los plegables en pantallas anchas.
   3. Quita el botón flotante de WhatsApp de encima de los textos y los campos.
   4. Recuerda "Pausar el movimiento" y detiene lo que no está en pantalla.
   5. Cuenta clics, sin datos de la persona (también en Google Analytics).
   6. Clips de video de "El lugar": se descargan y reproducen solo en pantalla.
   Sin dependencias. Si este archivo no carga, la página sigue funcionando:
   el contador queda oculto y el menú abre igual (es un <details>).
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- 1. Cuenta regresiva ----------
     Las fechas vienen en el HTML (data-start / data-end) con la hora de Bogotá
     (-05:00), así que funciona igual desde cualquier zona horaria.
     Antes de empezar: "arranca en". Durante: "termina en". Después: se oculta. */
  var box = document.getElementById('countdown');
  if (box) {
    var start = Date.parse(box.getAttribute('data-start'));
    var end = Date.parse(box.getAttribute('data-end'));
    var label = box.querySelector('[data-countdown-label]');
    var slots = {};
    ['d', 'h', 'm', 's'].forEach(function (u) {
      slots[u] = box.querySelector('[data-unit="' + u + '"]');
    });
    var shown = {};

    var pintar = function (unidad, valor) {
      var texto = String(valor);
      if (texto.length < 2) texto = '0' + texto;
      if (shown[unidad] === texto) return;
      shown[unidad] = texto;
      var el = slots[unidad];
      el.textContent = '';
      for (var i = 0; i < texto.length; i++) {
        var d = document.createElement('span');
        d.className = 'countdown__digit';
        d.textContent = texto.charAt(i);
        el.appendChild(d);
      }
    };

    var tick = function () {
      var ahora = Date.now();
      if (isNaN(start) || isNaN(end) || ahora > end) {
        box.hidden = true;
        return;
      }
      var antes = ahora < start;
      var meta = antes ? start : end;
      var texto = antes ? 'El Pase VOID arranca en' : 'El Pase VOID termina en';
      if (label.textContent !== texto) label.textContent = texto;

      var seg = Math.max(0, Math.floor((meta - ahora) / 1000));
      pintar('d', Math.floor(seg / 86400));
      pintar('h', Math.floor(seg % 86400 / 3600));
      pintar('m', Math.floor(seg % 3600 / 60));
      pintar('s', seg % 60);
      box.hidden = false;

      // Siguiente cambio de segundo exacto (no se acumula desfase).
      setTimeout(tick, 1000 - (ahora % 1000) + 20);
    };
    tick();
  }

  /* ---------- 2. Menú del celular ----------
     El menú es un <details> y abre sin JavaScript. Aquí solo se cierra al elegir un enlace,
     al tocar fuera o con Escape. */
  var menu = document.querySelector('.nav__menu');
  if (menu) {
    document.addEventListener('click', function (e) {
      if (menu.open && (!menu.contains(e.target) || e.target.closest('a'))) menu.open = false;
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !menu.open) return;
      menu.open = false;
      menu.querySelector('summary').focus();
    });
  }

  // Lo que solo se pliega en el celular ya se ve abierto en pantallas anchas (CSS): aquí se marca
  // abierto de verdad para los lectores de pantalla y sale del recorrido con Tab.
  if (window.matchMedia('(min-width: 640px)').matches) {
    document.querySelectorAll('.pliega--movil').forEach(function (d) {
      d.open = true;
      d.firstElementChild.tabIndex = -1;
    });
  }

  /* ---------- 3. Botón flotante de WhatsApp ----------
     Se esconde apenas vaya a tapar un texto, un enlace o un campo, o sobre un bloque con
     data-sin-flotante (ya trae WhatsApp). Vuelve cuando la página se detiene y hay espacio.
     El menú del celular siempre tiene su enlace de WhatsApp. */
  var wa = document.querySelector('.wa-float');
  if (wa) {
    var rango = document.createRange();
    var tapa = function () {
      var b = wa.getBoundingClientRect();
      var toca = function (r) {
        return r.width > 1 && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
      };
      var estorba = function (el) {
        if (el === document.body || wa.contains(el) || el.closest('[aria-hidden="true"]')) return false;
        if (el.closest('a, button, input, label, summary, [data-sin-flotante]')) return true;
        // El párrafo llega hasta el borde aunque el texto no: se mira cada línea.
        return Array.prototype.some.call(el.childNodes, function (n) {
          if (n.nodeType !== 3 || !n.data.trim()) return false;
          rango.selectNodeContents(n);
          return Array.prototype.some.call(rango.getClientRects(), toca);
        });
      };
      for (var y = b.top; y <= b.bottom; y += b.height / 4) {
        for (var x = b.left; x <= b.right; x += b.width / 2) {
          if (document.elementsFromPoint(x, y).some(estorba)) return true;
        }
      }
      return false;
    };
    var espera, pedido;
    var acomodar = function () {
      wa.classList.toggle('is-hidden', wa !== document.activeElement && tapa());
    };
    var alMover = function () {
      clearTimeout(espera);
      espera = setTimeout(acomodar, 200);
      if (pedido || wa.classList.contains('is-hidden')) return;
      pedido = requestAnimationFrame(function () { pedido = 0; acomodar(); });
    };
    window.addEventListener('scroll', alMover, { passive: true });
    window.addEventListener('resize', alMover);
    // Lo que se abre o aparece sin bajar la página (preguntas, la consulta del Pase)
    if (window.ResizeObserver) new ResizeObserver(alMover).observe(document.body);
    acomodar();
  }

  /* ---------- 4. Movimiento ----------
     El interruptor de la barra (Movimiento.astro) pausa con puro CSS. Aquí se recuerda entre
     páginas y se avisa a los clips. Además, lo que no está en pantalla no se anima. */
  var quieto = document.getElementById('quieto');
  if (quieto) {
    try { quieto.checked = localStorage.getItem('void-quieto') === '1'; } catch (e) { /* modo privado */ }
    quieto.addEventListener('change', function () {
      try { localStorage.setItem('void-quieto', quieto.checked ? '1' : '0'); } catch (e) { /* modo privado */ }
    });
  }
  if ('IntersectionObserver' in window) {
    var descanso = new IntersectionObserver(function (es) {
      es.forEach(function (e) { e.target.classList.toggle('en-descanso', !e.isIntersecting); });
    }, { rootMargin: '100px' });
    document.querySelectorAll('body > header, .banda-caja, main > *, footer').forEach(function (b) { descanso.observe(b); });
  }

  /* ---------- 5. Conteo de clics ----------
     Nuestro conteo lleva solo el tipo de botón, sin cookies ni datos de la persona. Lo recibe
     infra/evento.mjs (misma lista de tipos). Si Google Analytics está activo, también le llega,
     con su cookie, como dice /privacidad/:
       clic_contacto {tipo}  contacto real: whatsapp, llamar, llegar, reserva, resena
       clic_pase             un enlace a /pase/ desde otra página
       clic_red {tipo}       instagram, tiktok, facebook
     Un enlace con data-clic="tipo" manda ese tipo (el botón "Califícanos" usa el mismo enlace de
     Maps que "Cómo llegar"). Si falla, no pasa nada. scripts/reservas.js avisa con "void:evento". */
  var CONTACTO = ['whatsapp', 'llamar', 'llegar', 'reserva', 'resena'];
  var REDES = { 'instagram.com': 'instagram', 'tiktok.com': 'tiktok', 'facebook.com': 'facebook' };
  /** El evento de Google para cada tipo; null = no se cuenta. */
  var eventoDe = function (tipo) {
    if (CONTACTO.indexOf(tipo) >= 0) return 'clic_contacto';
    if (tipo === 'pase') return 'clic_pase';
    for (var d in REDES) if (REDES[d] === tipo) return 'clic_red';
    return null;
  };
  var contar = function (tipo) {
    var evento = eventoDe(tipo);
    if (!evento) return;
    if (window.voidAnalitica) window.voidAnalitica.medir(evento, evento === 'clic_pase' ? {} : { tipo: tipo });
    try {
      navigator.sendBeacon('/api/evento', new Blob([JSON.stringify({ tipo: tipo })], { type: 'application/json' }));
    } catch (e) { /* navegador sin sendBeacon */ }
  };
  /** El tipo de un enlace, o null si no se cuenta. */
  var tipoDe = function (a) {
    var marca = a.getAttribute('data-clic');
    if (marca) return marca;
    if (a.protocol === 'tel:') return 'llamar';
    if (a.hostname === 'wa.me') return 'whatsapp';
    if (a.hostname === 'maps.app.goo.gl') return 'llegar';
    var red = REDES[a.hostname.replace(/^www\./, '')];
    if (red) return red;
    if (a.host === location.host && a.pathname === '/pase/' && location.pathname !== '/pase/') return 'pase';
    return null;
  };
  document.addEventListener('void:evento', function (e) { contar(e.detail); });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[href]');
    var tipo = a && tipoDe(a);
    if (tipo) contar(tipo);
  });

  /* ---------- 6. Clips de video ----------
     Se bajan completos con fetch y se reproducen desde memoria: Safari exige
     respuestas por rangos (206) y el hosting actual responde siempre 200.
     Autoplay solo si la persona no pidió menos movimiento, pausa ni ahorro de datos. */
  var clips = document.querySelectorAll('[data-clip]');
  if (clips.length && 'IntersectionObserver' in window && window.fetch) {
    var red = navigator.connection || {};
    var auto = !window.matchMedia('(prefers-reduced-motion: reduce)').matches && !red.saveData;

    Array.prototype.forEach.call(clips, function (clip) {
      var btn = clip.querySelector('.clip__btn');
      var nombre = clip.querySelector('.clip__caption').textContent;
      var video = null;      // se crea la primera vez que hace falta
      var cargando = false;
      var quiere = auto && !(quieto && quieto.checked);   // lo que la persona quiere: reproducir o pausa
      var visible = false;

      var pintar = function () {
        var activo = !!video && !video.paused;
        clip.classList.toggle('is-playing', activo);
        btn.setAttribute('aria-label', (activo ? 'Pausar' : 'Reproducir') + ' video: ' + nombre);
      };
      var aplicar = function () {
        if (!quiere || !visible) { if (video) video.pause(); return; }
        if (video) {
          var p = video.play();
          if (p && p.catch) p.catch(pintar);   // autoplay bloqueado: queda el botón
          return;
        }
        if (cargando) return;
        cargando = true;
        fetch(clip.getAttribute('data-clip')).then(function (r) {
          if (!r.ok) throw new Error(r.status);
          return r.blob();
        }).then(function (b) {
          var v = document.createElement('video');
          v.className = 'clip__media';
          v.muted = true; v.loop = true; v.playsInline = true;
          v.setAttribute('playsinline', '');
          v.setAttribute('aria-hidden', 'true');  // la foto de abajo ya tiene el texto alt
          v.addEventListener('play', pintar);
          v.addEventListener('pause', pintar);
          v.src = URL.createObjectURL(b);
          clip.insertBefore(v, clip.querySelector('.clip__caption'));
          video = v;
          aplicar();
        }).catch(function () { cargando = false; });   // sin video queda la foto
      };

      if (quieto) quieto.addEventListener('change', function () { quiere = auto && !quieto.checked; aplicar(); });
      btn.hidden = false;
      btn.addEventListener('click', function () {
        quiere = !(video && !video.paused);
        visible = true;
        aplicar();
      });
      new IntersectionObserver(function (es) {
        visible = es[es.length - 1].isIntersecting;
        aplicar();
      }, { threshold: 0.35 }).observe(clip);
    });
  }
})();
