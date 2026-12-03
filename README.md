# Void Arcade: página web y Pase VOID

Página de Void Arcade (sala de juegos y simuladores en Facatativá): <https://voidarcadecy.com>.
Incluye el **Pase VOID**: `/pase` para los clientes y `/staff` para el equipo.

> **Ojo: subir a `main` publica.** Cada `git push` o merge a `main` publica la página en la cuenta de
> Cloudflare donde está hoy el dominio. Cloudflare publica **solo la página, no la API del Pase**:
> allá `/pase` no puede consultar sellos y `/staff` no funciona. La API vive en AWS y
> `voidarcadecy.com` **todavía no apunta a AWS**. Antes de un merge, lee
> [Antes de unir a main](#antes-de-unir-a-main).

## Qué hay en cada carpeta

| Carpeta | Qué es |
|---|---|
| `web/data/` | **Lo que cambia seguido**: precios, menú, horario, fiestas, torneos |
| `config/temporada.json` | Fechas del Pase VOID |
| `fotos-galeria/` | Fotos de la galería |
| `public/` | Archivos que se publican tal cual: imágenes, videos, cabeceras |
| `web/` | El resto de la página (Astro): `pages`, `components`, `styles`, `scripts` |
| `api/`, `migrations/` | Reglas y base de datos del Pase VOID ([detalle](docs/pase-void.md)) |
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

### Fechas del Pase VOID

En `config/temporada.json`, con formato año-mes-día. Los dos días cuentan:

```json
{ "inicio": "2026-12-03", "fin": "2027-01-12" }
```

De ahí salen los textos, la cuenta regresiva y las fechas en que la API acepta sellos. Hay que
publicar **en los dos lados**: la página (Cloudflare) y AWS. Si no, la página dice una fecha y la caja
aplica otra. Si cambia el fin, revisa también `borradoMaximo` en `web/data/negocio.ts`.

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

1. Crea una rama, haz el cambio y corre `npm run verificar`.
2. Abre un pull request a `main` y espera las pruebas en verde.
3. El merge publica la página en Cloudflare, que lee `wrangler.jsonc`: construye y sube `dist/`.

**API y panel del Pase (AWS):** se publican aparte y a mano, con [`infra/README.md`](infra/README.md).
Ahí están también los costos, las copias de la base y cómo borrar.

### Antes de unir a main

Sigue los pasos en orden y no pases al siguiente hasta que el anterior funcione. **Unir va de último**: si se
une primero, `/pase/` queda publicada sin su API y dice que no está disponible.

1. Pruebas en verde en el pull request.
2. Publica la API de producción: `./infra/publicar.sh prod` ([guía](infra/README.md#publicar)).
3. Entra a `/staff/` en la URL de CloudFront y crea el primer admin con la `SETUP_KEY`.
4. Conecta el dominio con la API, con **una** de las dos opciones de [Dominio](#dominio-pendiente). Si lo
   dejas en Cloudflare, la variable y el cambio de `connect-src` van antes de unir: toman efecto con el merge.
5. Une a `main`.
6. Comprueba en `voidarcadecy.com`: `/pase/` abre, una consulta responde y el ranking carga.

**¿La página tiene que salir antes que la API?** Entonces, en el mismo pull request, cambia el botón de la
barra: en `web/components/Nav.astro`, `boton` queda así.

```ts
boton = { texto: 'Reservar', href: ancla('reservas', ruta), variante: 'primary' },
```

Une, y cuando termines los pasos 2 a 4 vuelve a poner
`{ texto: 'Pase VOID', href: '/pase/', variante: 'primary' }` y publica. Mientras tanto no registres
jugadores: `/pase/` avisa que no está disponible.

**Datos personales.** Lo hace el dueño; los tres primeros, antes de registrar al primer jugador real:

- [ ] Llena `razonSocial`, `nit` y `correoDatos` en `web/data/negocio.ts` → `legal`, con datos reales, y
  publica. Confirma también `vigenteDesde`: no puede ser anterior al día en que se publica la política.
- [ ] Imprime el [aviso](#aviso-de-privacidad-para-la-caja) **después** de llenar `legal` y pégalo en caja.
- [ ] Lee el QR impreso con un celular: debe abrir `/privacidad/`.
- [ ] **Antes del 31 de enero de 2027** (`borradoMaximo`): entra al panel → Equipo → "Datos de los
  clientes" y borra los datos de la temporada. Se puede desde el día siguiente al cierre, pero espera a que no
  queden horas gratis por usar (vencen a los 7 días). Nadie lo hace por ti y la política lo promete: pon un
  recordatorio.

**Ajustes de la zona en Cloudflare.** Los hace el dueño, una sola vez y sin esperar el merge. Valen
mientras el dominio pase por Cloudflare (nube naranja); en AWS ya los hace CloudFront:

- [ ] SSL/TLS → Edge Certificates → **Always Use HTTPS**: activado.
- [ ] Rules → Redirect Rules → plantilla **Redirect from WWW to root**: código 301 y conservar la
  consulta (*Preserve query string*).
- [ ] Comprueba: `curl -sI http://voidarcadecy.com/` y `curl -sI https://www.voidarcadecy.com/` deben
  responder `301` hacia `https://voidarcadecy.com/`.

La página manda HSTS: quien la visitó solo entra por HTTPS durante un año. No dejes el dominio sin
certificado.

### Dominio (pendiente)

Mientras siga en Cloudflare hay dos opciones:

- **Pasarlo a AWS.** Página, `/pase` y `/staff` quedan en un solo lugar. Pasos en
  [`infra/README.md`](infra/README.md#dominio-pendiente).
- **Dejarlo en Cloudflare.** Publica primero en AWS y después, en Cloudflare, agrega la variable de
  construcción `PUBLIC_API_PASE` con la dirección de AWS. Esa dirección también va en `connect-src` de
  la regla `/*` de `public/_headers` y de `CabecerasSitio` en `infra/web.yaml` (deben quedar iguales).
  Así funciona `/pase`; el panel se usa en la dirección de AWS y los clics no se cuentan.

Si la publicación en Cloudflare falla por la versión de Node, agrega allá la variable de construcción
`NODE_VERSION=24`.

## Cuántos clics

La página cuenta los clics en WhatsApp (`whatsapp`), llamar (`llamar`), cómo llegar (`llegar`) y Pase
VOID (`pase`), y los envíos del formulario (`reserva`). Sin cookies, sin IP y sin datos de la persona:
solo el tipo y la hora. Funciona en el sitio de AWS; en Cloudflare no hay quien los reciba.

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
Son aproximados: hay navegadores que bloquean estos avisos.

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
- [ ] Si el dominio pasa a AWS, conserva el registro TXT y vuelve a revisar.
