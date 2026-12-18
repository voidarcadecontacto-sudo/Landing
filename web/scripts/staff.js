/* ==========================================================================
   Void Arcade · Panel del equipo (/staff)
   Habla con la API de api/worker.js (contrato en docs/pase-void.md).
   Reglas de oro del panel:
     - Las reglas del Pase las aplica el servidor. Aquí solo se ayuda a no
       equivocarse (botones deshabilitados con su motivo) y se muestra el
       mensaje de error del servidor tal cual.
     - Nada sensible en localStorage (solo las iniciales usadas en este aparato
       y la marca de aparato del equipo): la sesión vive en la cookie HttpOnly.
     - Si la API responde 401, el panel se bloquea y vuelve al ingreso.
   ========================================================================== */
(() => {
  'use strict';

  // ── Utilidades ──────────────────────────────────────────────────────────
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

  /** 'YYYY-MM-DD' → Date UTC a mediodía (sin conversiones de zona). */
  function ymd(s) {
    const [a, m, d] = String(s).split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, d, 12));
  }
  function ymdStr(date) {
    return date.toISOString().slice(0, 10);
  }
  /** ISO UTC → 'YYYY-MM-DD' en Bogotá (UTC−5, sin horario de verano). */
  function isoToYmd(iso) {
    return new Date(Date.parse(iso) - 5 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function addDays(s, n) {
    const d = ymd(s);
    d.setUTCDate(d.getUTCDate() + n);
    return ymdStr(d);
  }
  function mondayOf(s) {
    const d = ymd(s);
    const dow = (d.getUTCDay() + 6) % 7; // lunes = 0
    d.setUTCDate(d.getUTCDate() - dow);
    return ymdStr(d);
  }
  /** "lun 1 dic" (las fechas de negocio ya vienen en hora de Bogotá). */
  function fDate(s, { weekday = true, year = false } = {}) {
    if (!s) return '';
    const d = ymd(s);
    const base = `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`;
    return weekday ? `${DIAS[d.getUTCDay()]} ${base}` : base;
  }
  const horaFmt = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit', hour12: true });
  const fechaHoraFmt = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  /** ISO UTC → "3:40 p. m." en Bogotá. */
  const fTime = (iso) => (iso ? horaFmt.format(new Date(iso)) : '');
  const fDateTime = (iso) => (iso ? fechaHoraFmt.format(new Date(iso)) : '');

  /** '573101234567' → '310 123 4567'. */
  function fPhone(p) {
    if (!p) return '';
    const d = String(p).replace(/^57/, '');
    return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : p;
  }
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  // ── Estado (solo en memoria) ────────────────────────────────────────────
  const state = {
    me: null,
    programa: null, // { start, end, today, active }
    player: null, // detalle del jugador abierto
    lastCreated: null,
    storyPlayer: null, // jugador elegido para registrar historia
    week: null, // lunes de la semana de métricas
    soloYo: false, // admin sin nadie más activo en el equipo
    qty: 1,
  };
  const today = () => state.programa?.today || ymdStr(new Date(Date.now() - 5 * 3600 * 1000));

  // ── API ─────────────────────────────────────────────────────────────────
  class ApiError extends Error {
    constructor(status, message, data) {
      super(message);
      this.status = status;
      this.data = data || {};
      this.handled = false;
    }
  }

  async function api(path, { method = 'GET', body, gate = false } = {}) {
    const opts = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' };
    // Toda escritura va como JSON (el servidor lo exige, incluso sin datos).
    if (method !== 'GET') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body || {});
    }
    let res;
    try {
      res = await fetch(path, opts);
    } catch {
      throw new ApiError(0, 'No hay conexión con el servidor. Revisa el internet de la caja e intenta de nuevo.');
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const err = new ApiError(res.status, (data && data.error) || `El servidor respondió con un error (${res.status}). Intenta de nuevo.`, data);
      if (res.status === 401 && !gate && state.me) {
        err.handled = true;
        lockSession(err.message);
      }
      throw err;
    }
    return data;
  }

  // ── Avisos ──────────────────────────────────────────────────────────────
  const toastBox = $('#toasts');
  function toast(msg, type = 'ok', ms) {
    const el = document.createElement('div');
    el.className = `toast toast--${type}`;
    el.setAttribute('role', type === 'err' ? 'alert' : 'status');
    el.innerHTML = `<p>${esc(msg)}</p><button class="toast__x" type="button" aria-label="Cerrar aviso">×</button>`;
    const close = () => el.remove();
    $('.toast__x', el).addEventListener('click', close);
    // Si algo ya salió bien, los errores anteriores solo estorban.
    if (type === 'ok') $$('.toast--err', toastBox).forEach((t) => t.remove());
    toastBox.prepend(el);
    while (toastBox.children.length > 3) toastBox.lastChild.remove();
    setTimeout(close, ms || (type === 'err' ? 9000 : 4500));
  }
  /** Muestra un error del servidor (tal cual) en un recuadro y en un aviso. */
  function showError(err, box) {
    if (err && err.handled) return;
    const msg = err?.message || String(err);
    if (box) {
      box.textContent = msg;
      box.hidden = false;
    }
    toast(msg, 'err');
  }
  function clearError(box) {
    if (box) {
      box.textContent = '';
      box.hidden = true;
    }
  }

  /** Bloquea un botón mientras corre la acción (evita dobles toques). */
  async function busy(btn, fn) {
    if (btn && btn.dataset.busy === '1') return undefined;
    const els = btn ? [btn] : [];
    els.forEach((b) => {
      b.dataset.busy = '1';
      b.dataset.wasDisabled = b.disabled ? '1' : '';
      b.disabled = true;
      b.setAttribute('aria-busy', 'true');
    });
    try {
      return await fn();
    } finally {
      els.forEach((b) => {
        b.dataset.busy = '';
        if (b.isConnected) {
          b.disabled = b.dataset.wasDisabled === '1';
          b.removeAttribute('aria-busy');
        }
      });
    }
  }

  // ── Diálogo (confirmar, pedir motivo, texto o PIN) ──────────────────────
  const dlg = $('#dlg');
  const dlgForm = $('#dlg-form');
  const dlgFields = { reason: $('#dlg-textarea'), pin: $('#dlg-input'), text: $('#dlg-text') };
  let dlgHandler = null;
  let dlgResolve = null;

  /**
   * openDialog({ title, html, confirmLabel, cancelLabel, danger, field: 'reason'|'pin'|'text', fieldLabel,
   *              onConfirm(value) → Promise }) → Promise<boolean>
   * Si onConfirm lanza un error, se muestra dentro del diálogo y este sigue abierto.
   */
  function openDialog(o) {
    if (dlg.open) closeDialog(false);
    $('#dlg-title').textContent = o.title;
    $('#dlg-body').innerHTML = o.html || '';
    const ok = $('#dlg-ok');
    ok.textContent = o.confirmLabel || 'Confirmar';
    ok.className = `btn btn--lg ${o.danger ? 'btn--danger' : 'btn--primary'}`;
    const cancel = $('#dlg-cancel');
    cancel.hidden = o.cancelLabel === null;
    cancel.textContent = o.cancelLabel || 'Cancelar';
    $('.dlg__actions').classList.toggle('is-single', o.cancelLabel === null);
    $('#dlg-field').hidden = !o.field;
    Object.entries(dlgFields).forEach(([k, el]) => {
      el.hidden = k !== o.field;
      el.value = '';
    });
    const field = dlgFields[o.field];
    $('#dlg-label').textContent = o.fieldLabel || '';
    $('#dlg-label').setAttribute('for', (field || dlgFields.reason).id);
    clearError($('#dlg-error'));
    dlgHandler = o.onConfirm || null;
    dlg.showModal();
    if (field) field.focus();
    else cancel.hidden ? ok.focus() : cancel.focus();
    return new Promise((resolve) => {
      dlgResolve = resolve;
    });
  }
  function closeDialog(result) {
    if (dlg.open) dlg.close();
    const r = dlgResolve;
    dlgResolve = null;
    dlgHandler = null;
    if (r) r(result);
  }
  $('#dlg-cancel').addEventListener('click', () => closeDialog(false));
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeDialog(false);
  });
  dlgForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const field = Object.values(dlgFields).find((el) => !el.hidden);
    const value = field ? field.value.trim() : undefined;
    if (!dlgHandler) return closeDialog(true);
    const handler = dlgHandler;
    clearError($('#dlg-error'));
    await busy($('#dlg-ok'), async () => {
      try {
        await handler(value);
        closeDialog(true);
      } catch (err) {
        if (err.handled) return closeDialog(false);
        $('#dlg-error').textContent = err.message;
        $('#dlg-error').hidden = false;
        // Un PIN rechazado se escribe de nuevo desde cero (evita guardar dígitos sobrantes).
        if (field === dlgFields.pin) field.value = '';
        if (field) field.focus();
      }
    });
  });

  // ── Pantallas ───────────────────────────────────────────────────────────
  const views = { boot: $('#v-boot'), setup: $('#v-setup'), login: $('#v-login'), app: $('#v-app') };
  function showView(name) {
    Object.entries(views).forEach(([k, el]) => {
      el.hidden = k !== name;
    });
  }

  // ── Primer uso ──────────────────────────────────────────────────────────
  // No hay un endpoint que diga "no hay empleados": se pregunta a /setup con un cuerpo vacío.
  // Si ya hay empleados responde 409; si no, 403. Cuando ya hay equipo se recuerda esa
  // respuesta (solo una marca, nada sensible) para no volver a preguntar.
  const FLAG = 'voidStaffSetup';
  const INICIALES = 'voidStaffIniciales'; // las últimas usadas aquí, la más reciente primero
  // Aparato del equipo: lo que mida Google Analytics desde aquí va como tráfico interno, fuera de
  // los informes. Es la misma clave que lee web/scripts/analitica.js (el panel no carga Analytics,
  // pero las páginas públicas del mismo dominio sí). Solo una marca, sin datos de nadie.
  const INTERNO = 'void-interno';
  function readLocal(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  }
  function writeLocal(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* sin almacenamiento: se pregunta o se escribe cada vez */
    }
  }
  function showSetup(msg) {
    showView('setup');
    const box = $('#setup-error');
    if (msg) {
      box.textContent = msg;
      box.hidden = false;
    } else clearError(box);
    $('#setup-key').focus();
  }
  async function decideGate(msg) {
    if (readLocal(FLAG) === 'listo') return showLogin(msg);
    try {
      await api('/api/staff/setup', { method: 'POST', body: {}, gate: true });
      showLogin(msg);
    } catch (err) {
      if (err.status === 403 || err.status === 422) { // 422: así llega el 403 en AWS
        showSetup(/SETUP_KEY/.test(err.message) ? err.message : '');
      } else {
        if (err.status === 409) writeLocal(FLAG, 'listo');
        showLogin(msg);
      }
    }
  }
  $('#to-setup').addEventListener('click', () => showSetup());
  $('#to-login').addEventListener('click', () => showLogin());

  /** Lo que se copia de infra/.secretos-<entorno> suele traer "SETUP_KEY=", comillas o espacios. */
  const limpiarClave = (v) => String(v).trim().replace(/^SETUP_KEY\s*=\s*/i, '').replace(/^["']|["']$/g, '').trim();
  $('#f-setup').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const box = $('#setup-error');
    clearError(box);
    const pin = f.pin.value.trim();
    if (!/^\d{6,8}$/.test(pin)) {
      box.textContent = 'El PIN debe tener entre 6 y 8 dígitos.';
      box.hidden = false;
      return;
    }
    if (pin !== f.pin2.value.trim()) {
      box.textContent = 'Los dos PIN no coinciden. Escríbelos de nuevo.';
      box.hidden = false;
      return;
    }
    busy($('button[type=submit]', f), async () => {
      try {
        const r = await api('/api/staff/setup', {
          method: 'POST',
          gate: true,
          body: { setupKey: limpiarClave(f.setupKey.value), name: f.elements.name.value, initials: f.initials.value, pin },
        });
        f.reset();
        rememberMe(r.staff);
        // El siguiente paso es agregar al equipo: sin cuenta nadie más puede entrar.
        history.replaceState(null, '', '#/equipo');
        await signedIn(r.staff);
        toast(`Listo, ${r.staff.name}. Entras con tus iniciales ${r.staff.initials} y tu PIN. Ahora agrega a tu equipo.`, 'ok', 12000);
      } catch (err) {
        if (err.status === 409) {
          writeLocal(FLAG, 'listo');
          showLogin(err.message);
          return;
        }
        showError(err, box);
      }
    });
  });

  // ── Ingreso: iniciales + PIN ────────────────────────────────────────────
  const iniInput = $('#login-initials');
  const pinInput = $('#pin-input');
  const usedInitials = () => (readLocal(INICIALES) || '').split(',').filter(Boolean);
  function rememberMe(staff) {
    writeLocal(FLAG, 'listo');
    writeLocal(INICIALES, [staff.initials, ...usedInitials().filter((x) => x !== staff.initials)].slice(0, 6).join(','));
  }
  /** Pone las iniciales en el campo y marca su botón. */
  function pickInitials(v) {
    iniInput.value = v;
    $$('#login-quien button').forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === v)));
  }
  function renderInitials() {
    const used = usedInitials();
    $('#login-quien').hidden = used.length < 2;
    $('#login-quien').innerHTML = used.map((x) => `<button type="button" class="btn btn--oscuro quien__btn">${esc(x)}</button>`).join('');
    pickInitials(used[0] || '');
  }
  $('#login-quien').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    clearError($('#login-error'));
    pinInput.value = '';
    renderPin();
    pickInitials(b.textContent);
  });
  iniInput.addEventListener('focus', () => iniInput.select());
  iniInput.addEventListener('mouseup', (e) => e.preventDefault()); // que el clic no quite la selección
  iniInput.addEventListener('input', () => {
    clearError($('#login-error'));
    pickInitials(iniInput.value.toUpperCase().replace(/[^A-ZÁÉÍÓÚÑ]/g, ''));
  });
  const pinForm = $('#f-login');
  function renderPin() {
    const n = pinInput.value.length;
    const slots = Math.max(6, n);
    $('#pin-dots').innerHTML = Array.from({ length: slots }, (_, i) => `<span class="pin__dot${i < n ? ' is-on' : ''}"></span>`).join('');
  }
  function showLogin(msg) {
    state.me = null;
    showView('login');
    const banner = $('#login-banner');
    banner.textContent = msg || '';
    banner.hidden = !msg;
    clearError($('#login-error'));
    pinInput.value = '';
    renderPin();
    renderInitials();
    document.title = 'Panel del equipo | Void Arcade';
  }
  function pressKey(k) {
    clearError($('#login-error'));
    if (k === 'del') pinInput.value = pinInput.value.slice(0, -1);
    else if (/^\d$/.test(k) && pinInput.value.length < 8) pinInput.value += k;
    renderPin();
  }
  $$('.key[data-key]').forEach((b) => b.addEventListener('click', () => pressKey(b.dataset.key)));
  pinInput.addEventListener('input', () => {
    pinInput.value = pinInput.value.replace(/\D/g, '').slice(0, 8);
    renderPin();
  });
  // Teclado físico (tableta con teclado o computador de caja)
  document.addEventListener('keydown', (e) => {
    if (views.login.hidden || e.target === pinInput || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^\d$/.test(e.key)) { // aunque el cursor esté en las iniciales: los dígitos son del PIN
      pressKey(e.key);
      e.preventDefault();
    } else if (e.target === iniInput) {
      return; // letras, borrar y Enter funcionan como en cualquier campo
    } else if (e.key === 'Backspace') {
      pressKey('del');
      e.preventDefault();
    } else if (e.key === 'Enter') {
      pinForm.requestSubmit();
      e.preventDefault();
    }
  });
  pinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const pin = pinInput.value;
    const box = $('#login-error');
    const falta = !iniInput.value ? 'Escribe tus iniciales.' : pin.length < 4 ? 'El PIN tiene entre 4 y 8 dígitos.' : '';
    if (falta) {
      box.textContent = falta;
      box.hidden = false;
      if (!iniInput.value) iniInput.focus();
      return;
    }
    $('#login-banner').hidden = true; // "Sesión cerrada" ya no aplica y confunde junto al error
    busy($('#pin-go'), async () => {
      try {
        const r = await api('/api/staff/login', { method: 'POST', gate: true, body: { initials: iniInput.value, pin } });
        rememberMe(r.staff);
        await signedIn(r.staff);
      } catch (err) {
        pinInput.value = '';
        renderPin();
        pinForm.classList.remove('is-wrong');
        void pinForm.offsetWidth;
        pinForm.classList.add('is-wrong');
        box.textContent = err.message;
        box.hidden = false;
      }
    });
  });

  // ── Sesión ──────────────────────────────────────────────────────────────
  let keepAlive = null;
  async function loadPrograma() {
    try {
      state.programa = await api('/api/pase/programa', { gate: true });
    } catch {
      /* sin programa: se usa la fecha local */
    }
    renderSeason();
  }
  function renderSeason() {
    const pill = $('#season-pill');
    const p = state.programa;
    if (!p) {
      pill.textContent = '';
      return;
    }
    if (p.active) {
      pill.className = 'badge badge--ok';
      pill.textContent = `Temporada hasta ${fDate(p.end, { weekday: false })}`;
    } else if (p.today < p.start) {
      pill.className = 'badge badge--warn';
      pill.textContent = `Arranca ${fDate(p.start, { weekday: false })}`;
    } else {
      pill.className = 'badge badge--danger';
      pill.textContent = 'Temporada terminada';
    }
  }
  /** Admin: si la temporada terminó y siguen guardados datos de clientes, se avisa en todas las páginas. */
  let datosPendientes = 0; // horas gratis sin usar: el diálogo de borrar todo avisa que se pierden
  async function loadDatos() {
    const aviso = $('#aviso-datos');
    aviso.hidden = true;
    if (state.me?.role !== 'admin') return;
    let d;
    try {
      d = await api('/api/staff/datos');
    } catch {
      return; // es solo un aviso: se vuelve a pedir al entrar o abrir Equipo
    }
    const quedan = d.jugadores + d.historias > 0;
    datosPendientes = d.pendientes || 0;
    const cuantos = `${plural(d.jugadores, 'jugador', 'jugadores')} y ${plural(d.historias, 'historia', 'historias')}`;
    aviso.hidden = !(d.terminada && quedan);
    aviso.innerHTML = `La temporada terminó y siguen guardados los datos de ${cuantos}. <a href="#/equipo">Revisar y borrar</a>`;
    $('#datos-borrar').hidden = aviso.hidden;
    $('#datos-texto').textContent = !quedan
      ? 'No hay datos personales de clientes guardados.'
      : d.terminada
        ? `La temporada terminó el ${fDate(d.fin, { year: true })}. Siguen guardados los datos de ${cuantos}.${d.pendientes ? ` Ojo: ${plural(d.pendientes, 'hora gratis sigue', 'horas gratis siguen')} sin usar y sin vencer. Si borras ahora, esas horas ya no se podrán usar.` : ''}`
        : `Hay datos de ${cuantos}. Desde el día siguiente al ${fDate(d.fin, { year: true })}, cuando termina la temporada, aquí podrás borrarlos todos. No se borran solos.`;
  }
  $('#datos-borrar').addEventListener('click', () => {
    openDialog({
      title: '¿Borrar los datos de todos?',
      html: `<p>Se borran nombre, teléfono e Instagram de <strong>todos</strong> los jugadores y de las historias.</p>
        <p>Quedan los conteos de las métricas. Nadie podrá volver a consultar su pase.</p>${datosPendientes ? `
        <p>${plural(datosPendientes, 'hora gratis sin usar ya no se podrá', 'horas gratis sin usar ya no se podrán')} usar.</p>` : ''}
        <p class="banner banner--warn">No se puede deshacer.</p>`,
      field: 'text',
      fieldLabel: 'Para confirmar escribe BORRAR TODO',
      confirmLabel: 'Borrar todo',
      danger: true,
      onConfirm: async (txt) => {
        const r = await api('/api/staff/datos/borrar', { method: 'POST', body: { confirm: txt.toUpperCase() } });
        state.player = null;
        toast(`Datos borrados: ${plural(r.jugadores, 'jugador', 'jugadores')} y ${plural(r.historias, 'historia', 'historias')}.`);
        await loadDatos();
      },
    });
  });

  function seasonWarning() {
    const p = state.programa;
    if (!p || p.active) return '';
    return p.today < p.start
      ? `La temporada del Pase VOID arranca el ${fDate(p.start)}. Puedes registrar jugadores, pero los sellos, canjes e historias solo se aceptan desde esa fecha.`
      : `La temporada terminó el ${fDate(p.end)}. Ya no se registran jugadores, sellos, canjes ni historias.`;
  }
  /** Por qué no se puede sellar, canjear ni registrar historias hoy (texto corto), o '' si se puede. */
  function seasonBlock() {
    const p = state.programa;
    if (!p || p.active) return '';
    return p.today < p.start ? `Arranca el ${fDate(p.start, { weekday: false })}` : 'La temporada terminó';
  }
  /** Después del fin tampoco se registran jugadores (antes del inicio sí). */
  const seasonOver = () => Boolean(state.programa && state.programa.today > state.programa.end);
  /**
   * Deshabilita el botón de enviar de un formulario y explica por qué con un aviso al principio
   * (`texto` vacío lo quita). El servidor igual lo rechaza: esto solo evita llenar el formulario en vano.
   */
  function formSeason(form, texto) {
    let aviso = $('[data-aviso-temporada]', form);
    if (texto && !aviso) {
      form.insertAdjacentHTML('afterbegin', '<p class="banner banner--warn" data-aviso-temporada></p>');
      aviso = $('[data-aviso-temporada]', form);
    }
    if (aviso) {
      aviso.textContent = texto;
      aviso.hidden = !texto;
    }
    $('button[type=submit]', form).disabled = Boolean(texto);
  }

  async function signedIn(staff) {
    state.me = staff;
    writeLocal(INTERNO, '1');
    await loadPrograma();
    $('#who').innerHTML = `<b>${esc(staff.initials)}</b><span>${esc(staff.name)}${staff.role === 'admin' ? ' · admin' : ''}</span>`;
    $('#tab-equipo').hidden = staff.role !== 'admin';
    showView('app');
    clearInterval(keepAlive);
    keepAlive = setInterval(checkSession, 3 * 60 * 1000);
    route();
    loadDatos();
    loadAvisoEquipo();
  }

  /** Admin: mientras sea el único activo, se le recuerda agregar al equipo (sin cuenta nadie entra). */
  function renderAvisoEquipo(lista) {
    if (lista) state.soloYo = state.me?.role === 'admin' && lista.filter((s) => s.active).length <= 1;
    // En la página Equipo ya está el formulario: el aviso solo estorba.
    $('#aviso-equipo').hidden = !state.soloYo || location.hash === '#/equipo';
  }
  async function loadAvisoEquipo() {
    state.soloYo = false;
    renderAvisoEquipo();
    if (state.me?.role !== 'admin') return;
    try {
      renderAvisoEquipo((await api('/api/staff/equipo')).equipo || []);
    } catch {
      /* es solo un aviso */
    }
  }

  /** Cierre automático visible: si la sesión venció, se vuelve al ingreso. */
  function lockSession(msg) {
    clearInterval(keepAlive);
    closeDialog(false);
    state.player = null;
    state.storyPlayer = null;
    showLogin(msg || 'Tu sesión terminó. Ingresa de nuevo.');
  }
  async function checkSession() {
    if (!state.me) return;
    try {
      await api('/api/staff/me');
      await loadPrograma();
    } catch {
      /* el 401 ya bloqueó el panel; otros errores (red) no cierran la sesión */
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkSession();
  });

  $('#btn-logout').addEventListener('click', (e) =>
    busy(e.currentTarget, async () => {
      try {
        await api('/api/staff/logout', { method: 'POST', gate: true });
      } catch {
        /* aunque falle, se sale del panel */
      }
      clearInterval(keepAlive);
      state.player = null;
      state.storyPlayer = null;
      history.replaceState(null, '', '#/jugadores');
      showLogin('Sesión cerrada. Hasta luego.');
    }),
  );

  // ── Rutas (#/...) ───────────────────────────────────────────────────────
  const pages = $$('.page');
  function showPage(id, title) {
    pages.forEach((p) => {
      p.hidden = p.id !== `p-${id}`;
    });
    const tab = $(`#p-${id}`).dataset.tab;
    $$('.tabs__link').forEach((a) => {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    document.title = `${title} | Panel Void Arcade`;
    window.scrollTo(0, 0);
  }

  const ROUTES = [
    [/^#\/jugadores$/, () => pageJugadores()],
    [/^#\/jugadores\/nuevo$/, () => pageNuevo()],
    [/^#\/creado\/(\d+)$/, (m) => pageCreado(Number(m[1]))],
    [/^#\/jugador\/(\d+)$/, (m) => pageJugador(Number(m[1]))],
    [/^#\/jugador\/(\d+)\/editar$/, (m) => pageEditar(Number(m[1]))],
    [/^#\/historias$/, () => pageHistorias()],
    [/^#\/metricas$/, () => pageMetricas()],
    [/^#\/ranking$/, () => pageRanking()],
    [/^#\/equipo$/, () => pageEquipo()],
  ];
  function route() {
    if (!state.me) return;
    renderAvisoEquipo();
    const h = location.hash || '#/jugadores';
    for (const [re, fn] of ROUTES) {
      const m = re.exec(h);
      if (m) {
        if (h === '#/equipo' && state.me.role !== 'admin') break;
        fn(m);
        return;
      }
    }
    location.replace('#/jugadores');
  }
  window.addEventListener('hashchange', route);

  // ── Jugadores: búsqueda ─────────────────────────────────────────────────
  const qInput = $('#q');
  let searchSeq = 0;
  let searchTimer = null;
  function pageJugadores() {
    showPage('jugadores', 'Jugadores');
    search(qInput.value);
    if (window.matchMedia('(min-width: 768px)').matches) qInput.focus();
  }
  async function search(q) {
    const seq = ++searchSeq;
    const status = $('#search-status');
    try {
      const r = await api(`/api/staff/jugadores?q=${encodeURIComponent(q.trim())}`);
      if (seq !== searchSeq) return;
      const list = r.jugadores || [];
      status.textContent = q.trim()
        ? list.length
          ? `${plural(list.length, 'resultado', 'resultados')}${list.length === 20 ? ' (se muestran los primeros 20)' : ''}.`
          : 'No encontramos a nadie con eso. Revisa el dato o crea el jugador.'
        : list.length
          ? 'Últimos jugadores registrados.'
          : 'Aún no hay jugadores. Crea el primero.';
      $('#search-results').innerHTML = list.map(playerRow).join('');
    } catch (err) {
      if (seq === searchSeq) showError(err);
    }
  }
  function playerRow(p) {
    const meta = [p.phone && fPhone(p.phone), p.ig && `@${p.ig}`, p.isMinor && 'Menor de edad'].filter(Boolean).join(' · ');
    return `<li><a class="prow marco" href="#/jugador/${p.id}">
      <span class="prow__code muesca">${esc(p.code)}</span>
      <span class="prow__main"><span class="prow__name">${esc(p.name)}</span><span class="prow__meta">${esc(meta)}</span></span>
    </a></li>`;
  }
  qInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => search(qInput.value), 250);
  });
  $('#f-search').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(searchTimer);
    search(qInput.value);
  });

  // ── Nuevo jugador ───────────────────────────────────────────────────────
  const fNuevo = $('#f-nuevo');
  // Lo que el equipo debe decir al pedir la autorización. Debe coincidir con /privacidad/.
  const avisoDatos = (minor) => minor
    ? 'Dile primero a su mamá, papá o acudiente, en persona: usamos sus datos para sumar sellos, dar premios y armar el ranking, que es público. Ahí sale solo con su número enmascarado (Jugador V-00**), sin su nombre. Es opcional.'
    : 'Dile primero: usamos sus datos para sumar sellos, dar premios y armar el ranking, que es público. Ahí sale con una parte de su @ o de su nombre.';
  function syncMinor() {
    const minor = $('#n-minor').checked;
    $('#n-ig-field').hidden = minor;
    $('#n-minor-help').hidden = !minor;
    $('#n-contact-hint').textContent = minor
      ? 'El teléfono (de un acudiente) es opcional para menores.'
      : 'Escribe al menos el teléfono o el Instagram.';
    // Cambiar de adulto a menor (o al revés) cambia quién autoriza: se vuelve a preguntar.
    $('#n-consent').checked = false;
    $('#n-consent-title').textContent = minor ? 'Su acudiente autoriza guardar sus datos' : 'El jugador autoriza guardar sus datos';
    $('#n-consent-text').textContent = avisoDatos(minor);
    if (minor) $('#n-ig').value = '';
  }
  $('#n-minor').addEventListener('change', syncMinor);
  function pageNuevo() {
    showPage('nuevo', 'Nuevo jugador');
    clearError($('#nuevo-error'));
    fNuevo.reset(); // nunca quedan datos del cliente anterior
    // Si la búsqueda parecía un dato, se sugiere en el formulario.
    const q = qInput.value.trim();
    if (q) {
      if (q.startsWith('@')) fNuevo.ig.value = q;
      else if (/^[+\d\s().-]{7,}$/.test(q)) fNuevo.phone.value = q;
      else if (!/^v-?\d+$/i.test(q)) fNuevo.elements.name.value = q;
    }
    syncMinor();
    formSeason(fNuevo, seasonOver() ? seasonWarning() : '');
    fNuevo.elements.name.focus();
  }
  fNuevo.addEventListener('submit', (e) => {
    e.preventDefault();
    const box = $('#nuevo-error');
    clearError(box);
    const isMinor = $('#n-minor').checked;
    const body = { name: fNuevo.elements.name.value.trim(), isMinor, consent: $('#n-consent').checked };
    if (fNuevo.phone.value.trim()) body.phone = fNuevo.phone.value.trim();
    if (!isMinor && fNuevo.ig.value.trim()) body.ig = fNuevo.ig.value.trim();
    busy($('button[type=submit]', fNuevo), async () => {
      try {
        const d = await api('/api/staff/jugadores', { method: 'POST', body });
        fNuevo.reset();
        syncMinor();
        qInput.value = '';
        state.lastCreated = d;
        state.player = d;
        location.hash = `#/creado/${d.player.id}`;
      } catch (err) {
        showError(err, box);
        if (err.status === 409 && err.data.id) {
          box.insertAdjacentHTML('beforeend', `<br><a class="btn btn--oscuro btn--sm" href="#/jugador/${Number(err.data.id)}">Abrir la ficha de ese jugador</a>`);
        }
      }
    });
  });

  async function pageCreado(id) {
    let d = state.lastCreated;
    if (!d || d.player.id !== id) {
      try {
        d = await api(`/api/staff/jugadores/${id}`);
      } catch (err) {
        showError(err);
        return;
      }
    }
    showPage('creado', `Jugador ${d.player.code}`);
    $('#c-name').textContent = d.player.name;
    $('#c-code').textContent = d.player.code;
    $('#c-extra').textContent = d.player.isMinor
      ? 'Es menor de edad: este número de bono es su identificación para la tarjeta y las historias.'
      : `También puede consultar con ${d.player.ig ? `su Instagram @${d.player.ig}` : 'su teléfono'}.`;
    $('#c-open').href = `#/jugador/${id}`;
    $('#c-open').focus();
  }

  // ── Ficha del jugador ───────────────────────────────────────────────────
  async function pageJugador(id) {
    showPage('jugador', 'Ficha del jugador');
    if (!state.player || state.player.player.id !== id) {
      $('#ficha').innerHTML = '<p class="note">Cargando la ficha…</p>';
      state.player = null;
    } else {
      renderFicha();
    }
    try {
      const d = await api(`/api/staff/jugadores/${id}`);
      state.player = d;
      state.qty = 1;
      renderFicha();
    } catch (err) {
      if (!err.handled) {
        $('#ficha').innerHTML = `<a class="back" href="#/jugadores">Jugadores</a><p class="form-error">${esc(err.message)}</p>`;
      }
    }
  }

  const ICON = (id) => `<svg aria-hidden="true" width="32" height="32" shape-rendering="crispEdges" fill="currentColor"><use href="#${id}"/></svg>`;
  const STATUS = {
    activa: ['badge--ok', 'Activa'],
    vencida: ['badge--danger', 'Vencida'],
    completada: ['', 'Completada'],
  };
  const PRIZE_TXT = { 3: 'Bebida + 1 hora de juego', 5: 'Ramen + 2 horas de juego' };

  function renderSlots(card) {
    const sellos = card ? card.stamps : [];
    return Array.from({ length: 5 }, (_, i) => {
      const s = sellos[i];
      if (s) {
        const label = s.kind === 'horas' ? '2 horas pagadas' : 'Comida';
        return `<li class="stamp stamp--${s.kind}" title="${esc(label)} · ${esc(fDate(s.date))}"><span class="visually-hidden">Sello ${i + 1}: ${esc(label)}, ${esc(fDate(s.date))}</span>${ICON(s.kind === 'horas' ? 'i-clock' : 'i-food')}</li>`;
      }
      const prize = i === 2 || i === 4;
      return `<li class="stamp${prize ? ' stamp--prize' : ''}"><span class="visually-hidden">Casilla ${i + 1} vacía${prize ? ', premio' : ''}</span><span aria-hidden="true">${i + 1}</span></li>`;
    }).join('');
  }

  function prizeState(v) {
    if (v === 'disponible') return '<span class="prize-state is-ok">Disponible</span>';
    if (v === 'canjeado') return '<span class="prize-state is-done">Canjeado</span>';
    return '<span class="prize-state">Bloqueado</span>';
  }

  function canVoid(s) {
    if (s.voidedAt) return false;
    if (state.me.role === 'admin') return true;
    return s.staffId === state.me.id && s.visitDate === state.player.today.date;
  }
  /** Premio canjeado que este sello respalda (5 o 3), o 0. Anularlo lo dejaría sin sus sellos. */
  function prizeBacked(s) {
    const k = state.player.cards.find((x) => x.id === s.cardId);
    if (!k || s.voidedAt) return 0;
    if (k.prize5 === 'canjeado' && k.total - 1 < 5) return 5;
    if (k.prize3 === 'canjeado' && k.total - 1 < 3) return 3;
    return 0;
  }

  function renderFicha() {
    const d = state.player;
    if (!d) return;
    const p = d.player;
    const c = d.card;
    const t = d.today;
    document.title = `${p.name} (${p.code}) | Panel Void Arcade`;
    const meta = [
      p.phone && `<span>Tel. <b>${esc(fPhone(p.phone))}</b></span>`,
      p.ig && `<span>IG <b>@${esc(p.ig)}</b></span>`,
      p.isMinor && '<span class="badge badge--warn">Menor de edad</span>',
      `<span>Alias público <b>${esc(p.alias)}</b></span>`,
      p.consentAt && `<span>Autorizó datos <b>${esc(fDate(isoToYmd(p.consentAt), { weekday: false, year: true }))}</b> (${esc(p.consentBy || '?')})</span>`,
    ].filter(Boolean);
    const season = d.season;
    const seasonTxt = `Temporada: <b>${plural(season.stamps, 'sello', 'sellos')}</b>${season.rank ? ` · puesto <b>#${season.rank}</b>` : ''} · ${plural(season.cardsCompleted, 'tarjeta completada', 'tarjetas completadas')}`;

    // Hoy
    const dots = Array.from({ length: 2 }, (_, i) => `<span class="today__dot${i < t.stampsToday ? ' is-on' : ''}"></span>`).join('');
    const todayFlags = [
      t.storyToday && '<span class="badge badge--accent">Hoy recibió premio de historia</span>',
      t.redemptionToday && '<span class="badge badge--accent">Hoy canjeó premio del Pase</span>',
    ].filter(Boolean).join(' ');

    // Tarjeta
    let cardHtml;
    if (c) {
      const [cls, label] = STATUS[c.status] || ['', c.status];
      cardHtml = `
        <div class="stamp-card">
          <div class="stamp-card__head">
            <div>
              <p class="stamp-card__name">Tarjeta n.º ${c.seq}</p>
              <p class="stamp-card__sub">Entregada ${esc(fDate(isoToYmd(c.issuedAt)))} · vence ${esc(fDate(c.expiresAt))}</p>
            </div>
            <span class="badge ${cls}">${label}</span>
          </div>
          <ol class="stamp-card__slots">${renderSlots(c)}</ol>
          <p class="stamp-card__count"><span>Sellos <b>${c.total}/5</b></span><span>Horas <b>${c.horas}</b> (máx. 3)</span><span>Comida <b>${c.comida}</b> (mín. 2 para el de 5)</span></p>
          <dl class="stamp-card__prizes">
            <div><dt>Premio de 3</dt><dd>Bebida + 1 hora</dd><dd>${prizeState(c.prize3)}</dd></div>
            <div><dt>Premio de 5</dt><dd>Ramen + 2 horas</dd><dd>${prizeState(c.prize5)}</dd></div>
          </dl>
          <p class="stamp-card__missing">${esc(c.missing)}</p>
        </div>`;
    } else {
      const last = d.cards[d.cards.length - 1];
      cardHtml = `
        <div class="stamp-card">
          <p class="stamp-card__name">Sin tarjeta activa</p>
          <ol class="stamp-card__slots">${renderSlots(null)}</ol>
          <p class="stamp-card__missing">${last ? `Su tarjeta n.º ${last.seq} está ${last.status === 'vencida' ? 'vencida' : 'completada'}. ` : ''}${seasonOver() ? 'La temporada terminó: ya no se entregan tarjetas.' : seasonBlock() ? `${seasonBlock()}: desde ese día, con el primer sello se le entrega su tarjeta.` : 'Con el próximo sello se le entrega una tarjeta nueva automáticamente.'}</p>
        </div>`;
    }

    // Sellos: botones
    const remaining = t.remainingToday;
    const stampBlocked = remaining <= 0;
    // Con tarjeta activa se avisa antes de tocar; sin tarjeta, el servidor entrega una nueva.
    const horasFull = Boolean(c && c.horas >= 3);
    const cardFull = Boolean(c && c.total >= 5);
    // Fuera de temporada el servidor rechaza sellos, canjes e historias: los botones no se ofrecen.
    const closed = seasonBlock();
    const noDouble = remaining < 2 || Boolean(c && c.total >= 4) || Boolean(closed);
    if (noDouble) state.qty = 1;
    // La fila de cantidad siempre está (deshabilitada si no aplica) para que los
    // botones grandes no cambien de lugar entre un toque y otro.
    const qtyHtml = `<div class="qty" role="radiogroup" aria-label="Cantidad de sellos">
          <span class="field__label">Cantidad</span>
          <label class="option"><input type="radio" name="qty" value="1"${state.qty === 1 ? ' checked' : ''}${stampBlocked || cardFull || closed ? ' disabled' : ''}><span>1 sello</span></label>
          <label class="option"><input type="radio" name="qty" value="2"${state.qty === 2 ? ' checked' : ''}${noDouble ? ' disabled' : ''}><span>2 sellos (x2)</span></label>
        </div>`;
    const warn = seasonWarning();

    // Premios: botones
    const prizeBtn = (tier) => {
      const st = c ? c[`prize${tier}`] : 'bloqueado';
      let reason = '';
      if (closed) reason = `${closed}.`;
      else if (!c) reason = 'Sin tarjeta activa.';
      else if (st === 'canjeado') reason = 'Ya se canjeó en esta tarjeta.';
      else if (st === 'bloqueado') reason = tier === 3 ? `Necesita 3 sellos (tiene ${c.total}).` : `Necesita 5 sellos y mínimo 2 de comida (tiene ${c.total} y ${c.comida}).`;
      else if (t.storyToday) reason = 'Hoy recibió premio de historia: canjea en su próxima visita.';
      const ready = st === 'disponible' && !t.storyToday && !closed;
      return `<button type="button" class="btn prizebtn${ready ? ' btn--primary' : ''}" data-tier="${tier}"${ready ? '' : ' disabled'}>
        <span class="prizebtn__n">${tier}</span>
        <span class="prizebtn__txt"><b>Canjear premio de ${tier}</b><span>${ready ? PRIZE_TXT[tier] : esc(reason)}</span></span>
      </button>`;
    };

    // Lista de sellos (más recientes primero)
    const stamps = [...d.stamps].reverse();
    const stampRows = stamps.length
      ? stamps.map((s) => `
        <li class="row marco${s.voidedAt ? ' is-void' : ''}">
          <span class="tag muesca tag--${s.kind}">${s.kind === 'horas' ? 'Horas' : 'Comida'}</span>
          <div class="row__main">
            <span class="row__title">${esc(fDate(s.visitDate))} · ${esc(fTime(s.createdAt))}</span>
            <span class="row__meta">Tarjeta n.º ${s.cardSeq} · puso ${esc(s.staff || '?')}${s.voidedAt ? ` · anulado por ${esc(s.voidedBy || '?')}: ${esc(s.voidReason)}` : ''}</span>
          </div>
          ${canVoid(s) && prizeBacked(s) ? `<div class="row__side"><span class="note">No se puede anular: el premio de ${prizeBacked(s)} sellos ya se entregó con este sello</span></div>` : ''}
          ${canVoid(s) && !prizeBacked(s) ? `<div class="row__side"><button type="button" class="btn btn--oscuro btn--sm" data-void="${s.id}">Anular</button></div>` : ''}
        </li>`).join('')
      : '<li class="rows__empty">Aún no tiene sellos.</li>';

    const cardRows = [...d.cards].reverse().map((k) => {
      const [cls, label] = STATUS[k.status] || ['', k.status];
      return `<li class="row marco">
        <div class="row__main">
          <span class="row__title">Tarjeta n.º ${k.seq} · ${k.total}/5 sellos</span>
          <span class="row__meta">${k.horas} de horas, ${k.comida} de comida · entregada ${esc(fDate(isoToYmd(k.issuedAt)))} · vence ${esc(fDate(k.expiresAt))}${k.completedAt ? ` · completada ${esc(fDateTime(k.completedAt))}` : ''}</span>
          <span class="row__meta">Premio de 3: ${esc(k.prize3)} · Premio de 5: ${esc(k.prize5)}</span>
        </div>
        <div class="row__side"><span class="badge ${cls}">${label}</span></div>
      </li>`;
    }).join('');

    const redRows = d.redemptions.length
      ? [...d.redemptions].reverse().map((r) => `<li class="row marco"><div class="row__main">
          <span class="row__title">Premio de ${r.tier} · ${esc(PRIZE_TXT[r.tier])}</span>
          <span class="row__meta">${esc(fDate(r.visitDate))} · ${esc(fTime(r.createdAt))} · tarjeta n.º ${r.cardSeq} · entregó ${esc(r.staff || '?')}</span>
        </div></li>`).join('')
      : '<li class="rows__empty">Aún no ha canjeado premios.</li>';

    const storyRows = d.stories.length ? d.stories.map(storyRow).join('') : '<li class="rows__empty">No tiene historias registradas.</li>';

    $('#ficha').innerHTML = `
      <div class="ficha">
        <a class="back" href="#/jugadores">Jugadores</a>
        <header class="phead">
          <div class="phead__top">
            <h1 class="phead__name">${esc(p.name)}</h1>
            <span class="phead__code muesca" aria-label="Código ${esc(p.code)}">${esc(p.code)}</span>
          </div>
          <p class="phead__meta">${meta.join('')}<span>${seasonTxt}</span></p>
          <div class="actions">
            <a class="btn btn--oscuro btn--sm" href="#/jugador/${p.id}/editar">Editar datos</a>
            <button class="btn btn--oscuro btn--sm" type="button" id="f-story"${closed ? ` disabled title="${esc(closed)}: no se registran historias"` : ''}>Historia de Instagram</button>
            ${p.consentAt ? '' : '<button class="btn btn--oscuro btn--sm" type="button" id="f-consent">Registrar autorización</button>'}
          </div>
        </header>

        ${p.consentAt ? '' : `<p class="banner banner--warn">Falta la autorización ${p.isMinor ? 'de su acudiente' : 'del jugador'} para guardar sus datos. Pídesela en esta visita.</p>`}

        ${warn ? `<p class="banner banner--warn">${esc(warn)}</p>` : ''}

        <div class="today marco" aria-label="Sellos de hoy">
          <span class="today__dots" aria-hidden="true">${dots}</span>
          <p class="today__text">Hoy: ${plural(t.stampsToday, 'sello', 'sellos')} · ${remaining > 0 ? `le ${remaining === 1 ? 'queda' : 'quedan'} ${plural(remaining, 'sello', 'sellos')}` : 'ya no le quedan sellos'}<span>Máximo 2 sellos por visita (${esc(fDate(t.date))}).</span></p>
          ${todayFlags}
        </div>

        <div class="fgrid">
          ${cardHtml}
          <div class="block">
            <section class="panel marco" aria-labelledby="t-sellar">
              <h2 class="panel__title" id="t-sellar">Poner sello</h2>
              ${qtyHtml}
              <div class="bigbtns">
                <button type="button" class="btn btn--primary bigbtn" data-kind="horas"${closed || stampBlocked || horasFull || cardFull ? ' disabled' : ''}>${ICON('i-clock')}2 horas pagadas<small>${closed ? esc(closed) : horasFull ? 'Ya tiene 3 de horas (máx.)' : 'Las horas gratis no suman'}</small></button>
                <button type="button" class="btn btn--ghost bigbtn" data-kind="comida"${closed || stampBlocked || cardFull ? ' disabled' : ''}>${ICON('i-food')}Comida ≥ $20.000<small>${closed ? esc(closed) : 'El valor de un ramen o más'}</small></button>
              </div>
              ${!closed && stampBlocked ? '<p class="banner banner--warn">Ya tiene 2 sellos hoy. El próximo sello va en su siguiente visita.</p>' : ''}
              ${!closed && !stampBlocked && cardFull ? '<p class="banner banner--warn">La tarjeta ya tiene 5 sellos. Canjea el premio de 5 para entregarle una tarjeta nueva.</p>' : ''}
              ${!closed && !stampBlocked && !cardFull && horasFull ? '<p class="banner">La tarjeta ya tiene 3 sellos de horas (el máximo). Los que faltan son de comida.</p>' : ''}
            </section>
            <section class="panel marco" aria-labelledby="t-premios">
              <h2 class="panel__title" id="t-premios">Premios</h2>
              <div class="prizebtns">${prizeBtn(3)}${prizeBtn(5)}</div>
              <p class="banner banner--pos">Todo premio se registra en caja (POS) como <strong>venta con 100% de descuento</strong>.</p>
            </section>
          </div>
        </div>

        <section class="block" aria-labelledby="t-sellos">
          <h2 class="block__title" id="t-sellos">Sellos</h2>
          <p class="note">${state.me.role === 'admin' ? 'Como admin puedes anular cualquier sello.' : 'Puedes anular los sellos que pusiste tú hoy. Para otros, pídele a un admin.'} Anular no borra nada: queda el registro con el motivo.</p>
          <ul class="rows">${stampRows}</ul>
        </section>

        <section class="block" aria-labelledby="t-canjes">
          <h2 class="block__title" id="t-canjes">Premios canjeados</h2>
          <ul class="rows">${redRows}</ul>
        </section>

        <section class="block" aria-labelledby="t-hist">
          <h2 class="block__title" id="t-hist">Historias de Instagram</h2>
          <ul class="rows">${storyRows}</ul>
        </section>

        <section class="block" aria-labelledby="t-tarjetas">
          <h2 class="block__title" id="t-tarjetas">Historial de tarjetas</h2>
          <ul class="rows">${cardRows || '<li class="rows__empty">Sin tarjetas.</li>'}</ul>
        </section>
        ${state.me.role === 'admin' ? '<div class="actions"><button class="btn btn--danger btn--sm" type="button" id="f-erase">Borrar sus datos personales</button></div>' : ''}
      </div>`;
  }

  // Delegación de eventos en la ficha
  $('#ficha').addEventListener('change', (e) => {
    if (e.target.name === 'qty') state.qty = Number(e.target.value);
  });
  $('#ficha').addEventListener('click', (e) => {
    const kindBtn = e.target.closest('[data-kind]');
    if (kindBtn) return addStamp(kindBtn);
    const tierBtn = e.target.closest('[data-tier]');
    if (tierBtn) return redeem(Number(tierBtn.dataset.tier));
    const voidBtn = e.target.closest('[data-void]');
    if (voidBtn) return voidStamp(Number(voidBtn.dataset.void));
    const useBtn = e.target.closest('[data-use]');
    if (useBtn) return useStory(Number(useBtn.dataset.use), useBtn.dataset.who, () => pageJugador(state.player.player.id));
    if (e.target.closest('#f-consent')) return addConsent();
    if (e.target.closest('#f-erase')) return erasePlayer();
    if (e.target.closest('#f-story')) {
      state.storyPlayer = state.player.player;
      location.hash = '#/historias';
    }
    return undefined;
  });

  function addStamp(btn) {
    const d = state.player;
    const kind = btn.dataset.kind;
    const count = state.qty === 2 && d.today.remainingToday >= 2 ? 2 : 1;
    // Mientras se guarda, se bloquean los dos botones de sello.
    const both = $$('[data-kind]', $('#ficha'));
    if (both.some((b) => b.dataset.busy === '1')) return;
    both.forEach((b) => {
      b.dataset.busy = '1';
      b.disabled = true;
    });
    (async () => {
      try {
        const nd = await api('/api/staff/sellos', { method: 'POST', body: { playerId: d.player.id, kind, count } });
        state.player = nd;
        state.qty = 1;
        renderFicha();
        const que = kind === 'horas' ? 'horas' : 'comida';
        let msg = `${count === 2 ? '2 sellos' : 'Sello'} de ${que} ${count === 2 ? 'puestos' : 'puesto'} a ${nd.player.name}.`;
        if (nd.card) {
          msg += ` Tarjeta: ${nd.card.total}/5.`;
          if (nd.card.prize5 === 'disponible') msg += ' Ya puede canjear el premio de 5.';
          else if (nd.card.prize3 === 'disponible') msg += ' Ya puede canjear el premio de 3.';
        }
        toast(msg);
      } catch (err) {
        showError(err);
        both.forEach((b) => {
          b.dataset.busy = '';
        });
        renderFicha();
      }
    })();
  }

  function redeem(tier) {
    const d = state.player;
    const c = d.card;
    const lost = tier === 5 && c && c.prize3 === 'disponible';
    openDialog({
      title: `¿Canjear el premio de ${tier}?`,
      html: `<p>Jugador: <strong>${esc(d.player.name)} (${esc(d.player.code)})</strong></p>
        <p>Entrega: <strong>${esc(PRIZE_TXT[tier])}</strong>.</p>
        ${tier === 5 ? '<p>La tarjeta se cierra y se le entrega una nueva automáticamente.</p>' : '<p>La tarjeta sigue abierta para llegar a 5.</p>'}
        ${lost ? '<p class="banner banner--warn">El premio de 3 de esta tarjeta no se ha canjeado. Si canjeas el de 5, la tarjeta se cierra y el de 3 se pierde. Si lo quiere, cancela y canjea primero el de 3.</p>' : ''}
        <p class="banner banner--pos">Regístralo en caja como <strong>venta con 100% de descuento</strong>.</p>`,
      confirmLabel: 'Sí, canjear',
      onConfirm: async () => {
        const r = await api('/api/staff/canjes', { method: 'POST', body: { playerId: d.player.id, tier } });
        state.player = r;
        renderFicha();
        setTimeout(() => {
          openDialog({
            title: 'Premio canjeado',
            html: `<p class="banner banner--ok">Entrega: ${esc(r.redeemed.prize)}.</p>
              ${r.redeemed.newCard ? `<p>Se entregó la tarjeta n.º ${r.card ? r.card.seq : ''} nueva.</p>` : ''}
              <p>${esc(r.aviso)}</p>`,
            confirmLabel: 'Listo, ya lo registré en caja',
            cancelLabel: null,
          });
        }, 0);
      },
    });
  }

  function voidStamp(id) {
    const s = state.player.stamps.find((x) => x.id === id);
    if (!s) return;
    openDialog({
      title: '¿Anular este sello?',
      html: `<p>Sello de <strong>${s.kind === 'horas' ? '2 horas pagadas' : 'comida'}</strong> del ${esc(fDate(s.visitDate))} a las ${esc(fTime(s.createdAt))} (puso ${esc(s.staff || '?')}).</p>
        <p>No se borra: queda marcado como anulado con tu nombre y el motivo.</p>`,
      field: 'reason',
      fieldLabel: 'Motivo (obligatorio)',
      confirmLabel: 'Anular sello',
      danger: true,
      onConfirm: async (reason) => {
        if (!reason || reason.length < 3) throw new Error('Escribe el motivo de la anulación.');
        const d = await api(`/api/staff/sellos/${id}/anular`, { method: 'POST', body: { reason } });
        state.player = d;
        renderFicha();
        toast('Sello anulado.');
      },
    });
  }

  function addConsent() {
    const p = state.player.player;
    openDialog({
      title: p.isMinor ? '¿Su acudiente autoriza guardar sus datos?' : '¿Autoriza guardar sus datos?',
      html: `<p><strong>${esc(p.name)} (${esc(p.code)})</strong></p>
        <p>${avisoDatos(p.isMinor)}</p>
        <p>Muéstrale la <a href="/privacidad/" target="_blank" rel="noopener">política de privacidad</a>.</p>
        <p>Queda registrado con la fecha y tus iniciales. Si no autoriza, pídele a un admin que borre sus datos.</p>`,
      confirmLabel: 'Sí, autoriza',
      onConfirm: async () => {
        state.player = await api(`/api/staff/jugadores/${p.id}`, { method: 'PATCH', body: { consent: true } });
        renderFicha();
        toast('Autorización registrada.');
      },
    });
  }

  function erasePlayer() {
    const p = state.player.player;
    openDialog({
      title: '¿Borrar sus datos personales?',
      html: `<p>Se borran el nombre, el teléfono y el Instagram de <strong>${esc(p.name)} (${esc(p.code)})</strong>, también en sus historias.</p>
        <p>Pierde su tarjeta y sus sellos. Si tiene una hora gratis sin usar, ya no se podrá usar. En las métricas solo quedan los conteos.</p>
        <p class="banner banner--warn">No se puede deshacer.</p>`,
      field: 'text',
      fieldLabel: `Para confirmar escribe su código: ${p.code}`,
      confirmLabel: 'Borrar sus datos',
      danger: true,
      onConfirm: async (txt) => {
        await api(`/api/staff/jugadores/${p.id}/borrar`, { method: 'POST', body: { confirm: txt } });
        state.player = null;
        state.lastCreated = null;
        state.storyPlayer = null;
        toast(`Datos de ${p.code} borrados.`);
        location.hash = '#/jugadores';
        loadDatos();
      },
    });
  }

  // ── Editar datos ────────────────────────────────────────────────────────
  const fEditar = $('#f-editar');
  let editId = null;
  async function pageEditar(id) {
    showPage('editar', 'Editar datos');
    clearError($('#editar-error'));
    editId = id;
    $('#e-back').href = `#/jugador/${id}`;
    let d = state.player;
    if (!d || d.player.id !== id) {
      try {
        d = await api(`/api/staff/jugadores/${id}`);
        state.player = d;
      } catch (err) {
        showError(err, $('#editar-error'));
        return;
      }
    }
    const p = d.player;
    fEditar.elements.name.value = p.name;
    fEditar.phone.value = fPhone(p.phone);
    fEditar.ig.value = p.ig ? `@${p.ig}` : '';
    $('#e-ig-field').hidden = p.isMinor;
    $('#e-hint').textContent = p.isMinor
      ? 'Es menor de edad: no se guarda Instagram. El teléfono es opcional.'
      : 'Deja un campo vacío para borrarlo. Debe quedar al menos el teléfono o el Instagram.';
    fEditar.elements.name.focus();
  }
  fEditar.addEventListener('submit', (e) => {
    e.preventDefault();
    const box = $('#editar-error');
    clearError(box);
    const p = state.player?.player;
    const body = { name: fEditar.elements.name.value.trim(), phone: fEditar.phone.value.trim() };
    if (p && !p.isMinor) body.ig = fEditar.ig.value.trim();
    busy($('button[type=submit]', fEditar), async () => {
      try {
        const d = await api(`/api/staff/jugadores/${editId}`, { method: 'PATCH', body });
        state.player = d;
        toast('Datos guardados.');
        location.hash = `#/jugador/${editId}`;
      } catch (err) {
        showError(err, box);
      }
    });
  });

  // ── Historias de Instagram ──────────────────────────────────────────────
  const fHist = $('#f-historia');
  function storyWho(h) {
    if (h.playerName) return `${h.playerName} (${h.playerCode})${h.ig ? ` · @${h.ig}` : ''}`;
    return h.ig ? `@${h.ig}` : 'Datos borrados';
  }
  function storyRow(h) {
    const st = {
      pendiente: ['badge--warn', 'Hora pendiente'],
      usada: ['', 'Usada'],
      vencida: ['badge--danger', 'Vencida'],
      borrada: ['', 'Sin dueño'],
    }[h.status] || ['', h.status];
    const venceHoy = h.status === 'pendiente' && h.expiresOn === today();
    const extra = [
      h.withDrink && 'con bebida',
      h.firstVisit && 'primera visita',
    ].filter(Boolean).join(' · ');
    return `<li class="row marco">
      <div class="row__main">
        <span class="row__title">${esc(storyWho(h))}</span>
        <span class="row__meta">${esc(h.station)} · ${esc(fDate(h.visitDate))} ${esc(fTime(h.createdAt))} · registró ${esc(h.staff || '?')}${extra ? ` · ${esc(extra)}` : ''}</span>
        <span class="row__meta">${h.status === 'usada' ? `Hora usada ${esc(fDateTime(h.usedAt))} (${esc(h.usedBy || '?')})` : h.status === 'borrada' ? 'Sus datos se borraron: la hora gratis ya no se puede usar.' : `Usar hasta ${esc(fDate(h.expiresOn))}${venceHoy ? ' (vence hoy)' : ''}`}</span>
      </div>
      <div class="row__side">
        <span class="badge ${st[0]}">${st[1]}</span>
        ${h.status === 'pendiente' ? `<button type="button" class="btn btn--primary btn--sm" data-use="${h.id}" data-who="${esc(storyWho(h))}">Marcar usada</button>` : ''}
        ${!h.playerId && h.ig && state.me.role === 'admin' ? `<button type="button" class="btn btn--oscuro btn--sm" data-forget="${h.id}" data-who="${esc(storyWho(h))}"${h.status === 'pendiente' ? ' data-pending' : ''}>Borrar su @</button>` : ''}
      </div>
    </li>`;
  }

  function useStory(id, who, after) {
    openDialog({
      title: '¿Marcar la hora gratis como usada?',
      html: `<p>Historia de <strong>${esc(who)}</strong>.</p><p>Hazlo cuando ya esté jugando su hora gratis. No se puede deshacer.</p>`,
      confirmLabel: 'Sí, marcar usada',
      onConfirm: async () => {
        await api(`/api/staff/historias/${id}/usar`, { method: 'POST' });
        toast('Hora gratis marcada como usada.');
        after();
      },
    });
  }

  function forgetStory(id, who, pending) {
    openDialog({
      title: '¿Borrar su Instagram?',
      html: `<p>La historia de <strong>${esc(who)}</strong> queda sin cuenta. Sigue contando en las métricas.</p>${pending ? '<p>Su hora gratis sin usar ya no se podrá usar: no se sabrá de quién es.</p>' : ''}<p class="banner banner--warn">No se puede deshacer.</p>`,
      confirmLabel: 'Sí, borrar',
      danger: true,
      onConfirm: async () => {
        await api(`/api/staff/historias/${id}/borrar-cuenta`, { method: 'POST' });
        toast('Instagram borrado.');
        loadStories();
      },
    });
  }

  function syncStoryForm() {
    const p = state.storyPlayer;
    const picked = $('#h-player');
    if (p) {
      picked.hidden = false;
      picked.innerHTML = `<div class="picked__main">Jugador: <b>${esc(p.name)} (${esc(p.code)})</b>${p.isMinor ? ' · <span class="badge badge--warn">Menor</span>' : p.ig ? ` · @${esc(p.ig)}` : ' · <span class="note">sin Instagram guardado</span>'}</div>
        <button type="button" class="btn btn--oscuro btn--sm" id="h-unpick">Cambiar</button>`;
      $('#h-mode-set').hidden = true;
      $('#h-ig-field').hidden = true;
      $('#h-code-field').hidden = true;
    } else {
      picked.hidden = true;
      picked.innerHTML = '';
      $('#h-mode-set').hidden = false;
      const minor = fHist.hmode.value === 'menor';
      $('#h-ig-field').hidden = minor;
      $('#h-code-field').hidden = !minor;
    }
  }
  $('#h-player').addEventListener('click', (e) => {
    if (e.target.closest('#h-unpick')) {
      state.storyPlayer = null;
      syncStoryForm();
    }
  });
  $$('input[name=hmode]', fHist).forEach((r) => r.addEventListener('change', syncStoryForm));
  $$('input[name=station]', fHist).forEach((r) =>
    r.addEventListener('change', () => {
      const other = fHist.station.value === '__otra';
      $('#h-station-other').hidden = !other;
      if (other) $('#h-station-other').focus();
    }),
  );

  function pageHistorias() {
    showPage('historias', 'Historias de Instagram');
    clearError($('#historia-error'));
    $('#h-result').hidden = true;
    fHist.hidden = false;
    syncStoryForm();
    // Las horas pendientes se siguen marcando; solo el registro de historias nuevas se cierra.
    formSeason(fHist, seasonWarning());
    loadStories();
  }

  async function loadStories() {
    const hoy = today();
    try {
      const r = await api(`/api/staff/historias?desde=${addDays(hoy, -7)}&hasta=${hoy}`);
      const all = r.historias || [];
      const pend = all.filter((h) => h.status === 'pendiente').sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
      $('#h-pending').innerHTML = pend.length ? pend.map(storyRow).join('') : '<li class="rows__empty">No hay horas gratis pendientes.</li>';
      $('#h-log').innerHTML = all.length ? all.map(storyRow).join('') : '<li class="rows__empty">Sin historias en los últimos 7 días.</li>';
    } catch (err) {
      showError(err);
    }
  }
  $('#h-refresh').addEventListener('click', (e) => busy(e.currentTarget, loadStories));
  $('#p-historias').addEventListener('click', (e) => {
    const useBtn = e.target.closest('[data-use]');
    if (useBtn) useStory(Number(useBtn.dataset.use), useBtn.dataset.who, loadStories);
    const forgetBtn = e.target.closest('[data-forget]');
    if (forgetBtn) forgetStory(Number(forgetBtn.dataset.forget), forgetBtn.dataset.who, forgetBtn.hasAttribute('data-pending'));
  });

  async function resolveMinor(codeRaw) {
    const code = codeRaw.trim().toUpperCase().replace(/^V-?/, '');
    if (!/^\d{1,6}$/.test(code)) throw new Error('Escribe el código del jugador, por ejemplo V-0012.');
    const full = `V-${code.padStart(4, '0')}`;
    const r = await api(`/api/staff/jugadores?q=${encodeURIComponent(full)}`);
    const p = (r.jugadores || []).find((j) => j.code === full);
    if (!p) throw new Error(`No encontramos el código ${full}. Si es nuevo, regístralo primero en Jugadores como menor de edad.`);
    return p;
  }

  fHist.addEventListener('submit', (e) => {
    e.preventDefault();
    const box = $('#historia-error');
    clearError(box);
    let station = fHist.station.value;
    if (station === '__otra') station = $('#h-station-other').value.trim();
    if (!station) {
      box.textContent = 'Elige la estación o consola donde juega.';
      box.hidden = false;
      return;
    }
    if (!$('#h-paid').checked) {
      box.textContent = 'Confirma que pagó mínimo 1 hora: es requisito para el premio de la historia.';
      box.hidden = false;
      $('#h-paid').focus();
      return;
    }
    busy($('button[type=submit]', fHist), async () => {
      try {
        const body = {
          station,
          paidHourConfirmed: true,
          withDrink: $('#h-drink').checked,
          firstVisit: $('#h-first').checked,
        };
        if (state.storyPlayer) body.playerId = state.storyPlayer.id;
        else if (fHist.hmode.value === 'menor') body.playerId = (await resolveMinor($('#h-code').value)).id;
        else {
          const ig = $('#h-ig').value.trim();
          if (!ig) throw new Error('Escribe el @instagram de quien publicó la historia.');
          body.ig = ig;
          body.consent = $('#h-consent').checked; // la API solo lo exige si la cuenta no tiene pase
        }
        await sendStory(body, box);
      } catch (err) {
        showError(err, box);
      }
    });
  });

  async function sendStory(body, box) {
    try {
      const r = await api('/api/staff/historias', { method: 'POST', body });
      storyDone(r);
    } catch (err) {
      if (err.status === 409 && err.data.requiresForce) {
        clearError(box);
        await openDialog({
          title: '¿Es otro grupo?',
          html: `<p>${esc(err.message)}</p><p>Confirma solo si en esa estación ahora juega <strong>otro grupo</strong>, distinto al que ya recibió el premio.</p>`,
          confirmLabel: 'Sí, es otro grupo',
          onConfirm: async () => {
            const r = await api('/api/staff/historias', { method: 'POST', body: { ...body, force: true } });
            storyDone(r);
          },
        });
        return;
      }
      throw err;
    }
  }

  function storyDone(r) {
    const h = r.story;
    $('#h-result-text').innerHTML = `<strong>${esc(storyWho(h))}</strong> · ${esc(h.station)}<br>${esc(r.aviso)}`;
    $('#h-result').hidden = false;
    fHist.hidden = true;
    fHist.reset();
    $('#h-station-other').hidden = true;
    state.storyPlayer = null;
    syncStoryForm();
    toast('Historia registrada: 1 hora gratis' + (h.withDrink ? ' + bebida.' : '.'));
    loadStories();
    window.scrollTo(0, 0);
  }
  $('#h-again').addEventListener('click', () => {
    $('#h-result').hidden = true;
    fHist.hidden = false;
    $('#h-ig').focus();
  });

  // ── Métricas ────────────────────────────────────────────────────────────
  const METRICS = [
    ['Historia de Instagram', [
      ['historias', 'Historias registradas'],
      ['clientesNuevos', 'Clientes nuevos (primera visita)'],
      ['horasGratisEntregadas', 'Horas gratis entregadas'],
      ['horasGratisUsadas', 'Horas gratis usadas'],
      ['bebidasHistoria', 'Bebidas gratis por historia'],
    ]],
    ['Pase VOID', [
      ['jugadoresConPase', 'Jugadores con sello'],
      ['visitasPorJugador', 'Visitas por jugador'],
      ['sellosHoras', 'Sellos de horas'],
      ['sellosComida', 'Sellos de comida'],
      ['premios3', 'Premios de 3 canjeados'],
      ['premios5', 'Premios de 5 canjeados'],
      ['tarjetasEntregadas', 'Tarjetas entregadas'],
      ['tarjetasCompletadas', 'Tarjetas completadas'],
      ['tasaCompletadas', 'Tasa de tarjetas completadas', '%'],
    ]],
  ];
  const numFmt = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 });
  function fNum(v, unit) {
    if (v === null || v === undefined) return 'Sin datos';
    return `${numFmt.format(v)}${unit || ''}`;
  }
  function delta(cur, prev, unit) {
    if (cur === null || cur === undefined || prev === null || prev === undefined) {
      return `<span class="metric__delta">Semana anterior: ${esc(fNum(prev, unit))}</span>`;
    }
    const diff = Math.round((cur - prev) * 10) / 10;
    if (diff === 0) return `<span class="metric__delta">Igual que la semana anterior (${esc(fNum(prev, unit))})</span>`;
    const up = diff > 0;
    return `<span class="metric__delta ${up ? 'is-up' : 'is-down'}">${up ? '+' : '−'}${esc(numFmt.format(Math.abs(diff)))}${unit === '%' ? ' puntos' : ''} vs. semana anterior (${esc(fNum(prev, unit))})</span>`;
  }

  function pageMetricas() {
    showPage('metricas', 'Métricas');
    loadMetrics(state.week);
  }
  async function loadMetrics(lunes) {
    const body = $('#m-body');
    try {
      const r = await api(`/api/staff/metricas${lunes ? `?semana=${lunes}` : ''}`);
      state.week = r.semana;
      const actual = mondayOf(today());
      $('#m-label').innerHTML = `${esc(fDate(r.semana))} a ${esc(fDate(r.hasta))}<span>${r.semana === actual ? 'Esta semana' : r.semana === addDays(actual, -7) ? 'Semana pasada' : 'Lunes a domingo'}</span>`;
      $('#m-next').disabled = r.semana >= actual;
      $('#m-date').value = r.semana;
      $('#m-date').max = today();
      body.innerHTML = METRICS.map(([group, items]) => `
        <section class="mgroup">
          <h2 class="block__title">${esc(group)}</h2>
          <div class="mgrid">${items.map(([k, label, unit]) => `
            <div class="metric marco">
              <span class="metric__label">${esc(label)}</span>
              <span class="metric__value">${esc(fNum(r[k], unit))}</span>
              ${delta(r[k], r.anterior?.[k], unit)}
            </div>`).join('')}
          </div>
        </section>`).join('');
      $('#m-note').textContent = `${r.nota || 'El ticket promedio y el costo sobre ventas se consultan en el POS.'} Las horas gratis de los premios del Pase se cuentan en los premios de 3 y de 5.`;
    } catch (err) {
      showError(err);
    }
  }
  $('#m-prev').addEventListener('click', (e) => busy(e.currentTarget, () => loadMetrics(addDays(state.week || mondayOf(today()), -7))));
  $('#m-next').addEventListener('click', (e) => busy(e.currentTarget, () => loadMetrics(addDays(state.week || mondayOf(today()), 7))));
  $('#m-date').addEventListener('change', (e) => {
    if (e.target.value) loadMetrics(mondayOf(e.target.value));
  });

  // ── Ranking ─────────────────────────────────────────────────────────────
  function pageRanking() {
    showPage('ranking', 'Ranking');
    loadRanking();
  }
  async function loadRanking() {
    try {
      const r = await api('/api/staff/ranking');
      const list = r.ranking || [];
      $('#r-updated').textContent = `${plural(list.length, 'jugador', 'jugadores')} con sellos en la temporada (actualizado ${fDateTime(r.updatedAt)}). En la página pública solo sale el Top 10 con alias.`;
      $('#r-list').innerHTML = list.length
        ? list.map((f) => `<li><a class="rank__row marco" href="#/jugador/${f.playerId}">
            <span class="rank__pos">${f.pos}</span>
            <span class="rank__who"><b>${esc(f.name)}</b><span>${esc(f.code)} · público: ${esc(f.alias)}</span></span>
            <span class="rank__score"><b>${f.stamps}</b>${f.stamps === 1 ? 'sello' : 'sellos'}${f.cardsCompleted ? `<br>${plural(f.cardsCompleted, 'tarjeta llena', 'tarjetas llenas')}` : ''}</span>
          </a></li>`).join('')
        : '<li class="rows__empty">Aún nadie tiene sellos en esta temporada.</li>';
    } catch (err) {
      showError(err);
    }
  }
  $('#r-refresh').addEventListener('click', (e) => busy(e.currentTarget, loadRanking));

  // ── Equipo (solo admin) ─────────────────────────────────────────────────
  const fEquipo = $('#f-equipo');
  let team = [];
  function pageEquipo() {
    showPage('equipo', 'Equipo');
    $('#eq-creado').hidden = true;
    loadTeam();
    loadDatos();
  }
  async function loadTeam() {
    try {
      const r = await api('/api/staff/equipo');
      team = r.equipo || [];
      renderAvisoEquipo(team);
      $('#t-list').innerHTML = team.map((s) => {
        const me = s.id === state.me.id;
        const repetidas = s.active && team.some((x) => x.active && x.id !== s.id && x.initials === s.initials);
        return `<li class="row marco${s.active ? '' : ' is-void'}">
          <span class="prow__code muesca">${esc(s.initials)}</span>
          <div class="row__main">
            <span class="row__title">${esc(s.name)}${me ? ' (tú)' : ''}</span>
            <span class="row__meta">${s.role === 'admin' ? 'Admin' : 'Cajero'} · ${s.active ? 'Activo' : 'Desactivado'}</span>
            ${repetidas ? '<span class="badge badge--warn">Iniciales repetidas: cámbialas</span>' : ''}
          </div>
          <div class="row__side">
            <button type="button" class="btn btn--oscuro btn--sm" data-act="initials" data-id="${s.id}">Cambiar iniciales</button>
            ${s.active ? `<button type="button" class="btn btn--oscuro btn--sm" data-act="pin" data-id="${s.id}">Resetear PIN</button>` : ''}
            ${!me && s.active ? `<button type="button" class="btn btn--oscuro btn--sm" data-act="role" data-id="${s.id}">${s.role === 'admin' ? 'Pasar a cajero' : 'Hacer admin'}</button>` : ''}
            ${!me ? `<button type="button" class="btn btn--oscuro btn--sm" data-act="active" data-id="${s.id}">${s.active ? 'Desactivar' : 'Reactivar'}</button>` : ''}
          </div>
        </li>`;
      }).join('');
    } catch (err) {
      showError(err);
    }
  }
  async function patchStaff(id, body, okMsg) {
    await api(`/api/staff/equipo/${id}`, { method: 'PATCH', body });
    toast(okMsg);
    await loadTeam();
  }
  $('#t-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const s = team.find((x) => x.id === Number(b.dataset.id));
    if (!s) return;
    if (b.dataset.act === 'pin' || (b.dataset.act === 'active' && !s.active)) {
      // Reactivar también exige un PIN nuevo.
      openDialog({
        title: s.active ? `Nuevo PIN para ${s.name}` : `¿Reactivar a ${s.name}?`,
        html: `<p>Escribe un PIN nuevo (6 a 8 dígitos, sin fechas ni secuencias) y entrégaselo en persona. ${s.active ? 'Sus sesiones abiertas se cierran. Si puedes, hazlo desde la caja: así ese aparato sigue siendo conocido.' : `Entra con sus iniciales, ${esc(s.initials)}. El PIN anterior ya no sirve.`}</p>`,
        field: 'pin',
        fieldLabel: 'PIN nuevo',
        confirmLabel: s.active ? 'Guardar PIN' : 'Reactivar',
        onConfirm: async (pin) => {
          if (!/^\d{6,8}$/.test(pin || '')) throw new Error('El PIN debe tener entre 6 y 8 dígitos.');
          await patchStaff(s.id, s.active ? { pin } : { active: true, pin }, `${s.active ? `PIN de ${s.name} actualizado.` : `${s.name} reactivado.`} Entra con ${s.initials} y el PIN nuevo.`);
        },
      });
    } else if (b.dataset.act === 'initials') {
      openDialog({
        title: `Iniciales de ${s.name}`,
        html: `<p>Ahora son <strong>${esc(s.initials)}</strong>. Con las nuevas ingresa y firma los sellos: avísale.</p>`,
        field: 'text',
        fieldLabel: 'Iniciales nuevas (1 a 4 letras)',
        confirmLabel: 'Guardar iniciales',
        onConfirm: (initials) => patchStaff(s.id, { initials }, `Iniciales de ${s.name} actualizadas.`),
      });
    } else if (b.dataset.act === 'role') {
      const role = s.role === 'admin' ? 'cajero' : 'admin';
      openDialog({
        title: role === 'admin' ? `¿Hacer admin a ${s.name}?` : `¿Pasar a ${s.name} a cajero?`,
        html: role === 'admin'
          ? '<p>Podrá ver y gestionar el equipo y anular cualquier sello.</p>'
          : '<p>Dejará de ver el equipo y solo podrá anular sus propios sellos del día.</p>',
        confirmLabel: 'Sí, cambiar rol',
        onConfirm: () => patchStaff(s.id, { role }, `${s.name} ahora es ${role}.`),
      });
    } else {
      openDialog({
        title: `¿Desactivar a ${s.name}?`,
        html: '<p>No podrá entrar al panel y se cierran sus sesiones. Sus sellos y registros se conservan.</p>',
        confirmLabel: 'Sí, desactivar',
        danger: true,
        onConfirm: () => patchStaff(s.id, { active: false }, `${s.name} desactivado.`),
      });
    }
  });
  /** Tarjeta grande con las iniciales del empleado nuevo, para mostrársela o dictársela. */
  function mostrarCreado(staff) {
    $('#eq-creado-name').textContent = `${staff.name} · ${staff.role === 'admin' ? 'Admin' : 'Cajero'}`;
    $('#eq-creado-ini').textContent = staff.initials;
    const card = $('#eq-creado');
    card.hidden = false;
    card.scrollIntoView({ block: 'start' });
    card.focus({ preventScroll: true });
  }
  $('#eq-creado-ok').addEventListener('click', () => {
    $('#eq-creado').hidden = true;
  });
  $('#t-agregar').addEventListener('click', () => {
    fEquipo.scrollIntoView({ block: 'start' });
    fEquipo.elements.name.focus({ preventScroll: true });
  });
  /** El admin elige el PIN de otra persona: verlo evita entregar uno mal escrito. */
  function verPin(ver) {
    $('#t-pin-ver').checked = ver;
    fEquipo.pin.type = ver ? 'text' : 'password';
  }
  $('#t-pin-ver').addEventListener('change', (e) => verPin(e.currentTarget.checked));
  fEquipo.addEventListener('submit', (e) => {
    e.preventDefault();
    const box = $('#equipo-error');
    clearError(box);
    const body = {
      name: fEquipo.elements.name.value.trim(),
      initials: fEquipo.initials.value.trim(),
      role: fEquipo.role.value,
      pin: fEquipo.pin.value.trim(),
    };
    busy($('button[type=submit]', fEquipo), async () => {
      try {
        const r = await api('/api/staff/equipo', { method: 'POST', body });
        fEquipo.reset();
        verPin(false);
        toast(`${r.staff.name} (${r.staff.initials}) creado como ${r.staff.role}.`);
        await loadTeam();
        mostrarCreado(r.staff);
      } catch (err) {
        showError(err, box);
      }
    });
  });

  // ── Arranque ────────────────────────────────────────────────────────────
  async function boot() {
    renderPin();
    try {
      const r = await api('/api/staff/me', { gate: true });
      rememberMe(r.staff);
      await signedIn(r.staff);
    } catch (err) {
      if (err.status === 401) await decideGate();
      else showLogin(err.message);
    }
  }
  boot();
})();
