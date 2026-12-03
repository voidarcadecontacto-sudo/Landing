# Infraestructura en AWS

```
visitante → CloudFront ─┬─ página   → S3 (sitio)
                        └─ /api/*   → API Gateway → 1 Lambda → pase.sqlite en S3 (base)
```

- **La base es un archivo SQLite en S3.** Cada escritura sube el archivo solo si nadie lo cambió
  antes (`If-Match`). Si dos cajas escriben a la vez, la segunda repite su petición con los datos
  nuevos y las reglas se validan otra vez. No hay servidores que administrar.
- **La API** es el código de `api/`; la Lambda solo traduce (`lambda.mjs`) y guarda (`base.mjs`).
- **Dos stacks por entorno** en `us-east-1`: uno con los datos, que no se borra, y otro con la página
  y la API, que se puede borrar y volver a crear. Entornos: `prod` y `prueba`.
- **La temporada** del Pase sale de `config/temporada.json`. Cámbiala ahí y publica.

| Archivo | Qué es |
|---|---|
| `datos.yaml` / `web.yaml` | Plantillas de CloudFormation |
| `publicar.sh` / `borrar.sh` / `comun.sh` | Publicar, borrar la página y API, partes comunes |
| `revisar.mjs` | Revisa etiquetas, nombres, redirecciones, cabeceras y límites sin tocar AWS |
| `lambda.mjs`, `base.mjs` | Entrada de la Lambda y base SQLite sobre S3 |
| `evento.mjs` | Cuenta clics sin abrir la base ([cómo verlos](../README.md#cuántos-clics)) |
| `local.mjs`, `cloudfront.mjs` | Servidor local con las redirecciones y CSP de `web.yaml` |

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
| Bucket S3 de la base: privado, cifrado, con versiones de 30 días, solo HTTPS | `void-arcade-<entorno>-base-<cuenta>` | `datos` |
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
| S3: lecturas, escrituras y unos GB de versiones | USD 0,10 |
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
el mismo comando actualiza página, API y migraciones. Si ya existe un stack con ese nombre pero sin
las etiquetas de Void Arcade, se detiene.

La clave para crear el primer admin queda en `infra/.secretos-<entorno>` (`SETUP_KEY`). **Guarda una
copia de ese archivo**: no se sube a Git y sin él no se puede volver a publicar.

Si falla la **primera** creación de un stack, queda en `ROLLBACK_COMPLETE` y hay que borrar ese stack
para volver a publicar. Mira la causa en CloudFormation → Events. El de `-datos` solo se
borra en ese estado, cuando todavía no tiene nada.

Mientras no haya dominio, CloudFront manda `X-Robots-Tag: noindex`: Google no muestra esa URL.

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

El stack `-datos` está protegido y su bucket se conserva aunque borres el stack. No lo borres: si lo
haces, la próxima publicación falla porque el bucket ya existe y toca importarlo a mano en
CloudFormation (Create stack → With existing resources).

## Volver a una copia anterior de la base

Cada escritura deja la versión anterior 30 días. Restaurar también deja versión, así que se puede
deshacer. Hazlo sin nadie usando el panel.

**Restaurar deshace los borrados de datos personales.** Lee esto **antes de subir la copia**:
[`docs/pase-void.md`](../docs/pase-void.md#repetir-los-borrados-tras-restaurar-una-copia).

```bash
BUCKET=void-arcade-prod-base-<cuenta>
aws s3api list-object-versions --bucket $BUCKET --prefix pase.sqlite \
  --query 'Versions[].[LastModified,VersionId,Size]' --output text | head -40

# Mírala antes de restaurar
aws s3api get-object --bucket $BUCKET --key pase.sqlite --version-id <VersionId> copia.sqlite
sqlite3 copia.sqlite 'SELECT COUNT(*) FROM players; SELECT MAX(created_at) FROM stamps;'

# Restaurar: la API la toma en la siguiente petición
aws s3api put-object --bucket $BUCKET --key pase.sqlite --body copia.sqlite \
  --content-type application/vnd.sqlite3
```

`copia.sqlite` tiene datos de clientes: no la subas a Git y bórrala al terminar.

## Dominio (pendiente)

El DNS puede seguir en Cloudflare.

1. Pide un certificado en ACM, región **us-east-1**, para `voidarcadecy.com` y
   `www.voidarcadecy.com`, con las etiquetas de arriba. Crea en Cloudflare los registros de
   validación que te da.
2. Justo antes del cambio de DNS, publica con el dominio (solo hace falta una vez):
   `DOMINIO=voidarcadecy.com CERTIFICADO_ARN=arn:... ./infra/publicar.sh prod`.
   Desde ahí se quita el `noindex` y `www` y la URL de CloudFront redirigen a `voidarcadecy.com`.
3. Comprueba antes de mover nada:
   `curl -I --connect-to voidarcadecy.com:443:<xxxx>.cloudfront.net:443 https://voidarcadecy.com/`
4. Quita el dominio del Worker en Cloudflare y crea los CNAME de `voidarcadecy.com` y `www` hacia la
   URL de CloudFront, en modo **solo DNS** (nube gris).

Para volver atrás: `DOMINIO= ./infra/publicar.sh prod` y el DNS como estaba.

**Mientras el dominio siga en Cloudflare**, esa página puede usar la API de AWS si se construye con
`PUBLIC_API_PASE=https://<xxxx>.cloudfront.net` y se agrega esa dirección a `connect-src` en
`public/_headers` y en `CabecerasSitio` de `web.yaml` (deben quedar iguales). La API solo acepta
consultas públicas (`/api/pase/*`) desde `voidarcadecy.com` y `www`. El panel del equipo funciona solo en la URL de CloudFront.

## Límites

- Está pensado para un local y unos cientos de jugadores. Si algún día hay decenas de escrituras por
  segundo, toca pasar a una base de datos de verdad.
- El límite de 30 consultas públicas por minuto por red es por instancia de Lambda.
- Los errores 403 de la API llegan como 422 (CloudFront usa el 403 para la página 404).
- Una ruta nueva en `RouteSettings` de `web.yaml` va también en `DependsOn` de la etapa. Si no, falla
  la publicación y su reversa.
- Si cambias una redirección, una CSP o HSTS, cámbiala en `web.yaml` y en `public/` (`_redirects`,
  `_headers`). Una página nueva va en `CARPETAS` de `web.yaml`. `--revisar` avisa si falta algo.
