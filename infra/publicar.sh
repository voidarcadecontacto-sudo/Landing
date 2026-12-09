#!/usr/bin/env bash
# Publica Void Arcade en AWS. La primera vez crea todo; después solo actualiza.
#   ./infra/publicar.sh --revisar [prod|prueba]   construye, prueba y muestra qué se crearía (no crea nada)
#   ./infra/publicar.sh prod|prueba               publica, después de que confirmes
# Variables opcionales (AWS recuerda su valor hasta que pongas otro):
#   DOMINIO=voidarcadecy.com CERTIFICADO_ARN=arn:...   dominio propio (DOMINIO= vacío lo quita)
#   CORREO_PRESUPUESTO=correo@...                      alerta de gasto de USD 5 al mes
#   CONFIRMAR=<entorno>                                confirma sin preguntar
set -euo pipefail
cd "$(dirname "$0")/.."
. infra/comun.sh

REVISAR=""; ENTORNO=""
for a in "$@"; do
  case "$a" in
    --revisar) REVISAR=1 ;;
    prod|prueba) ENTORNO=$a ;;
    *) ENTORNO=""; REVISAR=""; break ;;
  esac
done
if [ -n "$REVISAR" ]; then ENTORNO=${ENTORNO:-prod}; fi
if [ -z "$ENTORNO" ]; then echo "Uso: ./infra/publicar.sh [--revisar] prod|prueba" >&2; exit 2; fi

DATOS=void-arcade-$ENTORNO-datos
WEB=void-arcade-$ENTORNO-web
SECRETOS=infra/.secretos-$ENTORNO
DIST=${DIST:-dist}

# ---------- 1. Construcción, pruebas y revisión (todo en este computador) ----------
echo "→ Construyendo la página en $DIST"
PUBLIC_API_PASE="" npx --no-install astro build --outDir "$DIST"
DIST="$DIST" npm test # después de construir: revisa la página que se va a publicar
node infra/revisar.mjs "$ENTORNO" "$DIST"
INICIO=$(node -p 'require("./config/temporada.json").inicio')
FIN=$(node -p 'require("./config/temporada.json").fin')

echo
echo "→ Validando las plantillas (solo lectura)"
for t in datos web; do
  aws cloudformation validate-template --template-body "file://infra/$t.yaml" --query Description --output text
done

echo
echo "Entorno:  $ENTORNO"
echo "Stacks:   $DATOS (base de datos) y $WEB (página y API)"
echo "Pase:     del $INICIO al $FIN (config/temporada.json)"
echo "Costo:    sin cuota fija, solo por uso. Con el tráfico del local, menos de USD 1 al mes."
if [ -z "${DOMINIO+x}" ]; then
  echo "Dominio:  sin cambios (si nunca se puso: URL de CloudFront, oculta para Google)"
else
  echo "Dominio:  ${DOMINIO:-SE QUITA (queda la URL de CloudFront, oculta para Google)}"
fi

if [ -n "$REVISAR" ]; then
  echo
  echo "✓ Solo revisión: no se creó ni cambió nada en AWS."
  exit 0
fi

# ---------- 2. Confirmación: antes de esto no se cambia nada en AWS ----------
cargar_cuenta
confirmar
HAY_DATOS=$(existe_stack "$DATOS")
HAY_WEB=$(existe_stack "$WEB")

# Se crean una sola vez y quedan solo en este computador (.gitignore).
if [ ! -f "$SECRETOS" ]; then
  if [ "$HAY_WEB" = si ]; then
    echo "El stack $WEB ya existe y falta $SECRETOS. Cópialo del computador donde se creó." >&2; exit 1
  fi
  (umask 077; printf 'ORIGEN_SECRETO=%s\nSETUP_KEY=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 12)" > "$SECRETOS")
fi
# shellcheck disable=SC1090
. "./$SECRETOS"

# desplegar <datos|web> <stack> Parametro=valor...
desplegar() {
  local parte=$1 stack=$2; shift 2
  aws cloudformation deploy --stack-name "$stack" --template-file "infra/$parte.yaml" \
    --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset \
    --tags Project=void-arcade Environment="$ENTORNO" Component="$parte" ManagedBy=cloudformation \
    --parameter-overrides "$@"
}

# ---------- 3. Base de datos ----------
echo "→ $DATOS (ya existe: $HAY_DATOS)"
PARAMS=(Entorno="$ENTORNO")
if [ -n "${CORREO_PRESUPUESTO+x}" ]; then PARAMS+=(CorreoPresupuesto="$CORREO_PRESUPUESTO"); fi
desplegar datos "$DATOS" "${PARAMS[@]}"
aws cloudformation update-termination-protection --stack-name "$DATOS" --enable-termination-protection >/dev/null

# ---------- 4. Página y API ----------
echo "→ $WEB (ya existe: $HAY_WEB; la primera vez tarda unos 5 minutos)"
PARAMS=(Entorno="$ENTORNO" TablaPase="$(salida "$DATOS" TablaPase)" OrigenSecreto="$ORIGEN_SECRETO" SetupKey="$SETUP_KEY"
  TemporadaInicio="$INICIO" TemporadaFin="$FIN")
if [ -n "${DOMINIO+x}" ]; then PARAMS+=(Dominio="$DOMINIO"); fi
if [ -n "${CERTIFICADO_ARN+x}" ]; then PARAMS+=(CertificadoArn="$CERTIFICADO_ARN"); fi
desplegar web "$WEB" "${PARAMS[@]}"

echo "→ Código de la API"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
# package.json: Node necesita saber que api/*.js son módulos.
echo '{"type":"module"}' > "$TMP/package.json"
# @aws-sdk ya viene en la Lambda: el zip lleva solo nuestro código.
mkdir "$TMP/infra"; cp infra/lambda.mjs infra/dynamo.mjs infra/evento.mjs "$TMP/infra/"; cp -R api "$TMP/"
(cd "$TMP" && zip -qrX api.zip package.json api infra -x '*.DS_Store')
FUNCION=$(salida "$WEB" FuncionNombre)
aws lambda update-function-code --function-name "$FUNCION" --zip-file "fileb://$TMP/api.zip" >/dev/null
aws lambda wait function-updated-v2 --function-name "$FUNCION"

echo "→ Archivos de la página"
BUCKET="s3://$(salida "$WEB" SitioBucket)"
SIEMPRE='public, max-age=0, must-revalidate'
DIA='public, max-age=86400'
ANIO='public, max-age=31536000, immutable'
# Cada llamada sube solo lo suyo; lo ya subido por una anterior se salta.
# Primero lo que usan las páginas y de último las páginas.
subir() { aws s3 sync "$DIST" "$BUCKET" --only-show-errors --exclude '*' "$@"; }
subir --include 'assets/*.woff2' --content-type font/woff2 --cache-control "$ANIO"
subir --include 'assets/*' --exclude '*.DS_Store' --cache-control "$ANIO"
# Fotos y videos (unos 2 MB) se copian siempre: sync se salta los que no cambiaron y se quedarían
# con la caché de la publicación anterior.
copiar() { aws s3 cp "$DIST" "$BUCKET" --recursive --only-show-errors --exclude '*' "$@"; }
copiar --include 'img/*.webp' --include 'video/*.webp' --content-type image/webp --cache-control "$DIA"
copiar --include 'img/*' --include 'video/*' --exclude '*.webp' --exclude '*.DS_Store' --cache-control "$DIA"
subir --include '*.webmanifest' --content-type application/manifest+json --cache-control "$SIEMPRE"
subir --include '*.txt' --content-type 'text/plain; charset=utf-8' --cache-control "$SIEMPRE"
subir --include '*.html' --content-type 'text/html; charset=utf-8' --cache-control "$SIEMPRE"
RESTO=(--exclude _headers --exclude _redirects --exclude '*.DS_Store')
subir --include '*' "${RESTO[@]}" --cache-control "$SIEMPRE"
aws s3 sync "$DIST" "$BUCKET" --only-show-errors "${RESTO[@]}" --cache-control "$SIEMPRE" --delete
aws cloudfront create-invalidation --distribution-id "$(salida "$WEB" CdnId)" --paths '/*' >/dev/null

echo
echo "→ Recursos en AWS con las etiquetas de Void Arcade ($ENTORNO)"
aws resourcegroupstaggingapi get-resources --query 'ResourceTagMappingList[].[ResourceARN]' --output text \
  --tag-filters Key=Project,Values=void-arcade Key=Environment,Values="$ENTORNO" || true
echo
echo "✓ Listo: $(salida "$WEB" Url)"
echo "  CloudFront: $(salida "$WEB" CdnDominio)"
echo "  Guarda una copia de $SECRETOS en un lugar seguro: no se sube a Git."
