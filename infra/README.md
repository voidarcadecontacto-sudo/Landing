# Infraestructura en AWS

```
visitante → CloudFront ─┬─ página   → S3 (sitio)
                        └─ /api/*   → API Gateway → 1 Lambda → DynamoDB (tabla del Pase)
```

- **La base es una tabla de DynamoDB**, `void-arcade-<entorno>-pase`, con pago por uso. Cada
  escritura lleva condiciones y es todo o nada. Si dos cajas escriben a la vez, la segunda repite su
  petición con los datos nuevos y las reglas se validan otra vez
  ([detalle](../docs/pase-void.md#concurrencia)). No hay servidores que administrar.
- **La API** es el código de `api/`; la Lambda solo traduce (`lambda.mjs`) y guarda (`dynamo.mjs`).
  Recibe el nombre de la tabla en `DB_TABLA` y solo tiene permiso sobre esa tabla.
- **Dos stacks por entorno** en `us-east-1`: uno con los datos, que no se borra, y otro con la página
  y la API, que se puede borrar y volver a crear. Entornos: `prod` y `prueba`.
- **La temporada** del Pase sale de `config/temporada.json`. Cámbiala ahí y publica.

| Archivo | Qué es |
|---|---|
| `datos.yaml` / `web.yaml` | Plantillas de CloudFormation |
| `publicar.sh` / `borrar.sh` / `comun.sh` | Publicar, borrar la página y API, partes comunes |
| `revisar.mjs` | Revisa etiquetas, nombres, redirecciones, cabeceras y límites sin tocar AWS |
| `lambda.mjs`, `dynamo.mjs` | Entrada de la Lambda y la tabla de DynamoDB (con la interfaz de `api/mesa.js`) |
| `evento.mjs` | Cuenta clics sin abrir la base ([cómo verlos](../README.md#cuántos-clics)) |
| `local.mjs`, `cloudfront.mjs` | Servidor local con las redirecciones y CSP de `web.yaml`, y la tabla en memoria |

## Probar en local

```bash
npm run preview      # construye y abre http://localhost:8788
```

Para probar fuera de temporada usa `PROGRAM_START` / `PROGRAM_END`. Prueba de integración, en dos
terminales:

```bash
INSTANCIAS=1 PORT=8790 DEV_NOW=2026-12-01 SETUP_KEY=clave-smoke node infra/local.mjs
node test/smoke.mjs http://127.0.0.1:8790
```

Con `INSTANCIAS=6` (varias Lambdas a la vez) corre la prueba con `LIMITE_POR_INSTANCIA=1`.

En local la tabla vive en memoria y se guarda en `.wrangler/aws-local.json` (con `DEV_NOW`, solo en
memoria). Para probar contra la tabla real de `prueba`, con tus permisos de AWS y después de
`npm run build`:

```bash
DB_TABLA=void-arcade-prueba-pase node infra/local.mjs
```

Ojo: así lee y escribe de verdad en esa tabla. No lo hagas con la de `prod`.

## Qué se crea

La cuenta de AWS tiene otros proyectos. Todo lo de Void Arcade empieza por
`void-arcade-<entorno>-` y lleva estas etiquetas:

| Etiqueta | Valor |
|---|---|
| `Project` | `void-arcade` |
| `Environment` | `prod` o `prueba` |
| `Component` | `datos`, `control`, `sitio`, `api`, `cdn` (en los stacks: `datos` o `web`) |
| `ManagedBy` | `cloudformation` |

**Stack `void-arcade-<entorno>-datos`** (protegido contra borrado)

| Recurso | Nombre | Component |
|---|---|---|
| Tabla DynamoDB del Pase: pago por uso, PITR de 35 días, protegida contra borrado, `ttl` | `void-arcade-<entorno>-pase` | `datos` |
| Bucket S3 de la base anterior (SQLite). Ya no se usa: queda solo como copia | `void-arcade-<entorno>-base-<cuenta>` | `datos` |
| Grupo de recursos: la lista de todo lo de Void Arcade | `void-arcade-<entorno>-recursos` | `control` |
| Presupuesto de USD 5 al mes (opcional) | `void-arcade-<entorno>-presupuesto` | `control` |

**Stack `void-arcade-<entorno>-web`**

| Recurso | Nombre | Component |
|---|---|---|
| Bucket S3 de la página: privado, cifrado, solo HTTPS | `void-arcade-<entorno>-sitio-<cuenta>` | `sitio` |
| Lambda y su rol de IAM | `void-arcade-<entorno>-api` | `api` |
| Registros de la Lambda: errores, clics y borrados (30 días) | `/aws/lambda/void-arcade-<entorno>-api` | `api` |
| Registros de acceso de la API (30 días) | `/aws/vendedlogs/void-arcade-<entorno>-acceso` | `api` |
| API Gateway (HTTP API) | `void-arcade-<entorno>-api` | `api` |
| Distribución de CloudFront | comentario `void-arcade-<entorno>-cdn` | `cdn` |
| Funciones de CloudFront | `void-arcade-<entorno>-rutas` y `-ip` | `cdn` |
| Políticas de cabeceras (seguridad y CSP) | `void-arcade-<entorno>-sitio`, `-staff`, `-api` | no admiten |
| Acceso de CloudFront al bucket | `void-arcade-<entorno>-sitio` | no admite |

La etapa `$default` de la API no admite otro nombre y recibe las etiquetas del stack
(`Component=web`). Las rutas, la integración, los permisos y las políticas de los buckets no tienen
nombre propio ni etiquetas; se ven dentro de su stack.

Para ver todo junto: consola de AWS → **Resource Groups** → `void-arcade-prod-recursos`. El rol de
IAM puede no salir en esa lista; se ve en el stack.

## Costo estimado

No hay cuota fija: solo se paga lo que se usa. Cálculo de ejemplo en `us-east-1` para un mes con unas
10.000 visitas, 50.000 llamadas a la API y 5.000 escrituras (son supuestos, no mediciones):

| Servicio | Al mes |
|---|---|
| CloudFront (gratis 1 TB, 10 millones de peticiones y 2 millones de funciones) | USD 0 |
| Lambda (gratis 1 millón de llamadas y 400.000 GB-s) | USD 0 |
| API Gateway (USD 1 por millón) | USD 0,05 |
| DynamoDB por uso (USD 0,125 por millón de lecturas y 0,625 por millón de escrituras), unos MB guardados y PITR (USD 0,20 por GB) | USD 0,05 a 0,30 |
| S3: la página y la copia de la base anterior | USD 0,05 |
| Registros de CloudWatch | USD 0 a 0,05 |
| **Total** | **menos de USD 1** |

Las capas gratis son de toda la cuenta: si los otros proyectos ya las gastan, el valor sube un poco.

**Límites de la API.** Cada parte tiene su tope en API Gateway, así un abuso en las consultas o los
clics no gasta el cupo del panel. No cuestan nada y al pasarse responden 429:

| Ruta | Por segundo | Pico |
|---|---|---|
| `/api/staff/*` (panel) | 15 | 30 |
| `/api/pase/*` (consultas públicas) | 10 | 20 |
| `POST /api/evento` (clics) | 5 | 10 |
| Lo demás | 2 | 5 |

Son de toda la API, no por persona: alguien que ataque directo `/api/staff/*` sí puede frenar el panel
mientras dure. Cortar por persona exige WAF, que tiene cuota fija.

**Alerta de gasto.** Publica una vez con `CORREO_PRESUPUESTO=tu@correo ./infra/publicar.sh prod`.
Avisa al pasar de USD 2,50 o si se proyecta pasar de USD 5. Cuenta todo lo que tenga
`Project=void-arcade`, así que basta ponerla en `prod`.

Para que funcione hay que **activar la etiqueta a mano**: Billing and Cost Management → Cost
allocation tags → `Project` → Activate. La etiqueta aparece hasta 24 horas después de crear los
recursos y tarda otras 24 en activarse. Sin ese paso el presupuesto marca siempre cero. Para cambiar
el correo, publica con `CORREO_PRESUPUESTO=` (vacío) y luego con el nuevo.

## Revisar sin crear nada

```bash
./infra/publicar.sh --revisar prod
```

Construye la página, corre las pruebas, valida las plantillas y muestra cada recurso que se crearía.

## Publicar

```bash
./infra/publicar.sh prueba
./infra/publicar.sh prod
```

Muestra la cuenta, la región y los stacks, y pide escribir el nombre del entorno antes de tocar AWS
(o `CONFIRMAR=prod`). Para usar otro perfil: `AWS_PROFILE=...`. La primera vez crea todo; después,
el mismo comando actualiza página y API. Si ya existe un stack con ese nombre pero sin
las etiquetas de Void Arcade, se detiene.

La clave para crear el primer admin queda en `infra/.secretos-<entorno>` (`SETUP_KEY`). **Guarda una
copia de ese archivo**: no se sube a Git y sin él no se puede volver a publicar.

Si falla la **primera** creación de un stack, queda en `ROLLBACK_COMPLETE` y hay que borrar ese stack
para volver a publicar. Mira la causa en CloudFormation → Events. El de `-datos` solo se
borra en ese estado, cuando todavía no tiene nada.

Mientras no haya dominio, CloudFront manda `X-Robots-Tag: noindex`: Google no muestra esa URL.

**Publica fuera del horario del local**, sobre todo la primera vez con DynamoDB. `publicar.sh`
actualiza primero la plantilla de la API (paso 4: cambia la variable `DB_BUCKET` por `DB_TABLA` y quita
el permiso sobre el bucket de la base anterior) y solo después sube el código nuevo de la Lambda. Entre
los dos pasos la API responde con error: el código viejo ya no encuentra su base. Pueden ser unos
minutos: el intervalo dura hasta que termina de actualizarse la plantilla y se sube el código.
**Si el script se corta en ese intervalo, la API queda caída: vuelve a correr el mismo comando**
hasta que termine. No se puede subir el código antes: el código nuevo necesita la variable
`DB_TABLA` y el permiso sobre la tabla que pone la plantilla.

**Después de la primera publicación con DynamoDB, borra la base anterior.** El bucket de datos guarda
`pase.sqlite` (la base de antes, en SQLite) sin fecha de caducidad, y los borrados del panel no la tocan.
La página de privacidad promete que las copias duran 35 días. Cuando el panel ya funcione con DynamoDB
en ese entorno:

```bash
BUCKET=void-arcade-prod-base-$(aws sts get-caller-identity --query Account --output text)
aws s3 rm "s3://$BUCKET/pase.sqlite"
# Comprobar: ya no hay versión actual, solo la marca de borrado y las versiones viejas.
aws s3api list-object-versions --bucket "$BUCKET" --prefix pase.sqlite \
  --query '{versiones: Versions[].[VersionId, IsLatest, LastModified], marcas: DeleteMarkers[].[VersionId, IsLatest]}'
```

Es el nombre que pone `datos.yaml` (`void-arcade-<entorno>-base-<cuenta>`, salida `BaseBucket` del stack
`-datos`); para `prueba`, cambia `prod` por `prueba`. El bucket guarda versiones: `rm` deja una marca de
borrado y la versión anterior se borra sola a los 30 días (regla `historial`), dentro de los 35 que
promete la política. El bucket vacío se queda: es parte del stack `-datos`.

## Registros de acceso

Una línea por petición a la API: hora, método, ruta (`ANY /api/staff/{proxy+}`, sin la dirección
completa), resultado y demora. Sin IP ni datos de clientes. Para ver si alguien está abusando:
CloudWatch → Logs Insights → `/aws/vendedlogs/void-arcade-prod-acceso`:

```
stats count(*) as total by ruta, estado
| sort total desc
```

Muchos `401` en `/api/staff` son PIN o sesiones rechazados; los `429`, peticiones frenadas.

Quien publica necesita permiso para activar registros (un administrador ya lo tiene):
`logs:CreateLogDelivery`, `GetLogDelivery`, `UpdateLogDelivery`, `DeleteLogDelivery`,
`ListLogDeliveries`, `PutResourcePolicy`, `DescribeResourcePolicies` y `DescribeLogGroups`. AWS agrega
sola la política que deja escribir a `delivery.logs.amazonaws.com`; no es de Void Arcade ni lleva
etiquetas.

## Borrar

```bash
./infra/borrar.sh prueba
```

Borra solo el stack `-web` del entorno (página, API, CloudFront), con la misma confirmación. Nunca
toca la base. Para volver a crearlo, publica otra vez: cambia la URL de CloudFront, no los datos.

El stack `-datos` está protegido, y la tabla y el bucket se conservan aunque borres el stack. La tabla
además tiene protección contra borrado. No lo borres: si lo haces, la próxima publicación falla porque
la tabla y el bucket ya existen y toca importarlos a mano en CloudFormation (Create stack → With
existing resources).

## Volver a una copia anterior de la base

La tabla tiene PITR: se puede volver a cualquier segundo de los últimos **35 días**. AWS no restaura
encima de la tabla: crea **otra tabla** con los datos de ese momento. Después se copian a la tabla del
Pase. Hazlo sin nadie usando el panel, desde este repo (con `npm ci` hecho).

**Restaurar deshace los borrados de datos personales.** Lee esto **antes de copiar**:
[`docs/pase-void.md`](../docs/pase-void.md#repetir-los-borrados-tras-restaurar-una-copia).

1. **Crea la copia.** La hora va con zona (`-05:00` es Bogotá). Puede tardar varios minutos; si
   `wait` se rinde, repítelo.

   ```bash
   export TABLA=void-arcade-prod-pase COPIA=void-arcade-prod-pase-restaurada
   # Desde cuándo y hasta cuándo se puede volver
   aws dynamodb describe-continuous-backups --table-name $TABLA \
     --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.[EarliestRestorableDateTime,LatestRestorableDateTime]'
   aws dynamodb restore-table-to-point-in-time --source-table-name $TABLA --target-table-name $COPIA \
     --restore-date-time 2026-12-05T18:00:00-05:00 --query TableDescription.TableStatus
   aws dynamodb wait table-exists --table-name $COPIA
   ```

2. **Ponle las etiquetas.** AWS no las copia:

   ```bash
   ARN=$(aws dynamodb describe-table --table-name $COPIA --query Table.TableArn --output text)
   aws dynamodb tag-resource --resource-arn $ARN --tags Key=Project,Value=void-arcade \
     Key=Environment,Value=prod Key=Component,Value=datos Key=ManagedBy,Value=manual
   ```

3. **Mírala.** Cuántos jugadores tiene y el último código (`V-00NN`) que entregó:

   ```bash
   aws dynamodb query --table-name $COPIA --key-condition-expression 'pk = :p' \
     --expression-attribute-values '{":p":{"S":"JUGADORES"}}' --select COUNT --query Count
   aws dynamodb get-item --table-name $COPIA \
     --key '{"pk":{"S":"CONTADOR"},"sk":{"S":"jugador"}}' --query Item.n.N
   ```

4. **Cópiala a la tabla del Pase.** Deja `$TABLA` igual a la copia: borra lo que la copia no tiene y
   escribe lo demás.

   ```bash
   node --input-type=module -e "
     import { crearMesaDynamo } from './infra/dynamo.mjs';
     import { escribirEnTandas } from './api/mesa.js';
     const copia = await crearMesaDynamo(process.env.COPIA).recorrer();
     const destino = crearMesaDynamo(process.env.TABLA);
     const quedan = new Set(copia.map((x) => JSON.stringify([x.pk, x.sk])));
     const sobran = (await destino.recorrer()).filter((x) => quedan.has(JSON.stringify([x.pk, x.sk])) === false);
     await escribirEnTandas(destino, sobran.map((x) => ({ borrar: { pk: x.pk, sk: x.sk } })));
     await escribirEnTandas(destino, copia.map((x) => ({ poner: x })));
     console.log('Copiados:', copia.length, 'Borrados:', sobran.length);"
   ```

5. **Borra la copia** cuando termines: tiene datos de clientes.

   ```bash
   aws dynamodb delete-table --table-name $COPIA
   ```

Copiar también se puede deshacer: el PITR de `$TABLA` guarda cómo estaba. Si sale mal, repite todo
con un momento justo antes de copiar. No apuntes la Lambda a la copia: `publicar.sh` siempre usa `void-arcade-<entorno>-pase` y el
permiso de la Lambda es solo para esa tabla.

## Dominio

`voidarcadecy.com` y `www` apuntan a `d2r7aivqe8lpnx.cloudfront.net` (`prod`). El DNS está en Cloudflare:

| Registro | Destino | Modo |
|---|---|---|
| CNAME `voidarcadecy.com` y CNAME `www` | `d2r7aivqe8lpnx.cloudfront.net` | solo DNS (nube gris) |
| Dos CNAME `_…` | `….acm-validations.aws` | solo DNS. **No los borres**: renuevan el certificado |

Certificado de ACM (us-east-1), creado a mano con las etiquetas de arriba y `ManagedBy=manual`:
`arn:aws:acm:us-east-1:759348162989:certificate/26d6731c-1f0d-4820-a8c0-560a5324131a`.

El stack recuerda el dominio y el certificado: `./infra/publicar.sh prod` los conserva. Si tienes que
ponerlos otra vez: `DOMINIO=voidarcadecy.com CERTIFICADO_ARN=arn:... ./infra/publicar.sh prod`. Con
dominio se quita el `noindex`, y `www` y la URL de CloudFront redirigen a `voidarcadecy.com`.

**Comprobar sin pasar por el DNS:**
`curl -I --connect-to voidarcadecy.com:443:d2r7aivqe8lpnx.cloudfront.net:443 https://voidarcadecy.com/`

**Volver a Cloudflare:** borra los dos CNAME del dominio, agrega `voidarcadecy.com` y `www` como
dominios del Worker `landing` y corre `DOMINIO= ./infra/publicar.sh prod`. El Worker no tiene la API:
`/pase` y `/staff` dejan de servir en el dominio. No borres `prod`: ahí está la base.

## Límites

- Está pensado para un local y unos cientos de jugadores. El ranking, la búsqueda y las historias leen
  su partición completa, y las métricas recorren toda la tabla. Con muchos miles de jugadores toca
  cambiar eso.
- El límite de 30 consultas públicas por minuto por red es por instancia de Lambda.
- Los errores 403 de la API llegan como 422 (CloudFront usa el 403 para la página 404).
- Una ruta nueva en `RouteSettings` de `web.yaml` va también en `DependsOn` de la etapa. Si no, falla
  la publicación y su reversa.
- Si cambias una redirección, una CSP o HSTS, cámbiala en `web.yaml` y en `public/` (`_redirects`,
  `_headers`). Una página nueva va en `CARPETAS` de `web.yaml`. `--revisar` avisa si falta algo.
