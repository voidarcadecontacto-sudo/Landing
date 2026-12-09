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
  `Response`: `worker.js` (rutas), `reglas.js` (reglas puras), `db.js` (datos), `mesa.js` (la tabla y los
  reintentos), `auth.js` (PIN, sesiones y límites), `http.js` (errores y JSON).
- **Dónde corre:** CloudFront → API Gateway → una Lambda (`infra/lambda.mjs`).
- **Base:** una tabla de DynamoDB por entorno, `void-arcade-<entorno>-pase` (`infra/datos.yaml`,
  `infra/dynamo.mjs`), con pago por uso y PITR de 35 días. Cada escritura es todo o nada y lleva
  condiciones ([concurrencia](#concurrencia)). La base anterior (SQLite en S3) ya no se usa.
- **Local:** `npm run preview` (`infra/local.mjs`) sirve `dist/` y la API con varias "Lambdas" simuladas
  sobre una tabla en memoria con las mismas reglas de escritura (`MesaMemoria`, en `api/mesa.js`).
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
7. Nada (sellos, canjes, historias) se registra fuera de la temporada, y después de `PROGRAM_END`
   tampoco se registran jugadores nuevos (409, mismo mensaje que los sellos). Por eso, después de
   `PROGRAM_END` toda tarjeta no completada se muestra **vencida** (aunque su `expires_at` sea
   posterior), sus premios como `bloqueado` y `missing` explica que la temporada terminó: la
   consulta nunca promete un premio que la caja no puede canjear. Si el dueño decide dar días de
   gracia para canjear, se cambia aquí primero (hoy no hay gracia).
8. Solo el staff pone sellos. Cada sello guarda fecha, hora e iniciales del empleado.
9. Anular un sello: admin; cajero solo los suyos del mismo día. Requiere motivo. No se
   borra nada: se marca `voided_at`. Nadie puede anular un sello si la tarjeta quedaría con menos
   sellos válidos que un premio ya canjeado (p. ej. el de 5 entregado: no baja de 5).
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

## Modelo de datos (DynamoDB)

Una sola tabla con dos claves de texto: `pk` (partición) y `sk` (orden dentro de la partición). La API
la usa por la interfaz de `api/mesa.js`: en AWS es `infra/dynamo.mjs`; en local y en las pruebas,
`MesaMemoria`. Las claves salen de `K`, al principio de `api/db.js`. No hay migraciones: si se agrega un
campo, el código debe aceptar los elementos que no lo tienen (como `sec ?? 0`).

| `pk` | `sk` | Qué guarda |
|---|---|---|
| `STAFF` | `000001` (id) | Empleado: `name`, `initials`, `role` (`admin`/`cajero`), `pin_hash`, `pin_salt`, `active` (1/0), `created_at`, `ver` |
| `JUGADORES` | `00000012` (id) | Jugador: `code` (`V-0012`), `name`, `phone` (`57` + 10 dígitos), `ig` (minúsculas, sin @; `null` si es menor), `is_minor`, `created_at/by`, `consent_at/by`, `deleted_at/by`. Además `ver`, `sec` (último consecutivo de sellos y canjes), `visitas` y `tarjetas_completas` |
| `J#12` | `T#0001` | Tarjeta n.º 1 del jugador 12: `issued_at`, `expires_at`, `completed_at`, `issued_by`. Id = jugador × 10.000 + n.º |
| `J#12` | `S#000001` | Sello: `card_id`, `kind` (`horas`/`comida`), `visit_date`, `staff_id`, `created_at`, `voided_at`, `void_reason`, `voided_by`. Id = jugador × 1.000.000 + `sec` |
| `J#12` | `C#000002` | Canje: `card_id`, `tier` (3 o 5), `visit_date`, `staff_id`, `created_at`. Mismo consecutivo que los sellos |
| `HISTORIAS` | `00000003` (id) | Historia: `player_id`, `ig`, `week_start`, `visit_date`, `station`, `station_key`, `with_drink`, `first_visit`, `expires_on`, `used_at/by`, `staff_id`, `created_at`, `ver` |
| `ESTACION` | `PS51` (`station_key`) | `ultimo`: hora del último premio de historia en esa estación, y `ver` |
| `UNICO` | `tel#…`, `ig#…` | Guarda: ese teléfono o ese @ ya es del jugador `id` |
| `UNICO` | `semana#<lunes>#ig#…`, `semana#<lunes>#p#<id>` | Guarda: esa cuenta o ese jugador ya tuvo historia esa semana (`id` de la historia) |
| `CONTADOR` | `staff`, `jugador`, `historia`, `intentos` | Último consecutivo `n` y `ver`. `V-0012` sale de `jugador`. `staff` también ordena los cambios del equipo; `intentos` solo ordena las reservas de ingreso |
| `SESION` | SHA-256 del token | `staff_id`, `expires_at`, `ttl` (12 horas) |
| `APARATO` | `<SHA-256 de void_equipo>#<empleado>` | `token_hash`, `staff_id`, `last_at`, `ttl` (180 días) |
| `INTENTO` | `<fecha>#<azar>` | Intento de ingreso: `kind` (`propio`/`equipo`/`nuevo`), `ip`, `device`, `account` (iniciales), `at`, `ttl` (1 día) |

- `visitas` es el resumen para el ranking: `{ 'YYYY-MM-DD': [sellos vigentes, hora del último] }`. Así el
  ranking lee solo `JUGADORES` y sigue filtrando por las fechas de la temporada.
- Sesiones, aparatos e intentos se borran solos al vencer (`ttl`). DynamoDB puede tardar en borrarlos:
  por eso la API igual compara las fechas.
- Estado de tarjeta derivado: `completada` si `completed_at`, `vencida` si hoy > `expires_at`, si no `activa`.
- El límite de consultas públicas no va en la tabla: vive en la memoria de cada Lambda.

### Concurrencia
Dos cajas pueden registrar al mismo jugador a la vez (o un reintento de red repite la
petición). Por eso las reglas no solo se validan en JavaScript: **la escritura misma las exige**.
Cada cambio lee lo último guardado (lecturas consistentes), valida la regla y escribe todo junto en una
transacción, todo o nada, con condiciones:

- **`ver`.** El jugador tiene un número `ver` que sube con cada cambio suyo: sellos, anulaciones, canjes,
  tarjetas e historias (también marcar usada su hora gratis). La escritura exige que `ver` siga igual al
  que se leyó. El jugador se lee primero y su partición después: si alguien escribe entre las dos lecturas, el `ver` ya es viejo y la
  escritura falla. Las historias, las estaciones y los contadores también llevan `ver`. Todo cambio del
  equipo sube el de `CONTADOR/staff` y toda reserva de ingreso, el de `CONTADOR/intentos`.
- **Guardas en `UNICO`.** Lo que no se puede repetir tiene su propio elemento, que solo se crea si no
  existe: teléfono, Instagram e historia de la semana (por cuenta y por jugador).

Si falla una condición de `ver`, `conReintentos` (`api/mesa.js`) repite todo con los datos nuevos, hasta
10 veces con una pausa al azar; si sigue fallando, responde 503. Si falla una guarda, no se repite: el dato
ya existe y responde 409 con el motivo.
- Sellos: tarjeta activa, `sellos de hoy + count <= 2`, `total + count <= 5`, `horas + count <= 3`.
- Tarjeta nueva: solo si el jugador no tiene una activa.
- Canjes: tarjeta activa, premio no canjeado, ≥3/≥5 sellos (≥2 de comida para el de 5) y sin
  historia ese día. El cierre de la tarjeta y la tarjeta nueva van en la misma escritura que el canje.
- Historias: sin historia de la cuenta esa semana (guarda), sin canje del jugador ese día (su `ver`) y,
  salvo `force`, sin premio en esa `station_key` en las últimas 4 horas (el `ver` de la estación).

Para probarlo con varias Lambdas a la vez, en dos terminales (`INSTANCIAS=1` es lo de `npm run test:api`):

```bash
INSTANCIAS=6 PORT=8790 DEV_NOW=2026-12-01 SETUP_KEY=clave-smoke node infra/local.mjs
LIMITE_POR_INSTANCIA=1 node test/smoke.mjs http://127.0.0.1:8790
```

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
  intento se **reserva antes** de calcular el PBKDF2 con una escritura condicionada (atómica). Un ingreso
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
- **Iniciales únicas** entre el equipo activo. No tienen guarda en `UNICO`: se revisan sobre la lista del
  equipo, con el `ver` de `CONTADOR/staff`. Si una base vieja trae dos
  personas con las mismas, cada una sigue entrando con su PIN, el panel avisa "Iniciales repetidas" y hay
  que corregirlas antes de cambiarles el PIN.
- **Reactivar** a alguien exige un PIN nuevo, distinto del que tenía. Los demás cambios de PIN no se comparan.
- API Gateway limita cada parte por separado: la tabla está en [`infra/README.md`](../infra/README.md#costo-estimado),
  "Límites de la API".
- Sesión: token aleatorio de 32 bytes en cookie `void_staff` `HttpOnly; Secure; SameSite=Strict;
  Path=/`, 12 horas. En BD solo se guarda su SHA-256.
- Toda escritura del staff exige sesión válida y cabecera `Content-Type: application/json`
  (bloquea formularios cruzados). Rutas de admin exigen `role='admin'`.
- Sin SQL. Los valores van siempre aparte de las expresiones de DynamoDB (`Key`, `Item`,
  `ExpressionAttributeValues`), nunca dentro del texto.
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
3. **Si no puedes esperar u olvidaste el PIN**, el dueño lo arregla en la tabla, desde este repo (con
   `npm ci` hecho), con permisos de AWS y sin nadie usando el panel. La `SETUP_KEY` no sirve: solo crea
   el primer empleado.

El comando de abajo quita los frenos de ingreso (borra los intentos guardados) y, si le das un PIN, se lo
pone a tu cuenta. Solo si olvidaste el PIN: pega esta línea sola, escribe el PIN nuevo (no se ve) y Enter.

```bash
read -rs PIN
```

Cambia `AB` por tus iniciales. Si diste PIN, debe decir `PIN cambiado: AB`; si sale un error, no sigas. Si
dice `Conflicto al escribir`, alguien usó el panel mientras tanto: repítelo.

```bash
export PIN TABLA=void-arcade-prod-pase INICIALES=AB
node --input-type=module -e "
  import { crearMesaDynamo } from './infra/dynamo.mjs';
  import { escribirEnTandas } from './api/mesa.js';
  import { hashPin } from './api/auth.js';
  import { claveIniciales, pinNuevoValido } from './api/reglas.js';
  const { TABLA, PIN, INICIALES } = process.env;
  const mesa = crearMesaDynamo(TABLA);
  if (PIN) {
    if (pinNuevoValido(PIN) === false) throw new Error('PIN: 6 a 8 dígitos, sin fechas ni secuencias');
    // Como api/db.js: el contador del equipo primero, y los dos suben su ver.
    const cont = await mesa.leer('CONTADOR', 'staff');
    const [s, ...otros] = (await mesa.consultar('STAFF'))
      .filter((x) => x.active && x.role === 'admin' && claveIniciales(x.initials) === claveIniciales(INICIALES));
    if (s === undefined || otros.length > 0) throw new Error('Debe haber 1 admin activo con esas iniciales');
    const { hash, salt } = await hashPin(PIN);
    await mesa.escribir([
      { poner: { ...cont, ver: cont.ver + 1 }, si: { ver: cont.ver } },
      { poner: { ...s, pin_hash: hash, pin_salt: salt, ver: s.ver + 1 }, si: { ver: s.ver } },
    ]);
    console.log('PIN cambiado:', s.initials);
  }
  const intentos = await mesa.consultar('INTENTO');
  await escribirEnTandas(mesa, intentos.map((x) => ({ borrar: { pk: x.pk, sk: x.sk } })));
  console.log('Intentos borrados:', intentos.length);"
unset PIN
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
- Al borrar también se quitan las guardas de `UNICO` que llevan el teléfono o el @ en su clave.
- **Copias.** Con PITR la tabla guarda cómo estaba en cada momento de los últimos **35 días**. Lo borrado
  sigue en esa ventana hasta que pasan 35 días. Si se restaura una copia, hay que repetir los borrados hechos
  después de ella.
- **Base anterior.** El bucket `void-arcade-<entorno>-base-<cuenta>` guarda `pase.sqlite` como quedó antes de
  pasar a DynamoDB, con los datos de ese momento. Los borrados del panel no lo tocan: se borra a mano después
  de la primera publicación con DynamoDB (ver "Publicar" en [`infra/README.md`](../infra/README.md)).
- **Historias sin dueño.** Si se borra el @ de una historia, o los datos de su jugador, la historia queda
  `borrada`: sale de "Horas gratis pendientes" y su hora ya no se puede marcar usada. Sigue en las métricas.
- **Riesgo aceptado.** Al borrar a alguien también se olvida que ya tuvo su historia de la semana. Si se registra
  otra vez, puede cobrar otra hora gratis esa misma semana. Evitarlo exigiría guardar su @ después de
  borrarlo. Como solo borra un admin, se acepta.

### Repetir los borrados tras restaurar una copia

Cada borrado que queda guardado escribe una línea en el registro de la Lambda (`infra/lambda.mjs`), sin
datos personales (`empleado` es su id):

```
{"evento":"borrado","tipo":"jugador","codigo":"V-0012","fecha":"…","empleado":1}
{"evento":"borrado","tipo":"historia","id":34,"fecha":"…","empleado":1}
{"evento":"borrado","tipo":"temporada","fecha":"…","empleado":1}
```

1. **Antes de copiar**, saca la lista. Del registro: CloudWatch → Logs Insights →
   `/aws/lambda/void-arcade-prod-api`, desde la fecha de la copia hasta hoy:

   ```
   fields @timestamp, @message
   | filter @message like /"evento":"borrado"/
   | sort @timestamp asc
   ```

   Y siempre, también de la tabla que vas a reemplazar. Al borrar a un jugador se borran sus historias, pero
   el registro no las nombra una por una:

   ```bash
   aws dynamodb query --table-name void-arcade-prod-pase --key-condition-expression 'pk = :p' \
     --filter-expression '#e = :b' --expression-attribute-names '{"#e":"station"}' \
     --expression-attribute-values '{":p":{"S":"HISTORIAS"},":b":{"S":"Borrada"}}' \
     --query 'Items[].id.N' --output text
   ```

   ¿Ya copiaste? El PITR de la tabla guarda cómo estaba antes: restáurala en otra tabla a un momento justo
   antes de copiar y saca la lista de ahí. Bórrala después.
2. Crea la copia como dice [`infra/README.md`](../infra/README.md#volver-a-una-copia-anterior-de-la-base)
   (pasos 1 a 3) y, **antes de copiarla a la tabla del Pase**, borra en ella las historias: cambia `34,35`
   por los ids de las dos listas, separados por comas. Solo cambia las que no tienen jugador en la copia,
   igual que el botón del panel; las de los jugadores se borran en el paso 3.

   ```bash
   export COPIA=void-arcade-prod-pase-restaurada IDS=34,35
   node --input-type=module -e "
     import { crearMesaDynamo } from './infra/dynamo.mjs';
     import { borrarCuentaHistoria } from './api/db.js';
     const db = { mesa: crearMesaDynamo(process.env.COPIA) };
     for (const id of process.env.IDS.split(',')) await borrarCuentaHistoria(db, Number(id));
     console.log('Historias revisadas:', process.env.IDS);"
   ```

3. Cópiala (paso 4 de `infra/README.md`) y repite los demás en el panel: `jugador`, en su ficha, con el código;
   `temporada`, en Equipo → Datos de los clientes. Si un código no aparece, esa persona se registró después de
   la copia: sus historias sueltas ya quedaron borradas en el paso 2.
4. **Hazlo antes de registrar a alguien.** Los códigos posteriores a la copia se vuelven a usar, y después
   podrías borrar a otra persona.

**Copias de 29 días o más:** PITR llega a 35 días, pero el registro solo dura 30. Para esas el registro ya no
tiene todos los borrados: saca también los jugadores borrados de la tabla que vas a reemplazar.

```bash
aws dynamodb query --table-name void-arcade-prod-pase --key-condition-expression 'pk = :p' \
  --filter-expression 'attribute_type(deleted_at, :s)' \
  --expression-attribute-values '{":p":{"S":"JUGADORES"},":s":{"S":"S"}}' \
  --query 'Items[].[code.S, deleted_at.S]' --output text
```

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
