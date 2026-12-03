/* ==========================================================================
   Void Arcade — formulario de reservas
   Arma un mensaje de WhatsApp con los datos y abre el chat.
   No envía nada a ningún servidor: todo ocurre en el navegador.
   ========================================================================== */
(function () {
  'use strict';

  var form = document.getElementById('form-reserva');
  if (!form) return;

  var telefono = form.dataset.telefono;   // sale de data/negocio.ts

  var fecha = form.elements.fecha;

  /* No dejar escoger días que ya pasaron, y arrancar en hoy. */
  var hoy = new Date();
  fecha.min = new Date(hoy.getTime() - hoy.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (!fecha.value) fecha.value = fecha.min;

  /* "2026-09-26" -> "26/09/2026", más legible en el chat. */
  function fechaLegible(valor) {
    var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
    return p ? p[3] + '/' + p[2] + '/' + p[1] : valor;
  }

  /* Revisa los datos justo antes de que el navegador valide y muestre el aviso al lado del campo.
     La Party LAN nocturna es la única que empieza después del cierre (o de madrugada). */
  function revisar() {
    var c = form.elements;
    var d = form.dataset;
    var h = c.hora.value;
    var abierto = h >= d.abre && h < d.cierra;
    var noche = c.servicio.value === d.noche;

    c.nombre.setCustomValidity(c.nombre.value.trim() ? '' : 'Escribe tu nombre.');
    fecha.setCustomValidity(!fecha.value ? 'Escoge la fecha.' : fecha.value < fecha.min ? 'Esa fecha ya pasó. Escoge de hoy en adelante.' : '');
    c.hora.setCustomValidity(
      !h ? 'Escoge la hora.'
        : noche && abierto ? 'La Party LAN nocturna empieza después del cierre. Abrimos de ' + d.horario
          : !noche && !abierto ? 'A esa hora está cerrado. Abrimos de ' + d.horario
            : '');
  }
  form.querySelector('[type="submit"]').addEventListener('click', revisar);   // Enter también pasa por aquí

  function mensaje() {
    var d = new FormData(form);
    var nombre = (d.get('nombre') || '').toString().trim();
    var f = (d.get('fecha') || '').toString();
    var hora = (d.get('hora') || '').toString();
    var personas = (d.get('personas') || '').toString();
    var servicio = (d.get('servicio') || '').toString();

    return [
      '¡Hola Void Arcade! Quiero reservar.',
      nombre ? 'Nombre: ' + nombre : '',
      servicio ? 'Servicio: ' + servicio : '',
      f ? 'Fecha: ' + fechaLegible(f) : '',
      hora ? 'Hora: ' + hora : '',
      personas ? 'Personas: ' + personas : ''
    ].filter(Boolean).join('\n');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    document.dispatchEvent(new CustomEvent('void:evento', { detail: 'reserva' }));   // lo cuenta landing.js
    var url = 'https://wa.me/' + telefono + '?text=' + encodeURIComponent(mensaje());

    /* En móvil el deep link abre la app de WhatsApp; en escritorio, WhatsApp Web.
       Si el navegador bloquea la ventana nueva, navegamos en la misma pestaña.
       Ojo: con 'noopener' window.open siempre devuelve null (así lo dice el estándar)
       y la página navegaba además de abrir la pestaña; por eso se corta opener a mano. */
    var w = window.open(url, '_blank');
    if (w) w.opener = null;
    else window.location.href = url;
  });
})();
