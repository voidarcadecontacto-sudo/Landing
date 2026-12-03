# Pase VOID + Historia de Instagram — especificación técnica

Fuente de las reglas: documento "Propuesta VOID ARCADE: Historia de Instagram + Pase VOID"
(25 nov 2026). Este archivo es el contrato entre la API (`api/`), las páginas (`web/pages/pase/`,
`web/pages/staff/`) y las pruebas (`test/`). Si algo cambia, se cambia aquí primero.

## Decisiones del dueño

- Acceso staff: **iniciales + PIN por empleado**. Cada sello/canje/historia queda firmado con las
  iniciales del empleado que inició sesión. Un admin crea, desactiva y resetea empleados.
- Ranking público: **Top 10** por sellos de la temporada, con **alias parcial**
  (`@dav***` o `David R.`). Menores: `Jugador V-00**`, sin el código completo (con él
  cualquiera podría consultar su pase). La consulta personal muestra cómo va la tarjeta, sin fechas
  de visitas.
- Las **historias de Instagram también se registran** en el sistema.
- La API y la base viven en **AWS**, con gasto mínimo. Los recursos los crea el dueño con los pasos
  de [`infra/README.md`](../infra/README.md); en el computador todo se prueba con una base local.

## Stack

- **Página:** HTML estático que construye Astro desde `web/`. `/pase` y `/staff` son JavaScript plano
  (`web/scripts/pase.js` y `staff.js`).
- **API:** `api/` en JavaScript plano, sin dependencias. Recibe una `Request` y devuelve una
  `Response`: `worker.js` (rutas), `reglas.js` (reglas puras), `db.js` (SQL), `auth.js` (PIN, sesiones y
  límites), `http.js` (errores y JSON).
- **Dónde corre:** CloudFront → API Gateway → una Lambda (`infra/lambda.mjs`).
- **Base:** un archivo SQLite en un bucket privado de S3 (`infra/base.mjs`), con 30 días de versiones.
  Cada escritura se sube solo si nadie cambió el archivo antes (`If-Match`).
- **Local:** `npm run preview` (`infra/local.mjs`) sirve `dist/` y la API con varias "Lambdas" simuladas
  y las mismas reglas de escritura.
- Zona horaria del negocio: **America/Bogota (UTC−5, sin horario de verano)**. Toda
  "fecha de visita" es la fecha en Bogotá (`YYYY-MM-DD`).
- Temporada: `config/temporada.json` (inclusive), única fuente para la página y la API. La Lambda la
  recibe como `PROGRAM_START` y `PROGRAM_END`; en local esas variables sirven para probar otras fechas.
- Secreto `SETUP_KEY` (para crear el primer admin). En local va en `.dev.vars` (ignorado por git; hay
  `.dev.vars.example`). En AWS lo crea `infra/publicar.sh` en `infra/.secretos-<entorno>`.

## Reglas de negocio (las aplica el servidor, no la página)

### Pase VOID (tarjeta de sellos virtual)
1. Un sello `horas` = cada 2 horas **pagadas** (las horas gratis no suman).
   Un sello `comida` = compra de comida por el valor de un ramen ($20.000) o más.
2. **Máximo 2 sellos por visita** = por jugador por fecha de Bogotá (sumando todas sus tarjetas,
   sin contar sellos anulados).
3. Tarjeta de **5 sellos**. Como el premio de 5 exige **mínimo 2 de comida**, una tarjeta admite
   **máximo 3 sellos de `horas`**; el 4.º horas se rechaza con mensaje claro.
4. **Premio de 3** (bebida + 1 hora): disponible con ≥3 sellos, una vez por tarjeta, **no cierra**
   la tarjeta.
5. **Premio de 5** (ramen + 2 horas): requiere 5 sellos y ≥2 de comida. Cierra la tarjeta
   (`completada`) y se entrega automáticamente una tarjeta nueva. Si el premio de 3 no se
   había canjeado, sigue disponible antes de canjear el de 5 (la UI lo avisa).
6. Cada tarjeta **vence 30 días** después de entregada (`expires_at = issued_at + 30 días`, fin del
   día en Bogotá), **pero nunca después de `PROGRAM_END`**: `expires_at = min(issued_at + 30, PROGRAM_END)`.
   Una tarjeta vencida no recibe sellos ni canjes. Al poner un sello sin tarjeta
   activa, se entrega una nueva automáticamente.
7. Nada (sellos, canjes, historias) se registra fuera de la temporada. Por eso, después de
   `PROGRAM_END` toda tarjeta no completada se muestra **vencida** (aunque su `expires_at` sea
   posterior), sus premios como `bloqueado` y `missing` explica que la temporada terminó: la
   consulta nunca promete un premio que la caja no puede canjear. Si el dueño decide dar días de
   gracia para canjear, se cambia aquí primero (hoy no hay gracia).
8. Solo el staff pone sellos. Cada sello guarda fecha, hora e iniciales del empleado.
9. Anular un sello: admin siempre; cajero solo los suyos del mismo día. Requiere motivo. No se
   borra nada: se marca `voided_at`.
10. Todo premio se registra en caja (POS) como venta con 100% de descuento — la UI lo recuerda.

### Historia de Instagram
1. Requisito: historia con tag a @voidarcadecy + ubicación, visible, y **mínimo 1 hora pagada**
   (el staff lo confirma con una casilla obligatoria).
2. Premio: 1 hora gratis; **+ bebida gratis si consume comida** (casilla).
3. **1 vez por semana por cuenta** de Instagram (semana calendario lunes–domingo, Bogotá).
4. **1 premio por consola/estación por visita**: si la misma estación ya tuvo premio de historia
   en las últimas 4 horas, se rechaza salvo `force: true` (el staff confirma que es otro grupo).
   Las estaciones se comparan por su **clave canónica** (`station_key`: solo letras y dígitos, en
   mayúsculas), así que "PS5-1", "PS5 1" y "PS51" son la misma.
5. La hora gratis se usa el mismo día o en la próxima visita **dentro de 7 días**; el staff la marca
   como usada. Depende de ocupación: es decisión del operador (solo texto en la UI).
6. **No acumulable con el Pase en la misma visita**: si el jugador vinculado ya tiene un canje del
   Pase ese día, se rechaza la historia, y viceversa (canje rechazado si ese día tuvo historia).
   Los sellos sí se pueden poner el mismo día.
7. Menores: **no se guarda su Instagram**. Se registran como jugador `is_minor=1` con su número de
   bono/tarjeta (`V-0012`), y la historia se asocia a ese jugador.
8. En caja se pregunta si es su primera visita (casilla `first_visit`) → métrica de clientes nuevos.

## Modelo de datos (SQLite): `migrations/`

`infra/base.mjs` aplica solo las migraciones que falten, al abrir la base. Una migración publicada no
se edita: se agrega otra.

```
staff(id INTEGER PK, name TEXT NOT NULL, initials TEXT NOT NULL, role TEXT CHECK(role IN ('admin','cajero')),
      pin_hash TEXT NOT NULL, pin_salt TEXT NOT NULL, active INTEGER DEFAULT 1, created_at TEXT)
sessions(token_hash TEXT PK, staff_id INTEGER, expires_at TEXT)
login_attempts(ip TEXT, at TEXT,                       -- intentos de ingreso fallidos
      kind TEXT DEFAULT 'nuevo', device TEXT, account TEXT) -- 0003: clase de aparato, aparato e iniciales
staff_devices(token_hash TEXT, staff_id INTEGER, last_at TEXT, PK(token_hash, staff_id)) -- 0003
players(id INTEGER PK, code TEXT UNIQUE,              -- 'V-0001' secuencial: número de tarjeta/bono
        name TEXT NOT NULL, phone TEXT UNIQUE,        -- normalizado '57' + 10 dígitos
        ig TEXT UNIQUE,                               -- minúsculas, sin @; NULL si menor
        is_minor INTEGER DEFAULT 0, created_at TEXT, created_by INTEGER,
        consent_at TEXT, consent_by INTEGER,          -- 0003: autorización de datos (NULL = falta)
        deleted_at TEXT, deleted_by INTEGER)          -- 0003: datos personales borrados
cards(id INTEGER PK, player_id INTEGER, seq INTEGER,  -- tarjeta n.º 1, 2, 3 del jugador
      issued_at TEXT, expires_at TEXT, completed_at TEXT, issued_by INTEGER)
stamps(id INTEGER PK, card_id INTEGER, player_id INTEGER, kind TEXT CHECK(kind IN ('horas','comida')),
       visit_date TEXT, staff_id INTEGER, created_at TEXT, voided_at TEXT, void_reason TEXT, voided_by INTEGER)
redemptions(id INTEGER PK, card_id INTEGER, player_id INTEGER, tier INTEGER CHECK(tier IN (3,5)),
            visit_date TEXT, staff_id INTEGER, created_at TEXT, UNIQUE(card_id, tier))
stories(id INTEGER PK, player_id INTEGER, ig TEXT, week_start TEXT, visit_date TEXT, station TEXT,
        with_drink INTEGER, first_visit INTEGER, expires_on TEXT, used_at TEXT, used_by INTEGER,
        staff_id INTEGER, created_at TEXT,
        station_key TEXT)                             -- 0002: clave canónica de la estación
rate_hits(bucket TEXT, at TEXT)                       -- 0002: límite de consultas; vive en memoria, no en S3
```
`migrations/0002_concurrencia.sql` agrega `stories.station_key`, el índice único
`stories(COALESCE(ig, 'p' || player_id), week_start)` (respaldo de "1 historia por semana") y `rate_hits`.
Estado de tarjeta derivado: `completada` si `completed_at`, `vencida` si hoy > `expires_at`, si no `activa`.
Índices en `players(phone)`, `players(ig)`, `stamps(player_id, visit_date)`, `stories(ig, week_start)`.

### Concurrencia
Dos cajas pueden registrar al mismo jugador a la vez (o un reintento de red repite la
petición). Por eso las reglas no solo se validan en JavaScript: **la escritura misma las exige**
con un `INSERT ... SELECT ... WHERE <reglas>` que SQLite ejecuta de forma atómica, y el servidor
revisa cuántas filas entraron (`meta.changes`). Si no entró nada, vuelve a evaluar con datos
frescos y responde 409 con el motivo.
- Sellos: tarjeta activa, `sellos de hoy + count <= 2`, `total + count <= 5`, `horas + count <= 3`.
- Tarjeta nueva: solo si el jugador no tiene una activa.
- Canjes: tarjeta activa, premio no canjeado, ≥3/≥5 sellos (≥2 de comida para el de 5) y sin
  historia ese día. El cierre de la tarjeta y la tarjeta nueva dependen de que el canje exista.
- Historias: sin historia de la cuenta esa semana, sin canje del jugador ese día y, salvo `force`,
  sin premio en esa `station_key` en las últimas 4 horas.

Además, la base se sube a S3 solo si nadie la cambió mientras tanto (`If-Match`). Si otra Lambda
escribió primero, la petición se repite completa con los datos nuevos (`infra/base.mjs`).

## Seguridad

- **Ingreso con iniciales + PIN.** Las iniciales identifican la cuenta (no distinguen mayúsculas ni
  tildes) y el PIN la abre. Hash **PBKDF2-SHA256** (Web Crypto, 100.000 iteraciones, sal de 16 bytes).
  Si las iniciales no existen se calcula igual un PBKDF2 y el mensaje es el mismo: no se puede
  averiguar quién trabaja aquí.
- **PIN nuevo** (setup, empleado nuevo, cambio, reactivación): 6–8 dígitos y nada fácil de adivinar.
  Se rechazan secuencias, repetidos, líneas del teclado y fechas (DDMMAA, AAMMDD…). El
  ingreso acepta 4–8 para no dejar fuera PIN viejos. Dos personas pueden tener el mismo PIN: rechazarlo
  le confirmaría al admin el PIN de otra persona, y las iniciales ya las distinguen.
- **Aparatos conocidos.** Al entrar bien, el navegador recibe la cookie `void_equipo` (32 bytes
  aleatorios, `HttpOnly; Secure; SameSite=Strict; Path=/api/staff`, 180 días; en la base solo va su
  SHA-256). Los intentos fallidos se cuentan aparte según el aparato:

  | Aparato | Se cuenta por | Tope |
  |---|---|---|
  | Esa cuenta ya entró aquí | aparato + cuenta | 5 en 15 min, 30 en 24 h |
  | Conocido por otra persona del equipo | cuenta | 5 en 15 min, 20 en 24 h |
  | Nuevo | red (IPv6 por su /64) | 5 en 15 min |
  | Nuevo | cuenta | 10 en 15 min, 50 en 24 h |
  | Nuevo | todos los aparatos nuevos | 30 en 15 min |

  Así, un cliente en el mismo wifi, aunque sepa las iniciales, no deja a la caja sin ingreso. Cada
  intento se **reserva antes** de calcular el PBKDF2 con un INSERT condicionado (atómico). Un ingreso
  correcto libera **solo su propio intento**: nadie puede alternar su PIN con intentos sobre otra cuenta.
  Desactivar a alguien olvida sus aparatos. Cambiarle el PIN también, salvo el aparato desde donde se cambia.
  Un **PIN nuevo** borra además todos los fallos de esa cuenta, también los de aparatos nuevos. Los de otras
  cuentas siguen contando para el tope por red y el general. De cada persona se recuerdan los 20 aparatos
  más recientes.
- **Cambia los PIN desde la caja.** Si el admin lo hace desde otro aparato y en la caja solo había entrado
  esa persona, la caja pasa a ser un aparato nuevo: el tope por red o el general todavía pueden frenarla
  hasta 15 minutos, y más si el ataque sigue. Para evitarlo, que al menos un admin entre una vez en la caja:
  con eso sigue siendo del equipo.
- Lo que no cubre: mientras dure un ataque, un aparato nuevo puede quedar frenado (entra primero desde la
  caja). Entrar desde un computador de clientes lo deja como aparato conocido: **no uses el panel ahí**.
  Si el único admin se queda por fuera, mira [qué hacer](#el-único-admin-no-puede-entrar).
- **Setup sin límite de intentos**, a propósito: `SETUP_KEY` tiene 96 bits aleatorios y no se adivina
  probando. Con un límite, cualquiera podría impedir que el dueño cree su cuenta.
- **Iniciales únicas** entre el equipo activo. No hay índice único en la base: si una base vieja trae dos
  personas con las mismas, cada una sigue entrando con su PIN, el panel avisa "Iniciales repetidas" y hay
  que corregirlas antes de cambiarles el PIN.
- **Reactivar** a alguien exige un PIN nuevo, distinto del que tenía. Los demás cambios de PIN no se comparan.
- API Gateway limita cada parte por separado: la tabla está en [`infra/README.md`](../infra/README.md#costo-estimado),
  "Límites de la API".
- Sesión: token aleatorio de 32 bytes en cookie `void_staff` `HttpOnly; Secure; SameSite=Strict;
  Path=/`, 12 horas. En BD solo se guarda su SHA-256.
- Toda escritura del staff exige sesión válida y cabecera `Content-Type: application/json`
  (bloquea formularios cruzados). Rutas de admin exigen `role='admin'`.
- Consultas SQL siempre con parámetros (`.bind()`), nunca concatenadas.
- La consulta pública nunca devuelve teléfono, Instagram completo ni fechas de sellos, visitas o
  historias: los códigos son consecutivos y cualquiera puede probarlos. Sí muestra el vencimiento de la
  tarjeta, porque el jugador lo necesita (de ahí se puede deducir cuándo se la entregaron). Tiene un límite de
  **30 consultas por minuto por red** (429), contadas en la memoria de cada Lambda. El teléfono
  y el Instagram viajan en el cuerpo de un POST, nunca en la URL.
- `/staff` lleva `Content-Security-Policy` estricta (solo recursos propios, sin scripts ni estilos
  en línea, `frame-ancestors 'none'`).
- `/staff` lleva `noindex`, en la página y en la cabecera. El panel y la API van con
  `Cache-Control: no-store`. Las cabeceras de la página están en `infra/web.yaml` (AWS) y
  `public/_headers` (Cloudflare); las de la API, en `api/http.js`.

### El único admin no puede entrar

Lo mejor es que no pase: ten **dos admins** y que cada uno haya entrado en la caja y en su celular.

1. **Entra desde un aparato del equipo.** Sirve cualquiera donde alguien haya ingresado en los últimos 180
   días, como la caja, si no le borraron las cookies. Ahí no cuentan los fallos de aparatos nuevos. Si es otro
   admin el que entra, que te ponga un PIN nuevo.
2. **Si no hay ninguno, espera:** 15 minutos, o hasta 24 horas si a tu cuenta le hicieron 50 intentos en el
   día. Si el ataque sigue, se puede volver a llenar.
3. **Si no puedes esperar u olvidaste el PIN**, el dueño lo arregla en la base, desde este repo, con permisos
   de AWS y sin nadie usando el panel. La `SETUP_KEY` no sirve: solo crea el primer empleado.

Descarga la base en una carpeta temporal, fuera del repo porque tiene datos de clientes, y quita los frenos
de ingreso:

```bash
BUCKET=void-arcade-prod-base-<cuenta>
export COPIA="$(mktemp -d)/copia.sqlite"
ETAG=$(aws s3api get-object --bucket $BUCKET --key pase.sqlite "$COPIA" --query ETag --output text)
sqlite3 "$COPIA" 'DELETE FROM login_attempts'
```

Solo si olvidaste el PIN: pega esta línea sola, escribe el PIN nuevo (no se ve) y Enter.

```bash
read -rs PIN
```

Cambia `AB` por tus iniciales. Debe decir `Cuentas cambiadas (debe ser 1): 1`; si no, no sigas.

```bash
export PIN INICIALES=AB
node --input-type=module -e "
  import { DatabaseSync } from 'node:sqlite';
  import { hashPin } from './api/auth.js';
  import { pinNuevoValido } from './api/reglas.js';
  const { COPIA, PIN, INICIALES } = process.env;
  if (pinNuevoValido(PIN) === false) throw new Error('PIN: 6 a 8 dígitos, sin fechas ni secuencias');
  const { hash, salt } = await hashPin(PIN);
  const r = new DatabaseSync(COPIA)
    .prepare(\"UPDATE staff SET pin_hash = ?, pin_salt = ? WHERE initials = ? AND role = 'admin' AND active = 1\")
    .run(hash, salt, INICIALES);
  console.log('Cuentas cambiadas (debe ser 1):', r.changes);"
unset PIN
```

Súbela. Si falla con 412, alguien usó el panel mientras tanto: repite desde el principio.

```bash
aws s3api put-object --bucket $BUCKET --key pase.sqlite --body "$COPIA" \
  --content-type application/vnd.sqlite3 --if-match "$ETAG"
rm "$COPIA"
```

Entra enseguida: ese aparato queda como conocido.

## Datos personales (Ley 1581 de 2012)

La política que lee el cliente está en `/privacidad/` (`web/pages/privacidad/`). Si cambia lo que se
guarda, cambian las dos, y también el resumen impreso de `/privacidad/aviso/`.

- **Autorización.** Sin la casilla de autorización no se crea el jugador. Para un menor, la da su
  acudiente. El equipo informa **al pedirla**, sin esperar la pregunta: el panel trae qué decir (para qué se
  usan los datos y cómo sale en el ranking) y el enlace a la política. En caja va además el aviso impreso
  (`/privacidad/aviso/`). Se guarda la fecha y quién la registró. Los jugadores de antes quedan con "falta
  la autorización" en la ficha, hasta que el equipo la pida y la registre.
- **Historias sin pase.** Solo se registran si la persona autoriza guardar su @ (casilla del formulario; la
  API la exige cuando la cuenta no tiene pase). El panel trae qué decirle. La fecha y el empleado son los
  de la historia.
- **Borrar a un jugador** (admin, ficha → "Borrar sus datos personales", escribiendo su código). Quedan sin
  contenido el nombre, el teléfono, el Instagram, los motivos de anulación y, en sus historias, el @, la
  persona y la estación (puede ser texto libre; esa historia deja de contar para la regla de 4 horas). Para no
  dañar los conteos quedan el código, si era menor y las fechas de registro, tarjetas, sellos, premios e
  historias. Deja de salir en el panel, la consulta y el ranking, y su código no se vuelve a
  usar. Si una historia quedó solo con un @, se borra aparte.
- **Al terminar la temporada** el panel avisa al admin. En Equipo → "Datos de los clientes" se borran los
  datos de todos, escribiendo `BORRAR TODO`. También se borra la IP de los
  ingresos fallidos. **No es automático**: primero se cierran premios y métricas.
- Después de borrar, la base se compacta (`VACUUM`) para que el texto no quede en espacios libres del archivo.
- **Copias.** El bucket guarda las versiones anteriores de la base **30 días**. Lo borrado sigue en esas
  copias hasta que vencen. Si se restaura una copia vieja, hay que repetir los borrados hechos después de ella.
- **Riesgo aceptado.** Al borrar a alguien también se olvida que ya tuvo su historia de la semana. Si se registra
  otra vez, puede cobrar otra hora gratis esa misma semana. Evitarlo exigiría guardar su @ después de
  borrarlo. Como solo borra un admin, se acepta.

### Repetir los borrados tras restaurar una copia

Cada borrado que queda guardado escribe una línea en el registro de la Lambda, sin datos personales (`empleado`
es su id):

```
{"evento":"borrado","tipo":"jugador","codigo":"V-0012","fecha":"…","empleado":1}
{"evento":"borrado","tipo":"historia","id":34,"fecha":"…","empleado":1}
{"evento":"borrado","tipo":"temporada","fecha":"…","empleado":1}
```

1. **Antes de restaurar**, saca la lista. Del registro: CloudWatch → Logs Insights →
   `/aws/lambda/void-arcade-prod-api`, desde la fecha de la copia hasta hoy:

   ```
   fields @timestamp, @message
   | filter @message like /"evento":"borrado"/
   | sort @timestamp asc
   ```

   Y siempre, también de la base que vas a reemplazar (descárgala igual que la copia, sin `--version-id` y
   con otro nombre). Al borrar a un jugador se borran sus historias, pero el registro no las nombra una por una:

   ```sql
   SELECT id FROM stories WHERE station = 'Borrada' AND player_id IS NULL;
   ```

   ¿Ya restauraste? La base que reemplazaste queda como versión anterior otros 30 días.
2. Descarga la copia como dice [`infra/README.md`](../infra/README.md#volver-a-una-copia-anterior-de-la-base) y,
   **antes de subirla**, borra en ella las historias: cambia `34` por los ids de las dos listas, separados por
   comas.

   ```bash
   sqlite3 copia.sqlite "UPDATE stories SET ig = NULL, station = 'Borrada', station_key = NULL
     WHERE id IN (34) AND player_id IS NULL; VACUUM;"
   ```

3. Súbela y repite los demás en el panel: `jugador`, en su ficha, con el código; `temporada`, en Equipo → Datos de
   los clientes. Si un código no aparece, esa persona se registró después de la copia: sus historias sueltas ya
   quedaron borradas en el paso 2.
4. **Hazlo antes de registrar a alguien.** Los códigos posteriores a la copia se vuelven a usar, y después
   podrías borrar a otra persona.

**Copias de 29 días o más:** el registro dura 30 días y las copias también, pero S3 puede tardar un día más en
borrarlas. Para esas, saca también los jugadores de la base que vas a reemplazar:
`SELECT code, deleted_at FROM players WHERE deleted_at IS NOT NULL`.

## API (JSON). Errores: `{ "error": "mensaje en español para mostrar tal cual" }` con 400/401/403/404/409/429.

### Público
- `POST /api/pase/consulta` `{ q }` — `q` = teléfono (cualquier formato; se normaliza), `@instagram`
  o código `V-0001`. 404 si no existe; 429 si la red pasó el límite.
- `GET /api/pase/consulta?q=V-0001` — igual, pero **solo con el código** (lo usan los enlaces de
  "Compartir"). Con teléfono o Instagram responde 400. Respuesta de ambos:
  `{ alias, code, season: { stamps, cardsCompleted, rank }, card: { seq, expiresAt, status,
     stamps: [{ kind }], total, comida, horas, prize3: 'bloqueado'|'disponible'|'canjeado',
     prize5: 'bloqueado'|'disponible'|'canjeado', missing: 'texto de qué le falta' } | null,
     storyThisWeek: { used: bool, rewardPending: bool }, program: { start, end } }`
  `/pase/` trata un 5xx, una falla de red, un 429 o cualquier respuesta que no sea el JSON de esta API como
  "servicio no disponible": avisa y **conserva** el código recordado. Solo el 404 con JSON lo olvida.
- `GET /api/pase/ranking` — `{ updatedAt, top: [{ pos, alias, stamps, cardsCompleted }] }` (máx 10;
  empate: quien llegó primero a ese número de sellos).
- `GET /api/pase/programa` — `{ start, end, today, active }`.

### Staff (cookie de sesión)
- `POST /api/staff/setup` `{ setupKey, name, initials, pin }` — solo si no hay ningún empleado.
- `POST /api/staff/login` `{ initials, pin }` · `POST /api/staff/logout` · `GET /api/staff/me`
- `GET /api/staff/jugadores?q=` — busca por nombre, teléfono, ig o código (máx 20).
- `POST /api/staff/jugadores` `{ name, phone?, ig?, isMinor, consent: true }` — crea jugador +
  tarjeta 1. Sin `consent: true` responde 400.
  Al menos uno de phone/ig salvo menores. 409 si teléfono o ig ya existen (devuelve el id existente).
- `GET /api/staff/jugadores/:id` — detalle: jugador, tarjeta activa, historial de tarjetas, sellos,
  canjes, historias, y `today: { stampsToday, remainingToday, storyToday, redemptionToday }`.
- `PATCH /api/staff/jugadores/:id` `{ name?, phone?, ig?, consent?: true }` — `consent` registra la
  autorización que faltaba.
- `POST /api/staff/sellos` `{ playerId, kind, count }` (count 1|2) — aplica reglas 2, 3, 6, 7.
  Devuelve el detalle actualizado del jugador.
- `POST /api/staff/sellos/:id/anular` `{ reason }`
- `POST /api/staff/canjes` `{ playerId, tier }` — aplica reglas 4, 5, 6 y no-acumulable.
- `POST /api/staff/historias` `{ ig? | playerId?, station, paidHourConfirmed: true, withDrink,
  firstVisit, force?, consent? }` — si `ig` corresponde a un jugador, se vincula; si no, exige
  `consent: true` (400).
- `POST /api/staff/historias/:id/usar`
- `GET /api/staff/historias?desde=&hasta=` — registro.
- `GET /api/staff/metricas?semana=YYYY-MM-DD` (lunes) — `{ historias, clientesNuevos,
  horasGratisEntregadas, horasGratisUsadas, bebidasHistoria, jugadoresConPase, visitasPorJugador,
  sellosHoras, sellosComida, premios3, premios5, tarjetasEntregadas, tarjetasCompletadas,
  tasaCompletadas }` + la misma estructura de la semana anterior para comparar.
  (Ticket promedio y costo sobre ventas viven en el POS: la UI lo dice.)
- `GET /api/staff/ranking` — ranking completo con nombre real.
- Admin: `GET /api/staff/equipo`, `POST /api/staff/equipo` `{ name, initials, role, pin }`,
  `PATCH /api/staff/equipo/:id` `{ active?, pin?, role?, initials? }` (reactivar exige `pin`).
- Admin, datos personales: `POST /api/staff/jugadores/:id/borrar` `{ confirm: 'V-0012' }`,
  `POST /api/staff/historias/:id/borrar-cuenta` (historia de alguien sin pase: quita el @ y la estación),
  `GET /api/staff/datos` (cuántos hay y si ya se pueden borrar) y
  `POST /api/staff/datos/borrar` `{ confirm: 'BORRAR TODO' }` (409 antes de terminar la temporada).

## Páginas

- `web/pages/pase/index.astro` — pública. Explica las dos dinámicas con las reglas en lenguaje
  de cliente, buscador (teléfono / @instagram / código), tarjeta virtual de 5 sellos con los 2
  premios, ranking Top 10 y vencimiento. Mismo sistema visual de la landing.
- `web/pages/staff/index.astro` — panel del equipo, pensado para el **celular o tablet de caja**:
  login con iniciales (las recuerda el aparato) y PIN (teclado numérico grande), buscar/crear jugador, poner sellos (botones grandes
  "2 horas pagadas" y "Comida ≥ $20.000"), canjear premios con confirmación, registrar historia,
  marcar hora gratis usada, anular sello, métricas de la semana, equipo y borrado de datos (admin).
  Muestra los errores del servidor tal cual.
