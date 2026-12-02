# Versión AWS (ligera)

Alternativa a Cloudflare. Usa **el mismo código** de `src/` y las mismas migraciones.

```
visitante → CloudFront ─┬─ página          → S3
                        └─ /api/*          → API Gateway → 1 Lambda → pase.sqlite en S3
```

La base es un archivo SQLite en S3. Cada escritura sube el archivo solo si nadie lo cambió
antes (`If-Match`); si dos cajas escriben a la vez, la segunda repite su petición con los datos
nuevos y las reglas se validan otra vez. Sin servidores ni base de datos que administrar.

## Probar en local

```bash
node aws/local.mjs
```

Abre http://localhost:8788. Para probar antes o después de la temporada usa `PROGRAM_START` / `PROGRAM_END`.

Pruebas de integración (en otra terminal, con base en memoria):

```bash
INSTANCIAS=1 PORT=8790 DEV_NOW=2026-12-01 SETUP_KEY=clave-smoke node aws/local.mjs
node test/smoke.mjs http://127.0.0.1:8790
```

Con `INSTANCIAS=6` (varias Lambdas a la vez) corre la prueba con `LIMITE_POR_INSTANCIA=1`.

## Publicar

```bash
./aws/publicar.sh
```

La primera vez crea todo; después, el mismo comando actualiza página, API y migraciones.
La clave para crear el primer admin queda en `aws/.secretos` (`SETUP_KEY`). Guarda una copia de
ese archivo: no se sube a Git.

## Dominio

El DNS puede seguir en Cloudflare:

1. Pide un certificado en ACM, región **us-east-1**, para `voidarcadecy.com` y `www`, y crea en
   Cloudflare los registros de validación que te da.
2. `DOMINIOS="voidarcadecy.com,www.voidarcadecy.com" CERTIFICADO_ARN=arn:... ./aws/publicar.sh`
3. Quita el dominio del Worker en Cloudflare y crea los CNAME hacia la URL de CloudFront, en
   modo **solo DNS** (nube gris).

## Respaldos y límites

- El bucket de la base guarda cada versión anterior 30 días. Para volver atrás, restaura una
  versión anterior de `pase.sqlite`. Si borras el stack, ese bucket se conserva.
- Está pensado para un local y unos cientos de jugadores. Si algún día hay decenas de
  escrituras por segundo, toca pasar a una base de datos de verdad.
- El límite de 30 consultas públicas por minuto por red es por instancia de Lambda; API Gateway
  agrega un tope general de 10 por segundo.
- Los errores 403 de la API llegan como 422 (CloudFront usa el 403 para la página 404).
