/* ==========================================================================
   Void Arcade · comportamiento mínimo de la landing
   1. Cuenta regresiva de la temporada del Pase VOID.
   2. En el celular, muestra la barra de navegación cuando ya pasaste los
      botones del inicio (el link tree).
   3. Clips de video de "El lugar": se descargan y reproducen solo en pantalla.
   Sin dependencias. Si este archivo no carga, la página sigue funcionando:
   el contador queda oculto y la navegación vive en el link tree y el pie.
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

  /* ---------- 2. Barra de navegación y botón flotante ----------
     Mientras el link tree está en pantalla, el botón flotante de WhatsApp se
     esconde (el primer botón ya es WhatsApp y así no tapa los enlaces).
     En el celular, la barra de navegación aparece cuando el link tree quedó arriba. */
  var nav = document.getElementById('nav');
  var tree = document.querySelector('.tree');
  var wa = document.querySelector('.wa-float');
  if (tree && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (entradas) {
      var e = entradas[0];
      var pasado = !e.isIntersecting && e.boundingClientRect.top < 0;
      if (nav) nav.classList.toggle('is-visible', pasado);
      if (wa) wa.classList.toggle('is-hidden', e.isIntersecting);
    }).observe(tree);
  } else if (nav) {
    nav.classList.add('is-visible');
  }

  // En el celular, la pestaña de la página actual puede quedar fuera de la barra: se
  // centra moviendo solo la lista (scrollIntoView podría mover toda la página).
  var actual = document.querySelector('.nav__links a[aria-current]');
  if (actual) {
    var a = actual.getBoundingClientRect();
    var l = actual.parentNode.getBoundingClientRect();
    actual.parentNode.scrollLeft += a.left + a.width / 2 - (l.left + l.width / 2);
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
