# Landing — Void Arcade

Landing page de Void Arcade: cyber, sala de juegos y simulador en Facatativá.
En producción: <https://voidarcadecy.com>

La landing es **estática**: HTML, CSS y JavaScript plano, sin framework ni paso de
compilación. Los archivos de `public/` son exactamente los que se publican.

Además hay un pequeño backend para el **Pase VOID** (tarjeta de sellos virtual):
un Cloudflare Worker (`src/`) con una base D1. Solo las rutas `/api/*` pasan por él;
todo lo demás lo sirve Cloudflare directo. Reglas del programa y contrato de la API
en [`docs/pase-void.md`](docs/pase-void.md).

> ⚠️ **No hagas merge a `main` hasta crear la base D1** (sección
> [Pase VOID](#pase-void-backend)). `main` publica solo, y sin la base el despliegue falla.

---

## Estructura

```
wrangler.jsonc         Configuración de Cloudflare: assets, Worker, base D1 y temporada.
package.json           Solo trae wrangler (para el backend local) y los comandos npm.
src/                   Worker del Pase VOID: worker.js (rutas), reglas.js, db.js, auth.js.
migrations/            Esquema de la base D1 (se aplican en orden).
test/                  Pruebas: reglas.test.js (unitarias) y smoke.mjs (integración).
docs/pase-void.md      Reglas del Pase VOID, historias de IG y contrato de la API.
public/                Todo lo que se publica. Esta carpeta es la raíz del sitio.
├── index.html         La landing. Contenido, metadatos SEO y datos estructurados.
├── pase/              /pase: el cliente consulta sus sellos y el ranking.
├── staff/             /staff: panel del equipo (PIN). No se indexa.
├── 404.html           Página de error.
├── css/               styles.css (tokens en :root y componentes), pase.css, staff.css.
├── js/                landing.js, reservas.js (WhatsApp del formulario), pase.js, staff.js.
├── img/               Fotos en WebP (dos tamaños c/u) + logo e iconos. img/sitio/ = fotos
│                      de las secciones (cartas del inicio, tarifas, menú).
├── fonts/             Outfit (títulos) y Barlow (texto), auto-hospedadas.
├── docs/              Menús en PDF.
├── _headers           Reglas de caché y seguridad que aplica Cloudflare.
├── robots.txt         Permite indexación y apunta al sitemap.
├── sitemap.xml        Mapa del sitio para Google.
├── site.webmanifest   Permite "añadir a pantalla de inicio" en el celular.
└── favicon.ico        Icono de la pestaña.

fotos-galeria/         Las fotos de la galería. Aquí es donde trabajas tú.
herramientas/          Script que regenera la galería.
actualizar-galeria.sh  Atajo para correr ese script.
```

Todo lo que esté dentro de `public/` queda accesible en internet. Lo que esté fuera
(este README, `wrangler.jsonc`) no se publica.

La carpeta `Landing cyber sala de juegos/` es el **diseño original** exportado del
editor de canvas. Pesa 139 MB y está en `.gitignore`: se queda en tu computador.

> ⚠️ Esas fotos originales solo existen ahí. Si formateas el computador, se pierden.
> Guarda una copia en un disco externo o en la nube.

---

## Verla en tu computador

Abrir `index.html` con doble clic **no funciona bien**: las rutas son absolutas
(`/css/styles.css`) y necesitan un servidor. Desde la carpeta del proyecto:

```bash
cd public
python3 -m http.server 8000
```

Abre <http://localhost:8000>. Para detenerlo, `Ctrl + C`.

Así ves la landing, pero `/pase` y `/staff` no van a tener datos: para eso necesitas
el backend local (siguiente sección).

---

## Pase VOID (backend)

### Probarlo en tu computador

Necesitas Node.js 20 o más. Desde la carpeta del proyecto:

```bash
npm install
cp .dev.vars.example .dev.vars      # y cambia SETUP_KEY por una clave tuya
npm run db:local                    # crea la base local y aplica migrations/
npm run dev                         # http://localhost:8787
```

Antes del 3 de diciembre el sistema no deja registrar sellos (la temporada no ha
empezado). Para probar igual: `npx wrangler dev --var PROGRAM_START:2026-11-01`.

Abre <http://localhost:8787/staff/> en **Chrome** (Safari no guarda la cookie en
`http://`). La primera vez sale el formulario de configuración: pones la `SETUP_KEY`,
tu nombre, iniciales y un PIN de 6 a 8 dígitos, y quedas como admin. Desde la pestaña
**Equipo** creas a los cajeros, cada uno con su propio PIN.

Pruebas:

```bash
npm test                            # reglas del programa (unitarias)
```

La prueba de integración (`test/smoke.mjs`) recorre todo el flujo contra un servidor
local con base vacía; las instrucciones están al inicio del archivo.

### Ponerlo en producción (una sola vez)

1. Inicia sesión en Cloudflare desde la terminal: `npx wrangler login`
2. Crea la base: `npx wrangler d1 create void-pase`
3. Copia el `database_id` que te devuelve y pégalo en `wrangler.jsonc`, en lugar de
   `PENDIENTE-crear-con-wrangler-d1-create`.
4. Crea las tablas en la base real: `npx wrangler d1 migrations apply void-pase --remote`
5. Guarda la clave de configuración: `npx wrangler secret put SETUP_KEY`
6. Ahora sí: merge a `main` y push. Cuando se publique, entra a
   <https://voidarcadecy.com/staff/> y crea el primer admin con esa clave.
7. Recomendado: en Cloudflare → **Security** → **WAF** → **Rate limiting rules**, una
   regla para `/api/staff/login` (10 por minuto por IP). El plan gratis incluye una.

Si en el futuro se agrega una migración nueva en `migrations/`, repite el paso 4.

### Cambiar la temporada

Las fechas están en `wrangler.jsonc` → `vars` (`PROGRAM_START` y `PROGRAM_END`, en hora
de Bogotá). Fuera de esas fechas no se registran sellos, canjes ni historias.

---

## Desplegar

El proyecto ya está conectado a Cloudflare. **Cada `git push` a `main` republica el
sitio automáticamente**, sin que tengas que entrar al panel.

Cloudflare ejecuta `npx wrangler deploy`, que lee `wrangler.jsonc` y sube `public/`.
No hay build command: no hace falta.

### Si tienes que reconectarlo desde cero

1. <https://dash.cloudflare.com> → **Compute** → **Workers** → **Create**.
2. **Import a repository** → autoriza GitHub → elige `voidarcadecontacto-sudo/Landing`.
3. Configuración:
   - Project name: `landing`
   - Build command: *(vacío)*
   - Deploy command: `npx wrangler deploy`
4. **Deploy**.

---

## Conectar el dominio voidarcadecy.com (está en Hostinger)

`voidarcadecy.com` es un dominio **apex** (sin `www` adelante). Para esos, Cloudflare
necesita manejar el DNS completo: **hay que cambiar los nameservers en Hostinger**.
El truco de poner solo un CNAME funciona para subdominios, no para el dominio raíz.

**Antes de empezar:** si usas correo con ese dominio (algo@voidarcadecy.com), revisa
que Cloudflare importe los registros MX en el paso 2. Si se pierden, el correo deja
de llegar.

### 1. Agregar el dominio en Cloudflare

- Panel de Cloudflare → **Add a domain** → escribe `voidarcadecy.com`.
- Elige el plan **Free**.
- Cloudflare escanea los registros DNS actuales. **Revisa que estén todos**, sobre
  todo los MX del correo. Si falta alguno, agrégalo a mano ahora.
- Al final te muestra **dos nameservers**, algo como
  `xxxx.ns.cloudflare.com` y `yyyy.ns.cloudflare.com`. Cópialos.

### 2. Cambiar los nameservers en Hostinger

- Entra a <https://hpanel.hostinger.com> → **Dominios** → `voidarcadecy.com`.
- Busca **Servidores DNS / Nameservers** → **Cambiar** → **Usar nameservers personalizados**.
- Borra los de Hostinger y pega los dos de Cloudflare.
- Guarda.

### 3. Esperar

La propagación tarda entre unos minutos y unas horas. Cloudflare te manda un correo
cuando el dominio queda activo. No sigas al paso 4 antes de eso.

### 4. Apuntar el dominio al sitio

- Cloudflare → **Compute** → **Workers** → proyecto `landing` → **Settings** →
  **Domains & Routes** → **Add** → **Custom domain**.
- Agrega `voidarcadecy.com`.
- Repite con `www.voidarcadecy.com` para que ambos funcionen.

El certificado HTTPS se emite solo. No compres SSL en Hostinger: no hace falta.

> No crees los registros DNS a mano antes de agregar el dominio en el proyecto.
> Si lo haces al revés, el sitio responde error 522.

---

## Cómo cambiar cosas

**Precios, productos, horarios** → están en `public/index.html` como texto normal.

Ojo con los precios que aparecen **repetidos**. Si cambias uno, cambia el otro:

| Precio | Aparece en |
|---|---|
| Tarifas por hora | Tarjetas de estaciones **y** tabla de paquetes por horas |
| Paquetes de fiesta | Tarjetas Alfa/Beta/Gamma **y** tabla comparativa |
| Abono del 30% | Tarjetas de fiesta **y** última fila de la tabla comparativa |

Los precios también están en los datos estructurados (el bloque `application/ld+json`
al inicio del archivo). Eso es lo que Google lee: si cambias un precio importante,
actualízalo ahí también.

**Menú** → sección `#menu` de `public/index.html`, como texto. Ya no hay PDF: los enlaces viejos
(`/docs/menu-*.pdf`) redirigen al menú de la página con `public/_redirects`. El último menú
cargado es el de diciembre de 2026.

**PDF de fiestas** → reemplaza `public/docs/fiestas-eventos.pdf` con el mismo nombre.

**Colores** → arriba de `public/css/styles.css`, en el bloque `:root`.

**Promo de temporada** (sección `#temporada`: cuenta regresiva, historia de IG y Pase
VOID) → en `public/index.html`. La cuenta regresiva toma las fechas de los atributos
`data-start` y `data-end` del bloque `.countdown` y se oculta sola cuando termina la temporada.

**Número de WhatsApp** → está en `public/js/reservas.js` (constante `TELEFONO`) y
varias veces en `public/index.html`:

```bash
grep -rl 573103420856 public | xargs sed -i '' 's|573103420856|TU-NUMERO|g'
```

**Fotos de la galería** → tienen su propio flujo, más abajo.

---

## Cambiar las fotos de la galería

No edites el HTML ni toques `public/img/fotos/`. Todo se maneja desde
`fotos-galeria/` y un comando.

### Agregar fotos

1. **Copia las fotos** a `fotos-galeria/`. Sirve cualquier formato (JPG, PNG,
   HEIC del iPhone) y cualquier tamaño. Si las bajaste de Instagram, tíralas ahí
   tal cual.

2. **Nómbralas con un número al inicio.** Ese número decide el orden en que
   aparecen:

   ```
   01-sala-neon.webp
   02-mario-kart.webp
   07-torneo-septiembre.jpg   ← la nueva
   ```

3. **Descríbelas** en `fotos-galeria/descripciones.txt`, una línea por foto:

   ```
   07-torneo-septiembre.jpg | Finalistas del torneo de FC 26 recibiendo sus premios
   ```

   La descripción no es decorativa: es el texto `alt` de la imagen. La leen Google
   y los lectores de pantalla de personas ciegas. Describe lo que se ve de verdad.

4. **Corre el comando:**

   ```bash
   ./actualizar-galeria.sh
   ```

5. **Míralo** antes de publicar:

   ```bash
   cd public && python3 -m http.server 8000
   ```

6. **Publícalo:**

   ```bash
   git add -A && git commit -m "Actualiza fotos de la galeria" && git push
   ```

En un par de minutos está en <https://voidarcadecy.com>.

### Quitar o reordenar

- **Quitar una foto:** bórrala de `fotos-galeria/` y corre el comando. El script
  limpia solo los archivos que quedaron sueltos.
- **Reordenar:** cambia los números del inicio del nombre y corre el comando.
- **Dejarla fuera sin borrarla:** pon `!` al inicio de su línea en
  `descripciones.txt`. Sirve para no repetir en la galería fotos que ya salen en otras
  secciones (cartas del inicio, tarifas, menú).

La regla es simple: **lo que esté en `fotos-galeria/` (sin `!`) es lo que sale en la web.**

### Si una foto queda mal encuadrada

Las fotos se recortan a formato 4:3 tomando el centro. Si una queda cortada donde
no debe, agrega un tercer campo en `descripciones.txt`:

```
07-torneo.jpg | Finalistas del torneo         | 0.3
```

`0.3` mueve el recorte hacia arriba (`0` = tope, `1` = fondo). Corre el comando,
mira cómo quedó, ajusta el número. No se daña nada por probar.

### Lo que el script hace por ti

Recorta a 4:3, genera dos tamaños en WebP (400px y 800px) para que los celulares
bajen la versión liviana y las pantallas retina la grande, escribe el `srcset` y
las medidas que evitan que la página salte al cargar, y reescribe el bloque de la
galería en `index.html`.

Las fotos de las **tarjetas de evento** (`ganadores`, `evento-lleno`) no son parte
de este flujo — llevan título y texto, así que se editan a mano en `index.html`.

### Videos cortos

Debajo de la galería hay tres clips sin sonido (`public/video/*.mp4`, con su foto de
portada `.webp` del mismo nombre). No los toca el script: el bloque `.clips` se edita a mano
en `index.html`. Cada uno dura 6 segundos, va a 540×720 y pesa menos de 320 KB. Se descargan
solo cuando entran en pantalla, y no arrancan solos si el visitante tiene ahorro de datos o
movimiento reducido. Para uno nuevo, parte de esto (ajusta `-ss` y `crop`):

```bash
ffmpeg -ss 0 -t 6 -i original.MOV -an -vf "crop=1080:1440:0:300,scale=540:720,fps=24,format=yuv420p" -map_metadata -1 -c:v libx264 -preset veryslow -crf 28 -movflags +faststart public/video/nombre.mp4
```

Los archivos crudos de lo que sí se usó quedan en `fotos-galeria/originales/`, que no se
sube a Git ni a la web.

> Las fotos en `fotos-galeria/` están guardadas a 2000px y sí se versionan en Git.
> Eso las respalda en GitHub y permite regenerar todo desde cero.

---

## Que Google te encuentre

El código ya trae lo que le corresponde: HTML semántico, título y descripción,
Open Graph, `sitemap.xml`, `robots.txt`, `alt` en todas las imágenes y datos
estructurados (`LocalBusiness` con dirección y horarios, más el `Event` del torneo).

Falta lo que solo puedes hacer tú, y **pesa más que el sitio web** para un negocio local:

1. **Google Business Profile** — <https://business.google.com>. Lo más importante de
   todo. Es lo que te hace aparecer en el mapa cuando alguien busca "sala de juegos
   Facatativá". Verifica el negocio, sube fotos, pon el horario real y enlaza
   `voidarcadecy.com`.
2. **Google Search Console** — <https://search.google.com/search-console>. Verifica el
   dominio y envía `https://voidarcadecy.com/sitemap.xml`.
3. **Reseñas.** El botón de Google Maps ya está en la página. Pídelas en el local:
   la cantidad y frecuencia de reseñas es de los factores más fuertes en búsqueda local.
4. **Mantén el sitio vivo.** Actualiza precios y eventos cuando cambien.

Cuando anuncies un torneo nuevo, actualiza la tarjeta de torneos en `index.html`
(hoy dice "Ya se jugó" para el de FC 26).

---

## Rendimiento

Las fotos originales pesaban 139 MB. En WebP y dos tamaños pesan unos cientos de KB,
y solo se descargan si el visitante baja hasta ellas (`loading="lazy"`).

Lo que carga un celular al abrir la página por primera vez: **~64 KB**.

Las tipografías están auto-hospedadas en `public/fonts/` en vez de pedirlas al CDN de
Google: una conexión menos y el texto aparece antes. Las fotos de las cartas del inicio
solo se cargan en pantallas anchas: el celular no las descarga.

---

## Ramas

- `main` — lo que está publicado en producción.
- `develop` — integración. Trabaja aquí y haz merge a `main` cuando esté listo.
- `feature/*` — una rama por cambio, sale de `develop` y vuelve a `develop`.
