"""QR del aviso de privacidad para caja (/privacidad/aviso/).

Uso:  python3 herramientas/qr.py     Necesita: python3 -m pip install --user segno
Escribe public/img/qr-privacidad.svg. Solo hace falta si cambia la dirección.
Después, léelo con la cámara del celular antes de imprimir.
"""
from pathlib import Path

import segno

DIRECCION = "https://voidarcadecy.com/privacidad/"
SALIDA = Path(__file__).resolve().parents[1] / "public/img/qr-privacidad.svg"

# Corrección Q: se lee aunque se tape o se dañe hasta un 25 %. Borde de 4: el mínimo del estándar.
qr = segno.make_qr(DIRECCION, error="q")
qr.save(SALIDA, border=4, dark="#000", light="#fff", omitsize=True, xmldecl=False, svgclass=None, lineclass=None)
print(f"{SALIDA.name}: {DIRECCION}")
