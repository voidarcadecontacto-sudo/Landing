#!/usr/bin/env bash
# Borra SOLO la página y la API de un entorno (stack void-arcade-<entorno>-web).
# La base de datos (stack void-arcade-<entorno>-datos y su bucket) nunca se toca.
#   ./infra/borrar.sh prod|prueba        (CONFIRMAR=<entorno> confirma sin preguntar)
set -euo pipefail
cd "$(dirname "$0")/.."
. infra/comun.sh

case "${1:-}" in
  prod|prueba) ENTORNO=$1 ;;
  *) echo "Uso: ./infra/borrar.sh prod|prueba" >&2; exit 2 ;;
esac
WEB=void-arcade-$ENTORNO-web

cargar_cuenta
SITIO=void-arcade-$ENTORNO-sitio-$CUENTA
echo "Se borra: el stack $WEB y los archivos de la página en $SITIO"
echo "Se queda: el stack void-arcade-$ENTORNO-datos y el bucket void-arcade-$ENTORNO-base-$CUENTA"
confirmar

HAY_WEB=$(existe_stack "$WEB")
if [ "$HAY_WEB" != si ]; then echo "No hay nada que borrar: $WEB no existe."; exit 0; fi
REAL=$(salida "$WEB" SitioBucket)
case "$REAL" in
  "$SITIO") aws s3 rm "s3://$SITIO" --recursive --only-show-errors ;; # CloudFormation no borra buckets con archivos
  ""|None) ;; # la creación no alcanzó a terminar
  *) echo "El stack dice que su bucket es $REAL y esperaba $SITIO. No borro nada." >&2; exit 1 ;;
esac
aws cloudformation delete-stack --stack-name "$WEB"
echo "→ Borrando $WEB (CloudFront tarda unos minutos)"
aws cloudformation wait stack-delete-complete --stack-name "$WEB"
echo "✓ Listo. Para volver a crearla: ./infra/publicar.sh $ENTORNO (los datos siguen intactos)."
