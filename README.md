# Void Arcade: página web y Pase VOID

Página de Void Arcade (sala de juegos y simuladores en Facatativá): <https://voidarcadecy.com>.
Incluye el **Pase VOID**: `/pase` para los clientes y `/staff` para el equipo.

> **Ojo: subir a `main` no publica `voidarcadecy.com`.** El dominio apunta a AWS (entorno `prod`).
> Después de un merge, desde `main` actualizado, corre `./infra/publicar.sh prod`
> ([guía](infra/README.md#publicar)). Cloudflare solo lleva el DNS. Su Worker `landing` sigue publicando
> `main` en `landing.voidarcadecontacto.workers.dev`, sin la API del Pase: no es la página oficial.

## Qué hay en cada carpeta

| Carpeta | Qué es |
|---|---|
| `web/data/` | **Lo que cambia seguido**: precios, menú, horario, fiestas, torneos |
| `config/temporada.json` | Fechas del Pase VOID |
| `fotos-galeria/` | Fotos de la galería |
| `public/` | Archivos que se publican tal cual: imágenes, videos, cabeceras |
| `web/` | El resto de la página (Astro): `pages`, `components`, `styles`, `scripts` |
| `api/` | Reglas y datos del Pase VOID, sobre DynamoDB ([detalle](docs/pase-void.md)) |
| `infra/` | Todo lo de AWS ([guía](infra/README.md)) |
| `herramientas/` | Scripts de Python que generan la galería, los dibujos pixelados y el QR de privacidad |
| `test/` | Pruebas automáticas |

`dist/` es la página ya construida. Se genera sola: no la edites.

## Verla en tu computador

Necesitas Node.js 24. La primera vez:

```bash
npm install
cp .dev.vars.example .dev.vars      # y cambia la clave
```

| Comando | Para qué |
|---|---|
| `npm run dev` | Ver los cambios al instante en <http://localhost:4321>. Sin Pase VOID |
| `npm run preview` | Sitio completo, con `/pase` y `/staff`, en <http://localhost:8788> |
| `npm run verificar` | Construir y correr **todas** las pruebas. Úsalo antes de publicar |

Para apagar cualquiera: `Ctrl + C`. Abre `/staff/` en Chrome (Safari no guarda la sesión en
`http://`). La primera vez pide la clave de `.dev.vars` y crea el primer admin. Los datos de prueba
quedan solo en tu computador. Para probar el Pase fuera de temporada:
`PROGRAM_START=2026-11-01 npm run preview`.

## Cambiar cosas

Cada dato se escribe **una sola vez**. Las páginas y los datos para Google lo toman de ahí. Los
precios van en pesos, sin puntos ni signo: `12000`.

| Qué | Dónde |
|---|---|
| Precios por hora, simulador, juegos de mesa | `web/data/tarifas.ts` |
| Menú: comida, bebidas, snacks | `web/data/menu.ts` |
| Horario | `web/data/negocio.ts` → `horario`: cambia `abre`, `cierra` **y** `texto` |
| Teléfono de WhatsApp, dirección, mapa, redes | `web/data/negocio.ts` |
| Razón social, NIT y correo para `/privacidad/` | `web/data/negocio.ts` → `legal` (vacíos no salen) |
| Desde cuándo rige la política y fecha tope de borrado | `web/data/negocio.ts` → `legal`: `vigenteDesde` y `borradoMaximo` |
| Texto de `/privacidad/` | `web/pages/privacidad/index.astro`. Debe decir lo que de verdad hace el sistema |
| Aviso para la caja | `web/pages/privacidad/aviso/index.astro` ([imprimirlo](#aviso-de-privacidad-para-la-caja)) |
| Paquetes de fiesta | `web/data/fiestas.ts` |
| Torneos | `web/data/torneos.ts` (el más nuevo de primero; con `inicio`, Google lo recibe como evento) |
| Botones de `/enlaces/` | `web/data/enlaces.ts` |
| Colores y botones | `web/styles/styles.css`, bloque `:root` (arriba está la guía del estilo) |
| Una sección de la portada | `web/components/` (contenido) y `web/styles/secciones/` (su estilo, con el mismo nombre) |
| Dibujos pixelados | `herramientas/pixel/` ([cómo](#dibujos-pixelados)) |

Después de cualquier cambio: `npm run verificar`, míralo con `npm run preview` y publica.

### Link para la bio de Instagram

`https://voidarcadecy.com/enlaces/` es el menú de accesos para las redes (WhatsApp, Pase, tarifas,
menú…). También abre con `voidarcadecy.com/links`. No sale en Google: es solo para quien llega desde
las redes. En Instagram: Editar perfil → Enlaces. Los botones están en `web/data/enlaces.ts`: cada uno
lleva un `icono` (de `web/components/Iconos.astro`) o un `dibujo` de 48x48 de `public/img/pixel/`.

**Para el dueño:** en la bio de Instagram pon exactamente
`https://voidarcadecy.com/links?utm_source=instagram&utm_medium=bio`. Así Google Analytics separa a
quien llega desde la bio (fuente `instagram`, medio `bio`). `/links` lleva a `/enlaces/` sin perder la
consulta, y lo mismo hacen los PDF viejos (`infra/web.yaml`, función `Rutas`; lo prueba
`test/cloudfront.test.js`). Para TikTok o Facebook, cambia `utm_source` por `tiktok` o `facebook`.

### Fechas del Pase VOID

En `config/temporada.json`, con formato año-mes-día. Los dos días cuentan:

```json
{ "inicio": "2026-12-03", "fin": "2027-01-12" }
```

De ahí salen los textos, la cuenta regresiva y las fechas en que la API acepta sellos. Después
del merge corre `./infra/publicar.sh prod`, que actualiza la página y la API a la vez. Si cambia el
fin, revisa también `borradoMaximo` en `web/data/negocio.ts`.

El valor mínimo de la compra de comida para un sello ($20.000) está en las reglas de `api/` y en
textos de `/pase` y `/staff`. Si cambia, búscalo con `grep -rnE "20\.?000" api web`. Lo mismo con las
demás reglas: empieza por [`docs/pase-void.md`](docs/pase-void.md).

### Aviso de privacidad para la caja

`https://voidarcadecy.com/privacidad/aviso/` es una hoja en blanco y negro con lo esencial y el QR de
`/privacidad/`. Ábrela, imprímela (`Ctrl + P` o `Cmd + P`; carta o A4, una hoja) y pégala donde se lea antes de
registrarse. No sale en Google. Si cambias `legal` o el texto, vuelve a imprimirla.

El QR (`public/img/qr-privacidad.svg`) solo se rehace si cambia la dirección: `python3 herramientas/qr.py`.

### Fotos de la galería

1. Copia la foto a `fotos-galeria/` con un número al inicio (el número da el orden):
   `12-torneo-diciembre.jpg`. Sirve JPG, PNG o WebP, de 1600 px de ancho o más.
2. Descríbela en `fotos-galeria/descripciones.txt`. Es lo que leen Google y las personas ciegas:
   `12-torneo-diciembre.jpg | Finalistas del torneo con sus premios`
3. Corre `./actualizar-galeria.sh` y mira el resultado con `npm run preview`.

- **Quitar:** borra la foto y corre el comando. Para dejarla fuera sin borrarla, pon `!` al inicio de
  su línea.
- **Recorte:** si queda mal encuadrada, agrega `| 0.3` al final de su línea (`0` = arriba,
  `1` = abajo).
- **No quites ni renombres `06-publico.webp`:** también se usa en la sección Temporada.
- En la portada las filas en marcha se completan con otras fotos del sitio: la lista `otras`, en
  `web/components/Galeria.astro`.
- No edites `public/img/fotos/` a mano: el comando la regenera. Las fotos de las demás secciones
  están en `public/img/sitio/`.
- Si el comando pide Pillow: `python3 -m pip install --user Pillow`.

### Dibujos pixelados

Los dibujos de `public/img/pixel/` salen de código. No edites los `.webp` a mano: se pierden la próxima
vez que corras los scripts.

| Script | Qué dibuja |
|---|---|
| `herramientas/pixel/escena.py` | Cielo, nubes, ciudad, piso, jefe, nave, muebles y los 4 jugadores |
| `herramientas/pixel/objetos.py` | Estaciones, comida, sellos, pergamino, trofeo, avatares y `public/img/og.jpg` (la imagen que sale al compartir un enlace) |

1. La primera vez: `python3 -m pip install --user Pillow numpy`.
2. Cambia la función del dibujo. Cada una lleva su nombre: `@pieza("com-mani", …)` es `com-mani.webp`.
3. Genera solo ese y míralo grande: `python3 herramientas/pixel/objetos.py --hoja /tmp/hoja.png com-mani`.
   Sin nombres regenera todo, también `og.jpg`. `escena.py` siempre regenera todo.
4. Si cambió el **tamaño**, corrige `width` y `height` donde se usa: `grep -rn com-mani web`.

- **`og.jpg` lleva escritos la dirección y el horario.** Los rótulos están guardados como imagen en `TEXTOS`
  (`objetos.py`): si cambian en `web/data/negocio.ts`, hay que rehacerlos con las fuentes Pixelify Sans y
  Jersey 10, o reemplazar `og.jpg` por otra imagen de 1200x630 y menos de 150 KB.
- **Dibujo nuevo:** agrega una función con `@pieza` y úsalo con
  `<img class="sprite sprite--x2" width="48" height="48" alt="">`: el tamaño es el original y `x2`, `x3` o
  `x4` lo agrandan. Nunca uses tamaños intermedios: sale borroso.
- **Categoría nueva del menú:** su dibujo se pone en `dibujos`, al inicio de `web/components/Menu.astro`.
  Sin dibujo también funciona.
- **Los demás estilos** (marcos, botones, placas, cinta) están explicados al inicio de
  `web/styles/styles.css`.

### Videos cortos

Cada clip son dos archivos con el mismo nombre en `public/video/`: `nombre.mp4` (sin sonido, 6
segundos, menos de 400 KB) y `nombre.webp` (la portada). La lista está al inicio de
`web/components/Clips.astro`. Para preparar uno (ajusta `-ss` y `crop`):

```bash
ffmpeg -ss 0 -t 6 -i original.MOV -an -vf "crop=1080:1440:0:300,scale=540:720,fps=24,format=yuv420p" \
  -map_metadata -1 -c:v libx264 -preset veryslow -crf 28 -movflags +faststart public/video/nombre.mp4
ffmpeg -i public/video/nombre.mp4 -frames:v 1 public/video/nombre.webp
```

Las fotos y videos originales no se suben a Git (`fotos-galeria/originales/` y
`Landing cyber sala de juegos/`). **Guarda una copia** en otro disco o en la nube: si se daña el
computador, se pierden.

### Página nueva

Crea `web/pages/nombre/index.astro` (copia una que ya exista), agrégala a `web/data/paginas.ts` (de ahí
sale el mapa del sitio; si no debe salir en Google, usa `indexar={false}` como `/enlaces/`) y agrega
`/nombre` a `CARPETAS` en `infra/web.yaml`. En "Sigue por aquí" sale con el dibujo de un mando; para
ponerle otro, agrégalo a `dibujos` en `web/components/Pagina.astro`. `npm run verificar` avisa si falta
algo.

## Pruebas

`npm run verificar` revisa las reglas del Pase, la API completa, la entrada de la Lambda, las
plantillas de AWS (sin conectarse) y la página construida: enlaces, textos para Google, descripción de
las fotos, fechas y peso. Si una foto pesa más de 150 KB o un video más de 400 KB, falla: comprímelo.

GitHub corre lo mismo en cada pull request y en cada push a `main`
(`.github/workflows/ci.yml`). No publica nada, y por sí solo no impide un merge: mira que salga en
verde antes de hacerlo.

## Publicar

1. Crea una rama, haz el cambio, corre `npm run verificar` y abre un pull request a `main`. Espera las
   pruebas en verde. Para verlo antes: `./infra/publicar.sh prueba`.
2. Une a `main`.
3. Desde `main` actualizado: `./infra/publicar.sh prod`.
4. Comprueba en `voidarcadecy.com`: `/pase/` abre, una consulta responde y el ranking carga.

Los costos, las copias de la base y cómo borrar están en [`infra/README.md`](infra/README.md).

La primera vez, entra a `/staff/` y crea el primer admin con la `SETUP_KEY` de `infra/.secretos-prod`.

**Datos personales.** Lo hace el dueño; los tres primeros, antes de registrar al primer jugador real:

- [ ] Llena `razonSocial`, `nit` y `correoDatos` en `web/data/negocio.ts` → `legal`, con datos reales, y
  publica. Confirma también `vigenteDesde`: no puede ser anterior al día en que se publica la política.
  Cada vez que cambia el texto de `/privacidad/`, `npm test` falla hasta que pongas `vigenteDesde` en el
  día de la publicación (y la huella nueva en `test/sitio.test.js`). Como el aviso de caja lleva esa
  fecha, reimprímelo.
- [ ] Imprime el [aviso](#aviso-de-privacidad-para-la-caja) **después** de llenar `legal` y pégalo en caja.
- [ ] Lee el QR impreso con un celular: debe abrir `/privacidad/`.
- [ ] **Antes del 31 de enero de 2027** (`borradoMaximo`): entra al panel → Equipo → "Datos de los
  clientes" y borra los datos de la temporada. Se puede desde el día siguiente al cierre, pero espera a que no
  queden horas gratis por usar (vencen a los 7 días). Nadie lo hace por ti y la política lo promete: pon un
  recordatorio.

La página manda HSTS: quien la visitó solo entra por HTTPS durante un año. No dejes el dominio sin
certificado.

### Dominio

`voidarcadecy.com` y `www` son CNAME en Cloudflare hacia CloudFront, en modo **solo DNS** (nube gris).
CloudFront pasa a HTTPS y lleva `www` a `voidarcadecy.com`. Detalle y cómo volver atrás:
[`infra/README.md`](infra/README.md#dominio).

Si la publicación en Cloudflare falla por la versión de Node, agrega allá la variable de construcción
`NODE_VERSION=24`.

## Cuántos clics

La página cuenta los clics de contacto: WhatsApp (`whatsapp`), llamar (`llamar`), cómo llegar
(`llegar`), "Califícanos" en Google Maps (`resena`) y los envíos del formulario de reservas
(`reserva`); los enlaces al Pase VOID desde otra página (`pase`), y las redes: Instagram
(`instagram`), TikTok (`tiktok`) y Facebook (`facebook`). Sin cookies, sin IP y sin datos de la
persona: solo el tipo y la hora. Funciona en el sitio de AWS; en Cloudflare no hay quien los reciba.
Los cuenta `web/scripts/landing.js` y los recibe `infra/evento.mjs`: la lista de tipos es la misma en
los dos (`npm test` lo revisa) y cualquier otro tipo se rechaza. "Califícanos" y "Ver cómo llegar" usan
el mismo enlace de Maps: el primero lleva `data-clic="resena"`.

Solo cuentan los clics que vienen de la página misma: el aviso debe traer `Origin` (o, si no, `Referer`)
`https://voidarcadecy.com` o `https://www.voidarcadecy.com`, o la dirección con la que se abrió el
sitio (en `prueba`, la de CloudFront; en tu computador, la de `npm run preview`). Esa dirección la pone
la función `Ip` de CloudFront en `x-host-visitante`, encima de lo que mande el visitante. Lo demás
recibe un error y no se anota: así una página de otro sitio no infla los conteos. Un script que
invente esas cabeceras sí podría; lo frena el tope de la ruta (5 por segundo, `infra/web.yaml`).

Para verlos: consola de AWS (región `us-east-1`) → CloudWatch → Logs Insights → grupo
`/aws/lambda/void-arcade-prod-api`, elige las fechas y corre:

```
filter @message like /"evento":"clic"/
| parse @message '"tipo":"*"' as clic
| stats count(*) as total by clic
| sort total desc
```

Por día: cambia la tercera línea por `| stats count(*) as total by bin(1d), clic` y quita la última (el
día se corta a las 7 p. m. de Colombia). Los registros duran **30 días**: anota los totales cada mes.
Son aproximados: hay navegadores que bloquean estos avisos. Antes de este cambio, "Califícanos"
contaba como `llegar`. Este conteo no separa los aparatos del equipo (eso solo lo hace Google
Analytics).

### Google Analytics 4

Visitas por página y por sección, en <https://analytics.google.com>. El ID va **solo** en
`config/analitica.json` (`{ "ga4": "G-XXXXXXXXXX" }`); vacío, no carga en ninguna página. Con el ID,
`/privacidad/` lo cuenta sola. Va solo en las páginas públicas: el panel `/staff/` **nunca** lo carga
(muestra datos de clientes) y su CSP no abre nada de afuera. Solo mide en `voidarcadecy.com`: para
probar en tu computador o en `prueba`, abre la página con `?ga_debug=1` (vale para esa pestaña;
`?ga_debug=0` lo quita) y mira GA4 → Administrar → DebugView. Todo está en `web/scripts/analitica.js`.

La propiedad es **Void Arcade - voidarcadecy.com** (flujo web `voidarcadecy.com`, ID `G-4HPWH3R8CC`,
hora de Colombia, pesos). Esto debe quedar **apagado**; no lo prendas:

- en la medición mejorada, los cambios de página por historial y las búsquedas en el sitio (`/pase/?q=`
  es un código, un teléfono o un @);
- en la medición mejorada, los **clics salientes**: WhatsApp, Maps y las redes ya llegan como
  `clic_contacto` y `clic_red`. Con ellos prendidos, cada uno llega además como `click` y se cuenta dos
  veces;
- la **recopilación de datos proporcionados por los usuarios** (Administrar → Recopilación de datos):
  busca sola correos, teléfonos y direcciones en la página, y a Google no se le mandan datos de la
  persona (lo promete `/privacidad/`).

**Una vista de página por carga.** gtag.js de esta propiedad manda la vista él solo apenas procesa
`gtag('js')`, sin hacer caso a `send_page_view: false` ni a los parámetros de `gtag('config')` (medido
en las peticiones `g/collect`, dic. 2026). Antes salían dos por carga: esa y una mandada a mano. Ahora
no hay vista a mano: la dirección y el origen limpios van en un `gtag('set')` **antes** de
`gtag('js')`, que es lo único que esa vista lee. La dirección va sin consulta (salvo las campañas
`utm_*` y `gclid`) ni ancla, y el origen va sin consulta ni ancla, campañas incluidas. No cambies ese
orden: `test/sitio.test.js` lo revisa. Además, `/pase/` nunca escribe el código en la barra: un enlace
con `?q=` se lee y se borra en seguida, y el botón "Compartir" arma su propio enlace. `debug_mode`
(con `?ga_debug=1`) y `traffic_type` (aparatos del equipo) van en ese mismo `set`. La vista sí sale
marcada como interna, pero **no** lleva `debug_mode` (medido en Chrome, dic. 2026): en DebugView
aparecen los demás eventos, no la vista. La prueba solo simula a gtag.js: después de cambiar este
orden, míralo en las peticiones reales (herramientas del navegador → Red → `g/collect`, la de
`en=page_view`): debe llevar `tt=internal` en un aparato del equipo y `dl` sin `?q=`.

**Aparatos del equipo.** Su tráfico va marcado como interno (`traffic_type=internal`) para que no
cuente como clientes. La marca se guarda en `localStorage` de ese navegador y dura lo que el navegador
la conserve. Un aparato queda marcado cuando:

- se abre una vez cualquier página con `?interno=1`, p. ej. `https://voidarcadecy.com/?interno=1`
  (`?interno=0` lo desmarca). Hazlo en tu celular, en el computador de caja y en cada navegador que
  uses;
- alguien entra al panel `/staff/` desde él: los aparatos de caja quedan marcados solos;
- se usa `?ga_debug=1` fuera de `voidarcadecy.com` (una prueba nunca es un cliente).

La marca se pierde si borras los datos del navegador, y en una ventana privada no dura. En iPhone
(cualquier navegador) y en Safari de Mac también se pierde si pasan 7 días de uso del navegador sin
abrir y tocar la página: el navegador borra lo que guardó la página. Si pasas una semana sin entrar,
vuelve a abrir `?interno=1`. Los
aparatos de caja que entran a `/staff/` a diario se vuelven a marcar solos. El navegador que abre
Instagram (o TikTok, o WhatsApp) desde la bio o un mensaje es otro navegador, con su propia marca: ábrelo
ahí también con `?interno=1`, o no lo uses para mirar la página.

`?interno` no llega a Google: la dirección que se manda solo conserva las campañas. Tampoco se queda
en la barra: la página lo lee y lo borra en seguida (igual `?ga_debug`), así que copiar la dirección
para compartirla no marca a nadie. Igual, nunca compartas un enlace que tú escribiste con
`?interno=1`: quien lo abra queda marcado como del equipo y sale de los informes. Para que GA4 los
saque de los informes, el filtro de datos "Internal Traffic" (Administrar → Recopilación y modificación
de datos → Filtros de datos) debe estar **activo**; en prueba solo los marca.

| Evento | Parámetros | Cuándo |
|---|---|---|
| `page_view` | | Cada página pública, una vez por carga. La dirección y el origen van sin `?q=` ni `#…` |
| `ver_seccion` | `seccion` (`tarifas`, `menu`, `reservas`…) | Portada: la primera vez que se ve cada sección |
| `clic_contacto` | `tipo` (`whatsapp`, `llamar`, `llegar`, `reserva`, `resena`) | Contacto real. Evento clave |
| `clic_pase` | | Un enlace a `/pase/` desde otra página |
| `clic_red` | `tipo` (`instagram`, `tiktok`, `facebook`) | Redes, en `/enlaces/` y en el pie de página |
| `consulta_pase` | `resultado` (`ok`, `no_encontrado`, `error`), `origen` | Cada consulta en `/pase/` |

Cada clic de `clic_contacto`, `clic_pase` y `clic_red` llega también al conteo propio de arriba con el
mismo tipo (`pase` para `clic_pase`).

Dimensiones personalizadas a crear una vez (Administrar → Definiciones personalizadas → Crear
dimensión, ámbito **Evento**), con el parámetro de evento del mismo nombre:

| Dimensión | Parámetro | Eventos |
|---|---|---|
| Sección | `seccion` | `ver_seccion` |
| Tipo | `tipo` | `clic_contacto`, `clic_red` |
| Resultado | `resultado` | `consulta_pase` |
| Origen | `origen` | `consulta_pase` |

Nunca se manda un dato de la persona: si agregas un evento, tampoco.

## Que Google te encuentre

La página ya lleva títulos, descripciones y datos del negocio para Google. Esto lo haces tú.

**Google Business Profile** (<https://business.google.com>), con el correo de Void Arcade. Es lo que
te pone en el mapa:

- [ ] Revisa si el negocio ya existe en Google Maps. Si existe, reclámalo: no crees otro.
- [ ] Verifica el negocio.
- [ ] Nombre, dirección, teléfono y horario **iguales** a los de la página (`web/data/negocio.ts`).
- [ ] Sitio web: `https://voidarcadecy.com`.
- [ ] Categoría que mejor describa el local, fotos reales y productos con precio.
- [ ] Horario especial en festivos y en diciembre, si cambia.
- [ ] Pide reseñas en el local y respóndelas. No des premios a cambio: Google lo prohíbe.

**Google Search Console** (<https://search.google.com/search-console>):

- [ ] Agrega `voidarcadecy.com` como propiedad de dominio (se verifica con un registro TXT en el DNS).
- [ ] Envía el mapa del sitio: `https://voidarcadecy.com/sitemap.xml`.
- [ ] Con "Inspección de URLs", pide indexar el inicio y las páginas nuevas.
- [ ] Revisa una vez al mes "Páginas" y "Rendimiento".
- [ ] Si cambias el DNS, conserva el registro TXT y vuelve a revisar.
