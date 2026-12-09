/* ==========================================================================
   Void Arcade · Google Analytics 4 (gtag.js)
   Lo carga layouts/Base.astro en las páginas públicas; nunca en el panel del
   equipo (/staff/), que muestra datos de clientes. Es el único archivo que le
   habla a Google: todo lo que se mide está aquí o pasa por medir().
   1. Solo carga si config/analitica.json trae el ID (llega en <meta name="ga4">)
      y la página está en voidarcadecy.com. Para probar en otro lado:
      ?ga_debug=1 (queda activo en esa pestaña; ?ga_debug=0 lo quita) y los
      eventos salen en GA4 → Administrar → DebugView.
   2. La vista de página se manda a mano, con la dirección y el origen limpios:
      sin ancla ni consulta (la dirección conserva solo las campañas; el origen,
      nada), así nunca sale el ?q= del Pase.
      La automática de gtag va apagada porque lee la dirección real.
   3. Secciones vistas de la portada (ver_seccion), una vez por visita.
   4. window.voidAnalitica.medir() para landing.js y pase.js. Es global, no un
      import: esos archivos también corren como script clásico
      (test/reglas.test.js) y siguen andando si este no carga.
   Nunca se manda un dato de la persona: ni nombre, ni teléfono, ni Instagram,
   ni código del pase, ni iniciales, ni PIN, ni lo que se escribe al buscar.
   ========================================================================== */

const DOMINIOS = ['voidarcadecy.com', 'www.voidarcadecy.com'];
const CLAVE_PRUEBA = 'void-ga-debug';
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

const prueba = /^G-[A-Z0-9]+$/.test(id) && modoPrueba();
const activa = prueba || (/^G-[A-Z0-9]+$/.test(id) && DOMINIOS.includes(location.hostname));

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

if (activa) {
  window.dataLayer = window.dataLayer || [];
  gtag('js', new Date());
  // "set" vale para todos los eventos de la visita: aunque después la página cambie su dirección,
  // a Google le llega la de este momento, limpia.
  const pagina = {
    page_location: limpia(location.href, true),
    page_referrer: limpia(document.referrer, false),
    page_title: document.title,
  };
  gtag('set', pagina);
  // La vista automática de "config" usaría la dirección real (con ?q=): va apagada y se manda a mano.
  gtag('config', id, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    ...(prueba && { debug_mode: true }),
  });
  gtag('event', 'page_view', prueba ? { ...pagina, debug_mode: true } : pagina);
  // gtag.js manda además su propia vista al cargar, con la dirección real de ese momento: no le hace
  // caso a send_page_view ni a los valores limpios (comprobado en las peticiones collect). Por eso se
  // carga después de DOMContentLoaded, cuando ya corrieron los scripts de la página y pase.js borró
  // el ?q= de la barra.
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

/* ---------- 3. Secciones vistas de la portada ----------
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
