# Lo que comparten publicar.sh y borrar.sh. No se ejecuta solo.
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=""

# Pide escribir el nombre del entorno (o CONFIRMAR=<entorno>).
confirmar() {
  local respuesta=${CONFIRMAR:-}
  if [ -z "$respuesta" ]; then
    printf 'Escribe "%s" para continuar: ' "$ENTORNO"
    read -r respuesta || true
  fi
  if [ "$respuesta" != "$ENTORNO" ]; then echo "Cancelado: no se tocó nada en AWS." >&2; exit 1; fi
}

# Solo lectura: en qué cuenta estamos.
cargar_cuenta() {
  CUENTA=$(aws sts get-caller-identity --query Account --output text)
  echo "Cuenta:   $CUENTA (perfil ${AWS_PROFILE:-por defecto})"
  echo "Región:   $AWS_REGION"
}

# Imprime "si" o "no". Se detiene si el stack existe pero no es de Void Arcade.
existe_stack() {
  local r
  if r=$(aws cloudformation describe-stacks --stack-name "$1" --output text \
    --query "Stacks[0].[Tags[?Key=='Project'].Value|[0], Tags[?Key=='Environment'].Value|[0]]" 2>&1); then
    if [ "$(echo $r)" != "void-arcade $ENTORNO" ]; then
      echo "El stack $1 existe pero no tiene las etiquetas de Void Arcade ($ENTORNO). No lo toco." >&2; return 1
    fi
    echo si
  else
    case "$r" in *"does not exist"*) echo no ;; *) echo "$r" >&2; return 1 ;; esac
  fi
}

# salida <stack> <nombre de la salida>
salida() { aws cloudformation describe-stacks --stack-name "$1" --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text; }
