/* ==========================================================================
   Void Arcade · Google Analytics 4 (gtag.js)
   Lo carga layouts/Base.astro en las páginas públicas; nunca en el panel del
   equipo (/staff/), que muestra datos de clientes. Es el único archivo que le
   habla a Google: todo lo que se mide está aquí o pasa por medir().
   1. Solo carga si config/analitica.json trae el ID (llega en <meta name="ga4">)
      y la página está en voidarcadecy.com. Para probar en otro lado:
      ?ga_debug=1 (queda activo en esa pestaña; ?ga_debug=0 lo quita) y los
      eventos salen en GA4 → Administrar → DebugView.
   2. Aparatos del equipo: su tráfico va marcado como interno (traffic_type).
   3. Una sola vista de página por carga, con la dirección y el origen limpios:
      sin ancla ni consulta (la dirección conserva solo las campañas; el origen,
      nada), así nunca sale el ?q= del Pase. La vista la manda gtag.js solo.
   4. Secciones vistas de la portada (ver_seccion), una vez por visita.
   5. window.voidAnalitica.medir() para landing.js y pase.js. Es global, no un
      import: esos archivos también corren como script clásico
      (test/reglas.test.js) y siguen andando si este no carga.
   Nunca se manda un dato de la persona: ni nombre, ni teléfono, ni Instagram,
   ni código del pase, ni iniciales, ni PIN, ni lo que se escribe al buscar.
   ========================================================================== */

const DOMINIOS = ['voidarcadecy.com', 'www.voidarcadecy.com'];
const CLAVE_PRUEBA = 'void-ga-debug';
// Bandera del aparato del equipo. La misma clave la escribe web/scripts/staff.js al entrar al panel.
const CLAVE_INTERNO = 'void-interno';
// Lo único que se conserva de la consulta: de dónde viene la visita (campañas).
const CAMPANA = /^(utm_(source|medium|campaign|content|term|id)|gclid)$/;

const id = (document.querySelector('meta[name="ga4"]')?.content || '').trim();

function modoPrueba() {
  let pide = null;
  try { pide = new URLSearchParams(location.search).get('ga_debug'); } catch { /* navegador viejo */ }
  try {
    if (pide === '1') sessionStorage.setItem(CLAVE_PRUEBA, '1');
    if (pide === '0') sessionStorage.removeItem(CLAVE_PRUEBA);
    return sessionStorage.getItem(CLAVE_PRUEBA) === '1';
  } catch {
    return pide === '1';   // modo privado: vale solo para esta página
  }
}

const enDominio = DOMINIOS.includes(location.hostname);
const prueba = /^G-[A-Z0-9]+$/.test(id) && modoPrueba();
const activa = prueba || (/^G-[A-Z0-9]+$/.test(id) && enDominio);

/* ---------- 2. Aparatos del equipo ----------
   Lo que se mide desde la caja, el celular del dueño o una prueba no es un cliente: va marcado
   como tráfico interno y el filtro de GA4 lo saca de los informes. El aparato queda marcado
   (localStorage de ese navegador, mientras lo conserve: Safari y todo navegador de iPhone lo
   borran tras 7 días de uso sin tocar la página; el navegador de Instagram es otro) si:
   - entra una vez con ?interno=1 (?interno=0 lo desmarca),
   - alguien entra al panel /staff/ desde él (lo marca staff.js: es el mismo dominio),
   - usa ?ga_debug=1 fuera de voidarcadecy.com (una prueba nunca es un cliente).
   ?interno no llega a Google: la dirección limpia solo conserva las campañas. Y no queda en la
   barra (ver quitarDeLaBarra): un enlace copiado de ahí y compartido marcaría a cada cliente. */
function aparatoInterno() {
  let pide = null;
  try { pide = new URLSearchParams(location.search).get('interno'); } catch { /* navegador viejo */ }
  const siempre = prueba && !enDominio;
  try {
    if (pide === '1' || siempre) localStorage.setItem(CLAVE_INTERNO, '1');
    else if (pide === '0') localStorage.removeItem(CLAVE_INTERNO);
    return localStorage.getItem(CLAVE_INTERNO) === '1';
  } catch {
    return pide === '1' || siempre;   // modo privado: vale solo para esta página
  }
}
const interno = activa && aparatoInterno();

/* Ya leídos, ?interno y ?ga_debug se borran de la barra (lo demás queda, como las campañas y el
   ?q= que lee pase.js). Si se quedaran, quien copie la dirección y la comparta por WhatsApp o en
   una historia marcaría como del equipo, para siempre, el aparato de cada cliente que la abra.
   Va antes de pedir gtag.js: un cambio de dirección después de cargarlo cuenta como otra vista.
   Se borran aunque Google no cargue: el enlace igual se puede compartir. */
function quitarDeLaBarra() {
  try {
    const params = new URLSearchParams(location.search);
    if (!params.has('interno') && !params.has('ga_debug')) return;
    params.delete('interno');
    params.delete('ga_debug');
    const resto = params.toString();
    history.replaceState(history.state, '', location.pathname + (resto ? `?${resto}` : '') + location.hash);
  } catch { /* navegador viejo: se queda como está */ }
}
quitarDeLaBarra();

/** La dirección sin consulta ni ancla. Con conCampana, de la consulta quedan solo las campañas. */
function limpia(direccion, conCampana) {
  try {
    const u = new URL(direccion);
    const quedan = new URLSearchParams();
    if (conCampana) for (const [k, v] of u.searchParams) if (CAMPANA.test(k)) quedan.append(k, v);
    u.search = quedan.toString();
    u.hash = '';
    return u.href;
  } catch {
    return '';
  }
}

function gtag() {
  // gtag.js exige el objeto arguments tal cual, no un arreglo.
  window.dataLayer.push(arguments);   // eslint-disable-line prefer-rest-params
}

/* ---------- 3. Vista de página ----------
   Por qué el set va antes del js (medido en las peticiones g/collect de esta propiedad, dic. 2026):
   gtag.js manda la vista de página él solo, apenas procesa gtag('js'), aunque config diga
   send_page_view: false, y no le hace caso a los parámetros de gtag('config') (la trata como
   repetida). Lo único que sí lee para esa vista es lo que ya está puesto con gtag('set') ANTES
   de gtag('js'). Por eso:
   - Todo (dirección, origen, interno, sin señales de Google) va en un set antes del js.
   - No se manda una vista a mano: salían dos por carga (la automática y la nuestra).
   - config lleva lo mismo y no apaga la vista: si Google vuelve a respetar config, la vista
     sale de ahí, igual de limpia, y sigue siendo una sola.
   test/sitio.test.js simula los dos comportamientos y exige exactamente una vista limpia. */
if (activa) {
  window.dataLayer = window.dataLayer || [];
  const ajustes = {
    page_location: limpia(location.href, true),
    page_referrer: limpia(document.referrer, false),
    page_title: document.title,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    ...(interno && { traffic_type: 'internal' }),
    ...(prueba && { debug_mode: true }),
  };
  // "set" vale para todos los eventos de la visita: aunque después la página cambie su dirección,
  // a Google le llega la de este momento, limpia.
  gtag('set', ajustes);
  gtag('js', new Date());
  gtag('config', id, ajustes);
  // gtag.js se pide después de DOMContentLoaded, cuando ya corrieron los scripts de la página y
  // pase.js borró el ?q= de la barra: así sus cambios de dirección no cuentan como otra vista.
  const cargar = () => {
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(s);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cargar, { once: true });
  else cargar();
}

/** Manda un evento a GA4. Sin GA (otro dominio, sin ID o bloqueado) no hace nada. */
function medir(evento, datos = {}) {
  if (activa) gtag('event', evento, prueba ? { ...datos, debug_mode: true } : datos);
}

/* ---------- 4. Secciones vistas de la portada ----------
   Cuenta una sección cuando se ve la mitad de ella o cuando ocupa media pantalla (las largas,
   como el menú, nunca se ven a la mitad en un celular). */
if (activa && location.pathname === '/' && 'IntersectionObserver' in window) {
  const umbrales = Array.from({ length: 21 }, (_, i) => i / 20);
  const vistas = new IntersectionObserver((es) => {
    for (const e of es) {
      const alto = e.rootBounds ? e.rootBounds.height : window.innerHeight;
      if (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= alto / 2) {
        vistas.unobserve(e.target);
        medir('ver_seccion', { seccion: e.target.id });
      }
    }
  }, { threshold: umbrales });
  document.querySelectorAll('main > section[id]').forEach((s) => vistas.observe(s));
}

window.voidAnalitica = { medir };
