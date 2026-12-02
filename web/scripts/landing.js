/* ==========================================================================
   Void Arcade · comportamiento mínimo de la landing
   1. Cuenta regresiva de la temporada del Pase VOID.
   2. Cierra el menú del celular, abre los plegables en pantallas anchas y
      esconde el botón flotante de WhatsApp donde ya hay otro a la vista.
   3. Clips de video de "El lugar": se descargan y reproducen solo en pantalla.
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

  /* ---------- 2. Menú del celular y botón flotante ----------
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

  // El botón flotante se esconde mientras se vea un bloque con data-sin-flotante (ya trae WhatsApp).
  var wa = document.querySelector('.wa-float');
  if (wa && 'IntersectionObserver' in window) {
    var alaVista = [];
    var ojo = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        alaVista = alaVista.filter(function (x) { return x !== e.target; });
        if (e.isIntersecting) alaVista.push(e.target);
      });
      wa.classList.toggle('is-hidden', alaVista.length > 0);
    });
    document.querySelectorAll('[data-sin-flotante]').forEach(function (b) { ojo.observe(b); });
  }

  /* ---------- 3. Clips de video ----------
     Se bajan completos con fetch y se reproducen desde memoria: Safari exige
     respuestas por rangos (206) y el hosting actual responde siempre 200.
     Autoplay solo si la persona no pidió menos movimiento ni ahorro de datos. */
  var clips = document.querySelectorAll('[data-clip]');
  if (clips.length && 'IntersectionObserver' in window && window.fetch) {
    var red = navigator.connection || {};
    var auto = !window.matchMedia('(prefers-reduced-motion: reduce)').matches && !red.saveData;

    Array.prototype.forEach.call(clips, function (clip) {
      var btn = clip.querySelector('.clip__btn');
      var nombre = clip.querySelector('.clip__caption').textContent;
      var video = null;      // se crea la primera vez que hace falta
      var cargando = false;
      var quiere = auto;     // lo que la persona quiere: reproducir o pausa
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
