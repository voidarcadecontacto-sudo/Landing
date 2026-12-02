#!/usr/bin/env bash
# Publica la página y la API en AWS. La primera vez crea todo; después solo actualiza.
#   ./aws/publicar.sh
# Opcional: DOMINIOS="voidarcadecy.com,www.voidarcadecy.com" CERTIFICADO_ARN=arn:... ./aws/publicar.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=""
STACK=${STACK:-void-arcade}
SECRETOS=aws/.secretos

# Se crean una sola vez y quedan solo en este computador (.gitignore).
if [ ! -f "$SECRETOS" ]; then
  if aws cloudformation describe-stacks --stack-name "$STACK" >/dev/null 2>&1; then
    echo "El stack $STACK ya existe y falta $SECRETOS. Cópialo del computador donde se creó." >&2; exit 1
  fi
  (umask 077; printf 'ORIGEN_SECRETO=%s\nSETUP_KEY=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 12)" > "$SECRETOS")
fi
# shellcheck disable=SC1090
source "$SECRETOS"

echo "→ Infraestructura (la primera vez tarda unos 5 minutos)"
PARAMS=(OrigenSecreto="$ORIGEN_SECRETO" SetupKey="$SETUP_KEY")
[ -n "${DOMINIOS:-}" ] && PARAMS+=(Dominios="$DOMINIOS")
[ -n "${CERTIFICADO_ARN:-}" ] && PARAMS+=(CertificadoArn="$CERTIFICADO_ARN")
aws cloudformation deploy --stack-name "$STACK" --template-file aws/plantilla.yaml \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --parameter-overrides "${PARAMS[@]}"
salida() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }

echo "→ API (las migraciones nuevas se aplican solas)"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
# .mjs y package.json: Node necesita saber que src/*.js son módulos.
echo '{"type":"module"}' > "$TMP/package.json"
cp -R src migrations "$TMP/"; mkdir "$TMP/aws"; cp aws/lambda.mjs aws/base.mjs "$TMP/aws/"
(cd "$TMP" && zip -qr api.zip package.json src migrations aws)
aws lambda update-function-code --function-name "$(salida FuncionNombre)" --zip-file "fileb://$TMP/api.zip" >/dev/null
aws lambda wait function-updated-v2 --function-name "$(salida FuncionNombre)"

echo "→ Página"
BUCKET="s3://$(salida SitioBucket)"
NO=(--exclude _headers --exclude _redirects --exclude '*.DS_Store')
aws s3 sync public "$BUCKET" "${NO[@]}" --exclude 'fonts/*' --exclude 'img/*' --exclude 'video/*' --cache-control 'public, max-age=0, must-revalidate' --only-show-errors
aws s3 sync public/img "$BUCKET/img" "${NO[@]}" --cache-control 'public, max-age=2592000' --only-show-errors
aws s3 sync public/video "$BUCKET/video" "${NO[@]}" --cache-control 'public, max-age=2592000' --only-show-errors
aws s3 sync public/fonts "$BUCKET/fonts" "${NO[@]}" --cache-control 'public, max-age=31536000, immutable' --only-show-errors
aws s3 sync public "$BUCKET" "${NO[@]}" --delete --only-show-errors
aws cloudfront create-invalidation --distribution-id "$(salida CdnId)" --paths '/*' >/dev/null

echo "✓ Listo: $(salida Url)"
