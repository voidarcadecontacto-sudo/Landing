"""Pixel art de la escena de Void Arcade. Todo es original y se dibuja con código.

Uso:  python herramientas/pixel/escena.py [carpeta_hoja_de_contacto]
Guarda los .webp nativos (1 px = 1 px) en public/img/pixel/.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

RAIZ = Path(__file__).resolve().parents[2]
SALIDA = RAIZ / "public/img/pixel"

# ---------------------------------------------------------------- paleta
NEGRO = "#0E0C0B"
METAL = "#0E0C0B #141110 #1D1917 #272220 #322B28 #4A3B34 #6B5348 #94776A".split()
NARANJA = "#5A1F10 #8A3018 #B9431F #EB7C4C #F69466 #FFC79A".split()
CREMA = "#4A3B34 #6B5348 #94776A #A99D94 #D2C7BE #F6EFE9".split()
ORO = "#7A4A12 #C9862B #F2C46B #FFE9A8".split()
HUESO = "#272220 #4A3B34 #6B5348 #94776A #D2C7BE #F6EFE9".split()
BRASA = "#0E0C0B #141110 #1A1210 #221512 #2E1A14 #3B2018 #4A2416 #5A1F10".split()
MORADO = "#1D1917 #33223D #5B3B6E #8E5FA8 #B78FCB".split()
VERDE = "#1B3A2B #2F7A57 #6BD69C #C9F5DC".split()
PIEL = {
    "clara": "#6B3A26 #B06A48 #E0A078 #F8CFA8".split(),
    "media": "#4A2416 #8A5233 #BC7D50 #E0A97A".split(),
    "oscura": "#24120C #4A2A1C #74452C #9C6642".split(),
}
BAYER = (np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) + 0.5) / 16


def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


# Siguiente tono más oscuro de cada color (para fundir a negro sin salir de la paleta)
BAJA = {}
for _r in (MORADO, VERDE, ORO, CREMA, HUESO, NARANJA, METAL):
    for _a, _b in zip(_r[1:], _r[:-1]):
        BAJA[_a] = _b
BAJA.update({"#5A1F10": "#2E1A14", "#2E1A14": "#1D1917", "#7A4A12": "#4A3B34", NEGRO: NEGRO,
             "#1B3A2B": "#1D1917"})


# ---------------------------------------------------------------- lienzo y máscaras
def curva(pts, n=8, cerrada=False):
    """Catmull-Rom: suaviza una lista de puntos."""
    p = [np.array(q, float) for q in pts]
    p = [p[-1]] + p + [p[0], p[1]] if cerrada else [p[0]] + p + [p[-1]]
    out = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        for t in np.arange(n) / n:
            out.append(tuple(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2
                                    + (3 * b - a - 3 * c + d) * t**3)))
    if not cerrada:
        out.append(tuple(p[-1]))
    return out


def mueve(m, dx, dy, relleno=False):
    """Desplaza una máscara sin dar la vuelta."""
    r = np.full_like(m, relleno)
    h, w = m.shape
    r[max(dy, 0):h + min(dy, 0), max(dx, 0):w + min(dx, 0)] = \
        m[max(-dy, 0):h + min(-dy, 0), max(-dx, 0):w + min(-dx, 0)]
    return r


def erosiona(m, n=1):
    for _ in range(n):
        m = m & mueve(m, 1, 0) & mueve(m, -1, 0) & mueve(m, 0, 1) & mueve(m, 0, -1)
    return m


def dilata(m, n=1):
    for _ in range(n):
        m = m | mueve(m, 1, 0) | mueve(m, -1, 0) | mueve(m, 0, 1) | mueve(m, 0, -1)
    return m


def altura(m, r):
    """Perfil redondeado: 0 en el borde, 1 a r píxeles hacia dentro."""
    d, k = np.zeros(m.shape), m
    for i in range(int(r)):
        d += k
        k = erosiona(k) if i % 2 == 0 else (k & mueve(k, 1, 1) & mueve(k, -1, -1) & mueve(k, 1, -1)
                                            & mueve(k, -1, 1) & erosiona(k))
    d = np.clip(d / r, 0, 1)
    return np.sqrt(1 - (1 - d) ** 2) * r


class Lienzo:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.px = np.zeros((h, w, 4), np.uint8)
        self.by = np.tile(BAYER, (h // 4 + 1, w // 4 + 1))[:h, :w]
        self.yy, self.xx = np.mgrid[0:h, 0:w]

    # -- máscaras
    def poli(self, pts):
        im = Image.new("1", (self.w, self.h))
        ImageDraw.Draw(im).polygon([(round(x), round(y)) for x, y in pts], fill=1, outline=1)
        return np.array(im)

    def elip(self, cx, cy, rx, ry=None):
        ry = ry or rx
        return ((self.xx - cx) / rx) ** 2 + ((self.yy - cy) / ry) ** 2 <= 1

    def rect(self, x, y, w, h, corte=0):
        m = np.zeros((self.h, self.w), bool)
        m[max(y, 0):max(y + h, 0), max(x, 0):max(x + w, 0)] = True
        for i in range(corte):  # esquinas recortadas en escalera
            for yy in (y + i, y + h - 1 - i):
                if 0 <= yy < self.h:
                    m[yy, max(x, 0):max(x + corte - i, 0)] = False
                    m[yy, max(x + w - corte + i, 0):max(x + w, 0)] = False
        return m

    def linea(self, pts, g=1):
        im = Image.new("1", (self.w, self.h))
        d = ImageDraw.Draw(im)
        q = [(round(x), round(y)) for x, y in pts]
        for a, b in zip(q, q[1:]):
            d.line([a, b], fill=1, width=1)
        m = np.array(im)
        if g >= 2:
            m |= mueve(m, 1, 0) | mueve(m, 0, 1) | mueve(m, 1, 1)
        if g >= 3:
            m = dilata(m, g - 2)
        return m

    # -- pintura
    def color(self, m, c):
        self.px[m] = (*rgb(c), 255)

    def borra(self, m):
        self.px[m] = 0

    def punto(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y, x] = (*rgb(c), 255)

    def puntos(self, lista, c):
        for x, y in lista:
            self.punto(x, y, c)

    def tonos(self, m, rampa, t, tram=0.0):
        """Rellena con tonos de una rampa; tram = cantidad de tramado (0 a 1)."""
        t = np.broadcast_to(np.asarray(t, float), m.shape)
        i = np.clip(np.floor(t + 0.5 + (self.by - 0.5) * tram), 0, len(rampa) - 1).astype(int)
        tabla = np.array([(*rgb(c), 255) for c in rampa], np.uint8)
        self.px[m] = tabla[i][m]

    def placa(self, m, rampa=METAL, t=3, abajo=None, bisel=(2, 1, -1, -2), tram=0.5, cont=NEGRO, lado=0.0):
        """Chapa con contorno interior, biseles (arriba, izq, der, abajo) y degradado vertical."""
        ys = np.where(m.any(1))[0]
        if not len(ys):
            return
        abajo = t if abajo is None else abajo
        f = (self.yy - ys[0]) / max(ys[-1] - ys[0], 1)
        xs = np.where(m.any(0))[0]
        g = (self.xx - xs[0]) / max(xs[-1] - xs[0], 1)
        base = t + (abajo - t) * f - lado * g
        d = erosiona(m) if cont else m
        tono = np.floor(base + 0.5 + (self.by - 0.5) * tram)
        arr, izq = d & ~mueve(d, 0, 1), d & ~mueve(d, 1, 0)
        der, aba = d & ~mueve(d, -1, 0), d & ~mueve(d, 0, -1)
        for q, b in ((der, bisel[2]), (aba, bisel[3]), (izq, bisel[1]), (arr, bisel[0])):
            if b:
                tono = np.where(q, np.floor(base + 0.5) + b, tono)
        self.tonos(d, rampa, tono)
        if cont:
            self.color(m & ~d, cont)

    def bulto(self, m, rampa, r=6, t0=0, t1=None, luz=(-0.45, -0.75, 0.5), tram=0.35, cont=None, extra=0):
        """Volumen redondeado iluminado desde arriba a la izquierda."""
        t1 = len(rampa) - 1 if t1 is None else t1
        a = altura(m, r)
        a = (a + sum(np.roll(a, s, e) for s in (1, -1) for e in (0, 1))) / 5
        gy, gx = np.gradient(a)
        n = np.sqrt(gx**2 + gy**2 + 1)
        lx, ly, lz = np.array(luz) / np.linalg.norm(luz)
        i = np.clip((-gx * lx - gy * ly + lz) / n, 0, 1)
        self.tonos(m, rampa, t0 + (t1 - t0) * i + extra, tram)
        if cont:
            self.color(m & ~erosiona(m), cont)

    def funde(self, pasos):
        """Baja tonos por la paleta: pasos es un mapa con cuántos escalones bajar."""
        n = np.floor(pasos + self.by).astype(int)
        for y, x in zip(*np.where((n > 0) & (self.px[..., 3] > 0))):
            c = "#%02X%02X%02X" % tuple(self.px[y, x, :3])
            for _ in range(n[y, x]):
                c = BAJA.get(c, NEGRO)
            self.px[y, x, :3] = rgb(c)

    def opaco(self):
        return self.px[..., 3] > 0

    def contorno(self, c=NEGRO):
        m = self.opaco()
        self.color(dilata(m) & ~m, c)

    def apoya(self):
        """Contorno y baja la pieza hasta que toque el borde inferior."""
        self.contorno()
        self.px = np.roll(self.px, self.h - 1 - np.where(self.opaco().any(1))[0][-1], 0)
        return self

    def letras(self, x, y, filas, colores):
        """Retoque pixel a pixel con un dibujo de letras."""
        for j, f in enumerate(filas):
            for i, ch in enumerate(f):
                if ch in colores:
                    self.punto(x + i, y + j, colores[ch])

    def imagen(self):
        return Image.fromarray(self.px)


def fila(cuadros):
    """Une cuadros en una hoja horizontal."""
    w, h = cuadros[0].w, cuadros[0].h
    hoja = Lienzo(w * len(cuadros), h)
    for i, c in enumerate(cuadros):
        hoja.px[:, i * w:(i + 1) * w] = c.px
    return hoja


# ---------------------------------------------------------------- jefe: oni-mecha
JW, JH = 232, 210


class Simetrico(Lienzo):
    """Las formas se dan como (distancia al eje, y) y salen en espejo exacto."""

    def S(self, pts):
        m = self.poli([(self.w / 2 - 0.5 - u, y) for u, y in pts])
        return m | m[:, ::-1]

    def SL(self, pts, g=1):
        m = self.linea([(self.w / 2 - 0.5 - u, y) for u, y in pts], g)
        return m | m[:, ::-1]

    def SE(self, u, y, rx, ry=None):
        m = self.elip(self.w / 2 - 0.5 - u, y, rx, ry)
        return m | m[:, ::-1]

    def SR(self, u, y, w, h, corte=0):
        """Rectángulo cuya orilla interior queda a u del eje."""
        m = self.rect(int(self.w / 2 - u - w), y, w, h, corte)
        return m | m[:, ::-1]


ESC, OY = 0.112, 1  # escala de la máscara del logo


def L(*pts):
    """Puntos medidos sobre el logo -> escala del jefe."""
    return [(u * ESC, OY + y * ESC) for u, y in pts]


OJO = curva(L((280, 590), (180, 662), (62, 740)), 5) + curva(L((62, 740), (150, 775), (215, 755), (262, 690), (280, 590)), 5)
ROMBO = L((0, 300), (12, 352), (62, 392), (22, 432), (17, 520), (0, 640))


def filo(c, m, a=3, b=1):
    """Luz de borde naranja: fuerte en lo que mira hacia arriba, tenue en los lados."""
    borde = m & ~erosiona(m)
    c.color(borde & ~(mueve(m, 1, 0) & mueve(m, -1, 0)), NARANJA[b])
    arr = borde & ~mueve(m, 0, 1)
    c.color(arr & (mueve(arr, 1, 0) | mueve(arr, -1, 0)), NARANJA[a])


def remaches(c, lista):
    for u, y in lista:
        c.color(c.SR(u, y, 2, 2), METAL[1])
        c.color(c.SR(u, y, 2, 1), METAL[7])


def jefe():
    c = Simetrico(JW, JH)
    # aro trasero con tambores-botón (guiño al aro del logo)
    aro = c.SE(0, 76, 67) & ~c.SE(0, 76, 56)
    c.placa(aro, METAL, 5, 2, tram=0.3)
    filo(c, aro & (c.yy < 80), 3, 2)
    c.color(c.SE(0, 76, 62) & ~c.SE(0, 76, 60.8), NARANJA[0])
    for ang in (0, 21, 62, 86):
        a = np.radians(ang)
        u, y = 61.5 * np.sin(a), 76 - 61.5 * np.cos(a)
        b = c.SE(u, y, 10)
        c.color(dilata(b), NEGRO)
        c.placa(b, METAL, 6, 3)
        filo(c, b, 4, 2)
        c.bulto(c.SE(u, y, 6), NARANJA, 5, 0, 4.6, cont=NEGRO)
    # tubos de escape detrás de los hombros
    for u, y in ((56, 66), (66, 56), (76, 64)):
        t = c.SR(u, y, 9, 40, 1)
        c.placa(t, METAL, 6, 2, (1, 1, -2, -1), lado=2)
        c.color(c.SR(u, y + 6, 9, 1), NEGRO)
        c.color(c.SR(u + 2, y + 1, 5, 2), NARANJA[2])
        c.color(c.SR(u + 1, y, 7, 1), NARANJA[4])
    # cuello alto en capas
    c.color(c.S([(0, 96), (40, 88), (64, 100), (66, 140), (56, 209), (0, 209)]), METAL[1])
    for i in range(4):
        p = c.S([(47 - i * 5, 90 + i * 9), (63 - i * 5, 80 + i * 11), (62 - i * 9, 130 + i * 8), (32 - i * 8, 146 + i * 7)])
        c.placa(p, METAL, 5, 2, (1, 1, -1, -1), tram=0.3)
        filo(c, p, 2, 0)
    # brazos: pistones, articulación y antebrazo
    c.placa(c.S([(66, 138), (104, 138), (110, 209), (62, 209)]), METAL, 3, 3)
    for u in (66, 98):
        c.placa(c.SR(u, 142, 8, 50, 1), METAL, 6, 4, (1, 1, -2, -1), lado=2)
        for k in range(6):
            c.color(c.SR(u + 1, 150 + k * 5, 6, 1), METAL[1])
    c.placa(c.SR(76, 146, 20, 32, 3), METAL, 5, 4, tram=0.2)
    for i in range(5):
        c.color(c.SR(79, 152 + i * 4, 14, 2), METAL[1])
        c.color(c.SR(79, 154 + i * 4, 14, 1), METAL[6])
    c.placa(c.S([(64, 180), (106, 180), (114, 190), (114, 209), (58, 209), (58, 190)]), METAL, 5, 4, tram=0.2)
    c.placa(c.SE(86, 188, 15), METAL, 6, 4, tram=0.2)
    c.color(c.SE(86, 188, 10.5), NEGRO)
    c.placa(c.SE(86, 188, 9), METAL, 3, 5, tram=0.2)
    c.bulto(c.SE(86, 188, 5.5), NARANJA, 5, 0, 4, cont=NEGRO)
    hombrera(c)
    pecho(c)
    mascara(c)
    # la parte baja se pierde en el negro
    c.funde(np.clip((c.yy - 152) / 54, 0, 1) ** 1.5 * 7.2)
    c.color(c.opaco() & (c.yy > 206), NEGRO)
    return c


def hombrera(c):
    # cuerpo
    cu = c.S([(54, 92), (112, 84), (115, 96), (115, 124), (102, 146), (66, 151), (54, 134)])
    c.placa(cu, METAL, 4.4, 3, tram=0.25)
    filo(c, cu, 0, 1)
    c.color(c.SL([(56, 139), (68, 145), (100, 140), (113, 120)]), METAL[6])
    c.color(c.SL([(56, 140), (68, 146), (100, 141), (113, 121)]), METAL[0])
    # tablero inclinado: palanca y botones
    t = c.S([(58, 74), (104, 64), (114, 84), (114, 94), (54, 104), (52, 88)])
    c.color(dilata(t), NEGRO)
    c.placa(t, METAL, 6.4, 5, (1, 1, -1, -2), tram=0.25)
    filo(c, t & (c.yy < 88), 4, 3)
    c.color(c.SL([(54, 99), (113, 89)]), NEGRO)
    c.color(c.SL([(54, 101), (113, 91)]), NARANJA[1])
    c.color(c.SL([(54, 100), (113, 90)]), NARANJA[3])
    for u, y in ((62, 82), (71, 80), (80, 78), (60, 92), (69, 90), (78, 88)):
        c.color(c.SE(u, y, 4.4, 3.6), NEGRO)
        c.color(c.SE(u, y, 3.4, 2.6), NARANJA[1])
        c.color(c.SE(u, y - 1, 3.4, 2.1), NARANJA[3])
        c.color(c.SR(int(u - 1), y - 3, 3, 1), NARANJA[5])
    c.color(c.SE(99, 80, 9, 5.5), NEGRO)
    c.placa(c.SE(99, 79, 8, 4.4), METAL, 5, 3)
    c.color(c.SE(99, 79, 4, 2), NEGRO)
    c.color(c.SR(97, 55, 5, 25), NEGRO)
    c.color(c.SR(98, 55, 3, 24), CREMA[2])
    c.color(c.SR(99, 55, 1, 24), CREMA[5])
    c.color(c.SE(99, 50, 9), NEGRO)
    c.bulto(c.SE(99, 50, 8), NARANJA, 8, 0, 5.4, tram=0.3)
    for x in (16, 214):  # brillo de la bola, siempre a la izquierda
        c.puntos([(x - 4, 46), (x - 3, 46), (x - 4, 47), (x - 3, 45)], CREMA[5])
    # frente: altavoz y ranura de monedas
    c.placa(c.SE(95, 118, 15), METAL, 6, 3, tram=0.2)
    c.color(c.SE(95, 118, 11), METAL[0])
    for i in range(-9, 10, 3):
        c.color(c.SE(95, 118, 10.4) & (c.yy == 118 + i), METAL[6])
        c.color(c.SE(95, 118, 10.4) & (c.yy == 119 + i), METAL[3])
    c.placa(c.SR(58, 107, 19, 31, 2), METAL, 6, 4, tram=0.2)
    c.color(c.SR(62, 111, 11, 13, 1), NEGRO)
    c.tonos(c.SR(63, 112, 9, 11, 1), NARANJA, 3.8 - (c.yy - 112) / 4)
    c.color(c.SR(67, 113, 2, 8), NEGRO)
    c.color(c.SR(62, 127, 11, 6), NEGRO)
    c.color(c.SR(62, 133, 11, 1), METAL[7])
    remaches(c, [(78, 107), (78, 135), (110, 100), (110, 130)])


def pecho(c):
    # puerta de monedas en el pecho
    p = c.S([(0, 138), (34, 138), (42, 150), (38, 209), (0, 209)])
    c.color(dilata(p), NEGRO)
    c.placa(p, METAL, 5, 4, tram=0.2)
    filo(c, p, 2, 1)
    c.placa(c.SR(3, 148, 24, 44, 2), METAL, 4, 4, (2, 1, -1, -2), tram=0.2)
    c.color(c.SR(8, 154, 14, 18, 1), NEGRO)
    c.tonos(c.SR(9, 155, 12, 16, 1), NARANJA, 4.2 - (c.yy - 155) / 5, 0.4)
    c.color(c.SR(14, 157, 2, 12), NEGRO)
    c.color(c.SR(8, 177, 14, 8, 1), NEGRO)
    c.color(c.SR(8, 185, 14, 1), METAL[7])
    for i, t in enumerate((4, 2, 4, 1)):  # luces de estado
        c.color(c.SR(4 + i * 6, 142, 4, 2), NARANJA[t])
    remaches(c, [(30, 144), (32, 168), (32, 188)])


def mascara(c):
    craneo = c.S(curva(L((0, 205), (90, 212), (160, 245), (225, 305), (330, 435), (385, 560), (404, 650), (388, 730),
                         (325, 860), (205, 1040), (115, 1185), (60, 1232), (0, 1240)), 4))
    c.color(dilata(craneo, 2), NEGRO)
    c.bulto(craneo, METAL, 20, 1.6, 6.4, tram=0.25)
    # chapas laterales de la mandíbula con respiraderos
    lado = c.S(L((404, 650), (388, 730), (325, 860), (205, 1040), (150, 1120), (205, 960), (262, 835), (300, 760),
                 (322, 640), (330, 540)))
    c.placa(lado, METAL, 5.4, 3, tram=0.25)
    for i in range(4):
        r = L((322 - i * 27, 800 + i * 50), (276 - i * 26, 780 + i * 52))
        c.color(c.SL(r), NEGRO)
        c.color(c.SL([(u, y + 1) for u, y in r]), METAL[7])
    # frente: quilla central y juntas
    c.placa(c.S(L((0, 205), (70, 210), (95, 300), (100, 450), (60, 620), (0, 660))), METAL, 6, 4, (1, 1, -1, -1), tram=0.25)
    for pts in (((130, 240), (150, 380), (135, 560)), ((130, 400), (215, 440))):
        c.color(c.SL(L(*pts)), NEGRO)
    # barbilla
    c.placa(c.S(L((0, 1090), (110, 1090), (130, 1120), (70, 1215), (0, 1225))), METAL, 5, 3, tram=0.2)
    # antifaz hundido, con el borde de abajo encendido como en el logo
    anti = c.S(curva(L((0, 600), (40, 650), (120, 610), (220, 560), (310, 520), (325, 640), (304, 752), (236, 822),
                       (150, 842), (80, 818), (0, 780)), 4))
    c.color(anti, METAL[0])
    bajo = c.yy > OY + 600 * ESC
    c.color(anti & ~erosiona(anti, 2) & bajo, NARANJA[2])
    c.color(anti & ~erosiona(anti) & bajo, NARANJA[4])
    # hocico con aletas
    hoc = c.S(curva(L((0, 810), (80, 848), (150, 872), (240, 856)), 4) + L((190, 965), (140, 1078), (0, 1078)))
    c.placa(hoc, METAL, 6, 4, (1, 1, -1, -2), tram=0.25)
    c.color(c.SL(L((20, 870), (60, 910), (130, 925))), NEGRO)
    # boca: rejilla encendida y colmillos de oni
    c.color(c.S(L((0, 968), (95, 968), (150, 985), (172, 1060), (150, 1082), (0, 1082))), NEGRO)
    c.color(c.S(L((0, 968), (95, 968), (150, 985), (172, 1060))) & ~c.S(L((0, 976), (93, 976), (172, 1066), (0, 1066))), NARANJA[3])
    for i in range(5):
        c.tonos(c.SR(i * 3, 113, 2, 7), NARANJA, 3.4 - (c.yy - 113) / 3)
    for x, s in ((115, -1), (116, 1)):  # base ancha, punta afilada hacia arriba
        for k, y in enumerate(range(104, 122)):
            n = 1 + k // 4
            for j in range(-1, n + 1):
                tono = NEGRO if j in (-1, n) else HUESO[5] if j == n - 1 or k < 8 else HUESO[4]
                c.punto(x + s * (14 + j - (k > 11)), y, tono)
            if k > 12:
                c.punto(x + s * (14 - (k > 11)), y, HUESO[3])
    # cejas
    ceja = c.S(L((0, 655), (30, 720), (66, 735), (180, 652), (310, 552), (372, 470), (300, 470), (180, 530), (60, 620), (0, 600)))
    c.placa(ceja, METAL, 6, 5, (1, 1, -1, -2), tram=0.2)
    e = erosiona(ceja)
    c.color(e & ~mueve(e, 0, 1), NARANJA[3])
    # cuernos
    cu = c.S(curva(L((352, 0), (412, 100), (446, 230), (420, 360), (350, 470)), 6)
             + curva(L((190, 540), (205, 430), (238, 345), (300, 260), (338, 150), (352, 0)), 6))
    c.color(dilata(cu, 2), NEGRO)
    c.bulto(cu, HUESO, 9, 0.4, 5.2, (-0.3, -0.5, 0.6), tram=0.35,
            extra=np.clip((16 - c.yy) / 14, -2.4, 0.4))
    for s in (1, -1):  # anillos de la base
        for k in range(4):
            y = OY + (505 - k * 48) * ESC
            x0, x1 = 115.5 + s * (178 + k * 14) * ESC, 115.5 + s * (372 + k * 26) * ESC
            m = c.linea(curva([(x0, y - 3), ((x0 + x1) / 2, y + 2), (x1, y - 4)], 5)) & cu
            c.color(m, HUESO[0])
            c.color(mueve(m, 0, 1) & cu, HUESO[4])
    filo(c, craneo & ~dilata(cu, 2) & ~anti & ~ceja, 4, 3)
    filo(c, cu, 5, 3)
    # rombo y ojos
    c.color(dilata(c.S(ROMBO)), NEGRO)
    c.color(dilata(c.S(OJO)), NARANJA[0])
    brillo(c, False)


def brillo(c, fuerte):
    """Ojos y rombo encendidos; en 'fuerte' se calientan y sueltan resplandor."""
    ojo, r = c.S(OJO), c.S(ROMBO)
    if fuerte:
        for m, n in ((ojo, 3), (r, 2)):
            c.color(dilata(m, n) & ~m & (c.by < 0.45), NARANJA[2])
            c.color(dilata(m) & ~m, NARANJA[3])
    c.color(ojo | r, NARANJA[4 if fuerte else 3])
    c.color(erosiona(ojo), NARANJA[5 if fuerte else 4])
    c.color(erosiona(ojo, 3) | erosiona(r), CREMA[5] if fuerte else NARANJA[5])


def jefe_ojos():
    cuadros = [Simetrico(JW, JH) for _ in range(2)]
    for c, k in zip(cuadros, (False, True)):
        brillo(c, k)
    return fila(cuadros)


# ---------------------------------------------------------------- cielo, nubes y estrellas
def vapor(c, bolas, rampa, vuelta=0, tram=0.4, base=999):
    """Cúmulo: cada rizo se ilumina arriba a la izquierda y por abajo se pierde en el cuerpo (rampa[0])."""
    def lejos(x):
        return (c.xx - x + vuelta / 2) % vuelta - vuelta / 2 if vuelta else c.xx - x

    vale = c.yy <= base
    for x, y, r in bolas:
        c.color((lejos(x) ** 2 + (c.yy - y) ** 2 <= r * r) & vale, rampa[0])
    n = len(rampa) - 1
    for x, y, r in sorted(bolas, key=lambda b: b[1]):
        dx, dy = lejos(x), c.yy - y
        d = np.hypot(dx, dy)
        p = (dx * 0.42 + dy * 0.9) / r + 0.25 * (1 - d / r)  # -1 en la cresta, crece hacia abajo
        c.tonos((d <= r) & (p < 0.1 + 0.25 * (c.by - 0.5)) & vale, rampa, n + 0.5 - (p + 1) * (n + 0.5) / 1.1, tram)


def rizos(azar, x, y, r, n=7):
    """Bola grande más rizos pequeños en su borde y en la panza."""
    b = [(x, y, r)]
    for k in range(n):
        t = -2.95 + 2.75 * (k + azar.uniform(0.2, 0.8)) / n
        b.append((x + np.cos(t) * r * 0.8, y + np.sin(t) * r * 0.72, r * azar.uniform(0.28, 0.46)))
    for _ in range(n):
        b.append((x + azar.uniform(-0.9, 0.9) * r, y + azar.uniform(-0.1, 1.3) * r, r * azar.uniform(0.25, 0.5)))
    return b


def cielo():
    c, azar = Lienzo(480, 270), np.random.default_rng(11)
    # resplandor de brasa alrededor de la luna (no toca los lados: la costura no se nota)
    d = np.hypot((c.xx - 240) / 1.7, c.yy - 112)
    c.tonos(c.yy >= 0, BRASA, np.clip(4.4 - d / 30, 1, 4), 0.9)
    for _ in range(26):  # vetas horizontales
        x, y, w = int(azar.integers(0, 480)), int(azar.integers(12, 130)), int(azar.integers(12, 70))
        for k in range(w):
            c.punto((x + k) % 480, y, BRASA[3] if k % 9 else BRASA[2])
    # luna
    luna = c.elip(240, 104, 78)
    c.tonos(luna, BRASA, 7 - np.hypot(c.xx - 206, c.yy - 60) / 26, 0.7)
    for x, y, r in ((196, 74, 15), (268, 54, 10), (288, 94, 17), (228, 112, 8), (246, 84, 5), (228, 42, 6), (214, 54, 3)):
        k = c.elip(x, y, r, r * 0.8) & luna
        c.tonos(k, BRASA, 5.7 - np.hypot(c.xx - 206, c.yy - 60) / 26, 0.7)
        c.color(k & ~c.elip(x - 1, y - 1.2, r, r * 0.8), BRASA[7])
    c.color(luna & ~c.elip(241.2, 105.4, 78), NARANJA[0])
    # bancos de nubes, de atrás hacia delante
    capas = ((124, 13, (15, 27), BRASA[3:8]), (166, 12, (18, 30), BRASA[2:7]), (206, 12, (18, 30), BRASA[1:6]),
             (240, 12, (18, 28), BRASA[0:4]))
    for i, (y, n, (a, b), rampa) in enumerate(capas):
        bolas, cresta = [], []
        for k in range(n):
            x = (k + azar.uniform(-0.35, 0.35)) * 480 / n
            lejos = min(abs(x - 240), 240) / 240
            alto = y - (50 - i * 9) * lejos**1.4 - 13 * np.sin(x * 2 * np.pi / 480 * (2 + i) + i * 2)
            r = azar.uniform(a, b)
            bolas += rizos(azar, x, alto, r)
            cresta.append((x, alto))
            bolas += [(x + azar.uniform(-24, 24), alto + azar.uniform(14, 46), r * azar.uniform(0.4, 0.8)) for _ in range(3)]
        xs, ys = np.array(sorted(cresta)).T  # cuerpo continuo: sin huecos entre rizos
        c.color(c.yy > np.interp(c.xx, xs, ys, period=480) + 10, rampa[0])
        vapor(c, bolas, rampa, 480)
    # abajo termina en el negro exacto de la página
    n = np.floor(np.clip((c.yy - 170) / 88, 0, 1) * 7 + c.by).astype(int)
    tabla = [rgb(h) for h in BRASA]
    for y, x in zip(*np.where(n > 0)):
        q = tuple(int(v) for v in c.px[y, x, :3])
        c.px[y, x, :3] = tabla[max((tabla.index(q) if q in tabla else 7) - n[y, x], 0)]
    c.color(c.yy > 258, NEGRO)
    return c


def estrellas():
    c, azar = Lienzo(240, 240), np.random.default_rng(21)
    for k in range(120):
        x, y = azar.integers(0, 240, 2)
        c.punto(int(x), int(y), [METAL[4], METAL[5], METAL[6], METAL[5], CREMA[3]][k % 5])
    for k in range(13):  # destellos en cruz
        x, y = (int(v) for v in azar.integers(6, 234, 2))
        g = 3 if k % 5 == 0 else 2 if k % 2 else 1
        for j in range(1, g + 1):
            c.puntos([(x + j, y), (x - j, y), (x, y + j), (x, y - j)], METAL[[6, 5, 4][j - 1]])
        c.punto(x, y, NARANJA[4] if k % 4 == 0 else CREMA[5])
    return c


RNUBE = [NARANJA[0], NARANJA[1], NARANJA[2], NARANJA[3], NARANJA[4]]


def nube(w, h, bolas, semilla):
    c, azar = Lienzo(w, h), np.random.default_rng(semilla)
    todas = [q for x, y, r in bolas for q in rizos(azar, x, y, r, 5)]
    todas = [(min(max(x, r + 1), w - r - 2), max(y, r + 1), r) for x, y, r in todas]
    vapor(c, todas, RNUBE, tram=0.2, base=h - 2)
    m = c.opaco()
    c.color(m & ~mueve(m, 0, 1) & (c.yy < h * 0.85), NARANJA[5])
    for k in range(0, w, 6):  # base deshilachada en escalones
        c.borra(c.rect(k, h - int(azar.integers(2, 5)), 6, 5))
    m = c.opaco()
    c.color(m & ~mueve(m, 0, -1) & (c.yy > h * 0.6), NARANJA[0])
    return c


def nube_1():
    return nube(96, 34, [(9, 31, 6), (20, 27, 9), (33, 21, 12), (47, 16, 13), (62, 22, 12), (75, 27, 9), (87, 31, 6), (40, 30, 10), (56, 31, 10)], 4)


def nube_2():
    return nube(72, 44, [(9, 40, 7), (20, 34, 10), (29, 23, 12), (40, 15, 12), (49, 26, 12), (57, 36, 9), (65, 41, 6), (36, 38, 11)], 8)


def nube_3():
    return nube(110, 28, [(7, 26, 4), (18, 23, 7), (31, 18, 9), (45, 22, 8), (58, 14, 10), (71, 17, 10), (85, 22, 7), (98, 25, 5), (54, 25, 8)], 6)


# ---------------------------------------------------------------- ciudad de Facatativá
def ciudad():
    c, azar = Lienzo(480, 110), np.random.default_rng(5)
    Q = 8

    def perfil(cols, rampa, teja=None):
        for i, a in enumerate(cols):
            y = 110 - a * Q
            c.color(c.rect(i * Q, y, Q, a * Q), rampa[1])
            izq, der = cols[i - 1], cols[(i + 1) % len(cols)]
            c.color(c.rect(i * Q, y, Q, 2), rampa[2])
            if izq < a:
                c.color(c.rect(i * Q, y, 2, (a - izq) * Q), rampa[2])
            if der < a:
                c.color(c.rect(i * Q + Q - 2, y + 2, 2, (a - der) * Q), rampa[0])
            if teja and (i // 2) % 3 != 1:  # tejados de barro
                c.color(c.rect(i * Q, y, Q, 4), teja[0])
                c.color(c.rect(i * Q, y, Q, 1), teja[1])
                c.color(c.rect(i * Q + 2, y + 1, 1, 3) | c.rect(i * Q + 6, y + 1, 1, 3), rampa[0])

    # plano lejano: cerro en escalones con manchas de monte
    cerro = [round(7.4 + 3.2 * np.sin(i * 2 * np.pi / 60 - 1.2) + 1.4 * np.sin(i * 2 * np.pi / 20)) for i in range(60)]
    perfil(cerro, [BRASA[5], BRASA[6], NARANJA[1]])
    for _ in range(60):
        i = int(azar.integers(0, 60))
        y = 110 - cerro[i] * Q + Q * int(azar.integers(1, 6))
        c.color(c.rect(i * Q, y, Q, Q), BRASA[5])
        c.color(c.rect(i * Q, y + Q - 2, Q, 2), BRASA[7])
    # Piedras del Tunjo: peñas altas en bloques de 4
    for x, y, w, h in ((100, 46, 32, 64), (128, 26, 48, 84), (170, 42, 36, 68), (200, 56, 28, 54)):
        x, w = x // 4 * 4, w // 4 * 4
        roca = c.elip(x + w / 2, y + 26, w / 2, 26) | c.rect(x, y + 26, w, 90)
        m = np.zeros_like(roca)
        for yy in range(y % 4 - 4, 110, 4):
            for xx in range(x, x + w, 4):
                if roca[min(max(yy + 2, 0), 109), xx + 2]:
                    m[max(yy, 0):yy + 4, xx:xx + 4] = True
        c.color(dilata(m, 2), BRASA[4])
        c.color(m, NARANJA[0])
        c.color(m & (c.xx > x + w * 0.62), "#4A2416")
        c.color(m & ~mueve(m, 4, 4), NARANJA[1])
        for k in range(w // 12):  # vetas de la roca
            gx, gy = x + 8 + k * 12, y + 16 + (k * 12) % 20
            c.color((c.rect(gx, gy, 2, 12) | c.rect(gx + 2, gy + 12, 2, 8) | c.rect(gx, gy + 20, 2, 8)) & m, BRASA[4])
            c.color((c.rect(gx - 6, gy + 8, 6, 2) | c.rect(gx - 8, gy + 24, 6, 2)) & m, BRASA[5])
    # plano medio: casas del centro y torre de la iglesia
    medio = [5, 5, 6, 6, 4, 4, 5, 5, 7, 7, 5, 5, 4, 4, 3, 3, 4, 4, 3, 3, 3, 3, 4, 4, 3, 3, 5, 5, 6, 6, 4, 4,
             4, 4, 5, 5, 3, 3, 3, 3, 4, 4, 3, 3, 6, 6, 7, 7, 4, 4, 5, 5, 3, 3, 6, 6, 8, 8, 4, 4]
    r = [BRASA[1], BRASA[3], BRASA[5]]
    iglesia(c, 296, [BRASA[3], BRASA[5], NARANJA[2]])
    perfil(medio, r, [NARANJA[0], NARANJA[2]])
    for i, a in enumerate(medio):  # ventanas encendidas
        for k in range(1, a - 1):
            if azar.random() < 0.4:
                t = [NARANJA[2], ORO[1], NARANJA[3], ORO[2]][int(azar.integers(0, 4))]
                c.color(c.rect(i * Q + 3, 110 - a * Q + k * Q, 3, 4), t)
    for x, a in ((20, 6), (66, 7), (366, 7), (452, 8)):  # antenas de televisión
        y = 110 - a * Q
        c.color(c.rect(x, y - 10, 1, 10) | c.rect(x - 4, y - 10, 8, 1) | c.rect(x - 4, y - 12, 1, 5) | c.rect(x - 2, y - 11, 1, 3)
                | c.rect(x + 3, y - 11, 1, 3), BRASA[7])
    # plano cercano: escalones que se deshacen en el negro
    cerca = [2, 2, 3, 3, 3, 1, 1, 2, 2, 3, 3, 2, 2, 1, 1, 1, 2, 2, 3, 2, 2, 1, 1, 2, 2, 2, 3, 3, 3, 2,
             2, 1, 1, 2, 3, 3, 3, 2, 2, 1, 1, 2, 2, 2, 2, 2, 3, 3, 2, 1, 1, 2, 2, 3, 3, 2, 2, 1, 1, 1]
    perfil(cerca, [NEGRO, BRASA[1], BRASA[4]])
    for i, a in enumerate(cerca):
        c.color(c.rect(i * Q, 110 - max(a - 1, 1) * Q, Q, 110), NEGRO)
    c.color(c.yy > 105, NEGRO)
    return c


def iglesia(c, x, r):
    """Torre con campanario, cúpula y cruz, y la nave con techo a dos aguas."""
    for k in range(8):
        c.color(c.rect(x + 26, 50 + k * 4, 12 + k * 6, 60), r[1])
        c.color(c.rect(x + 32 + k * 6, 50 + k * 4, 6, 2), r[2])
    c.color(c.rect(x + 26, 50, 12, 2), r[2])
    c.color(c.rect(x, 34, 28, 76), r[1])
    c.color(c.rect(x, 34, 3, 76), r[2])
    c.color(c.rect(x + 23, 34, 5, 76), r[0])
    for y in (32, 56, 76):
        c.color(c.rect(x - 2, y, 32, 4), r[0])
        c.color(c.rect(x - 2, y, 32, 2), r[2])
    for dx in (6, 16):  # arcos del campanario
        c.color(c.rect(x + dx, 40, 6, 16) | c.rect(x + dx + 1, 39, 4, 2), BRASA[1])
        c.color(c.rect(x + dx + 1, 44, 4, 4) | c.rect(x + dx + 2, 43, 2, 6), ORO[1])
    for a, w in ((28, 24), (24, 22), (20, 18), (17, 12), (14, 6)):
        c.color(c.rect(x + 14 - w // 2, a, w, 5), r[1])
        c.color(c.rect(x + 14 - w // 2, a, w // 3, 2), r[2])
    c.color(c.rect(x + 13, 3, 2, 11) | c.rect(x + 10, 6, 8, 2), ORO[1])
    c.color(c.elip(x + 13.5, 67, 6), ORO[0])
    c.color(c.elip(x + 13.5, 67, 4.6), ORO[3])
    c.color(c.rect(x + 13, 64, 1, 4) | c.rect(x + 13, 67, 3, 1), NEGRO)


# ---------------------------------------------------------------- plataforma
def plataforma():
    c = Lienzo(160, 64)
    c.color(c.yy >= 0, NEGRO)
    # losas con canto iluminado
    for i in range(4):
        x = i * 40
        c.color(c.rect(x, 0, 40, 9), METAL[6])
        c.color(c.rect(x, 0, 40, 1), NARANJA[5] if i % 2 == 0 else NARANJA[4])
        c.color(c.rect(x, 1, 40, 2), METAL[7])
        c.tonos(c.rect(x, 3, 40, 4), METAL, 6.4 - (c.yy - 3) * 0.3, 0.5)
        c.color(c.rect(x, 7, 40, 2), METAL[5])
        for k in range(8):  # junta inclinada
            c.punto(x + 38 - k // 2, k, NEGRO)
            c.punto((x + 39 - k // 2) % 160, k, CREMA[3] if k < 3 else METAL[7])
        c.color(c.rect(x + 6, 5, 2, 1) | c.rect(x + 30, 5, 2, 1), METAL[3])
    for x, flecha in ((52, 1), (132, -1)):  # flechas incrustadas
        for k in range(4):
            c.color(c.rect(x + flecha * k, 3, 1, 4), NARANJA[2])
    c.color(c.rect(0, 9, 160, 1), NEGRO)
    # canto con dientes
    c.color(c.rect(0, 10, 160, 6), METAL[3])
    c.color(c.rect(0, 10, 160, 1), NARANJA[1])
    c.color(((c.xx % 4) < 2) & (c.yy > 11) & (c.yy < 15), METAL[0])
    c.color(((c.xx % 4) == 2) & (c.yy > 11) & (c.yy < 15), METAL[5])
    c.color(c.rect(0, 16, 160, 2), METAL[1])
    # viga con perfil recortado
    c.color(c.rect(0, 18, 160, 5), METAL[4])
    c.color(c.rect(0, 18, 160, 1), METAL[5])
    for x in (14, 94):
        m = c.poli([(x, 22), (x + 46, 22), (x + 38, 30), (x + 8, 30)])
        c.color(m, METAL[4])
        c.color(m & ~mueve(m, 0, -1), METAL[2])
        c.color(c.rect(x + 14, 21, 18, 5, 1), NEGRO)
        for k in range(4):
            c.color(c.rect(x + 16 + k * 4, 23, 2, 1), [NARANJA[3], ORO[2], NARANJA[1], VERDE[2]][k])
    c.color(c.rect(0, 23, 160, 1) & (c.px[..., 0] == rgb(NEGRO)[0]), METAL[2])
    # pistas de circuito
    pistas = [((0, 40), (10, 40), (18, 32), (40, 32), (48, 40), (60, 40)), ((0, 52), (22, 52), (30, 44), (44, 44)),
              ((108, 48), (118, 38), (146, 38), (148, 40), (159, 40)), ((104, 56), (124, 56), (132, 48), (144, 48), (148, 52), (159, 52)),
              ((20, 63), (20, 58), (34, 58), (40, 52), (60, 52)), ((138, 63), (138, 58), (152, 58), (156, 63))]
    for k, p in enumerate(pistas):
        m = c.linea(p)
        c.color(mueve(m, 0, 1), METAL[2])
        c.color(m, [METAL[5], METAL[4], METAL[5]][k % 3])
    for k, (x, y) in enumerate(((40, 32), (44, 44), (124, 56), (118, 38), (34, 58), (144, 48))):
        c.color(c.rect(x - 2, y - 2, 5, 5, 1), METAL[6])
        c.color(c.rect(x - 1, y - 1, 3, 3), NEGRO)
        c.punto(x, y, NARANJA[4] if k % 2 else NARANJA[2])
    # ventilador en su caja
    c.placa(c.rect(60, 26, 38, 40, 2), METAL, 5, 3, tram=0.2)
    c.color(c.elip(78.5, 44, 15.5), NEGRO)
    c.color(c.elip(78.5, 44, 14.5) & ~c.elip(78.5, 44, 13), METAL[6])
    for k in range(5):
        a = k * 2 * np.pi / 5
        p = [(78.5 + np.cos(a + t) * rr, 44 + np.sin(a + t) * rr) for t, rr in ((0, 3), (-0.1, 12), (0.55, 12), (0.8, 4))]
        m = c.poli(p) & c.elip(78.5, 44, 12)
        c.color(m, METAL[5])
        c.color(m & ~mueve(m, 0, 1), METAL[7])
    c.color(c.elip(78.5, 44, 4), NARANJA[1])
    c.color(c.elip(78, 43.5, 2.6), NARANJA[3])
    c.puntos([(62, 28), (95, 28), (62, 61), (95, 61)], METAL[7])
    # se apaga hacia abajo
    c.funde(np.clip((c.yy - 34) / 30, 0, 1) ** 1.4 * 4)
    c.color(c.yy > 61, NEGRO)
    return c


# ---------------------------------------------------------------- acción: explosión, disparo y nave
def explosion():
    cuadros, azar = [], np.random.default_rng(3)
    ang = azar.uniform(0, 2 * np.pi, 16)
    for k in range(5):
        c = Lienzo(48, 48)
        R = (7, 14, 17, 18, 18)[k]
        hueco = (0, 0, 0, 8, 13)[k]
        d = np.hypot(c.xx - 23.5, c.yy - 23.5)
        a = np.arctan2(c.yy - 23.5, c.xx - 23.5)
        borde = 1 + 0.09 * np.sin(a * 5 + k * 2) + 0.08 * np.sin(a * 9 - k) + 0.07 * np.sin(a * 14 + k)
        f = d / (R * borde)
        f = np.maximum(f[::2, ::2], 0).repeat(2, 0).repeat(2, 1)  # bloques de 2 px: más arcade
        rampa = [NARANJA[0], NARANJA[2], NARANJA[3], ORO[2], ORO[3], CREMA[5]]
        tono = (1 - f) * (9 if k < 2 else 7 if k == 2 else 5) + (0.6 if k < 3 else 0)
        c.tonos(f < 1, rampa, tono, 0.3)
        if hueco:  # se abre por dentro y queda humo
            dentro = (d[::2, ::2] / (hueco * (1 + 0.07 * np.sin(a[::2, ::2] * 3 + 1) + 0.14 * np.sin(a[::2, ::2] * 7)))).repeat(2, 0).repeat(2, 1) < 1
            c.borra(dentro)
            if k == 4:
                c.borra(c.yy >= 0)
                for j in range(7):  # bocanadas de humo
                    t, q = j * 0.9, 13 + j % 3 * 2
                    x, y, rr = 23.5 + np.cos(t) * q, 23.5 + np.sin(t) * q, 2.2 + j % 3 * 1.2
                    humo = c.elip(x, y, rr + 0.8)[::2, ::2].repeat(2, 0).repeat(2, 1)
                    c.color(humo, METAL[4] if j % 2 else METAL[5])
                    c.color(humo & ~mueve(humo, 0, 2), METAL[6])
                c.borra((c.xx // 2 * 5 + c.yy // 2 * 3) % 7 < 2)
        for j, t in enumerate(ang):  # chispas
            q = (5, 14, 18, 21, 22)[k] + (j % 4) * (0.5 + k * 0.4) - 2
            x, y = 23.5 + np.cos(t) * q, 23.5 + np.sin(t) * q
            if 1 <= x < 46 and 1 <= y < 46 and (k < 4 or j % 2):
                n = 2 if k < 3 or j % 3 == 0 else 1
                c.color(c.rect(int(x) // 2 * 2, int(y) // 2 * 2, n, n), [ORO[2], NARANJA[4], NARANJA[3]][j % 3] if k < 4 else NARANJA[2])
        cuadros.append(c)
    return fila(cuadros)


def disparo():
    c = Lienzo(12, 8)
    c.letras(0, 0, ["............", "......aab...", "..r.aabbbbb.", "r.aabbcwwwb.", ".r.abbcwwwwb", "..r.aabbbbb.", "......aab...", "............"],
             {"r": NARANJA[1], "a": NARANJA[2], "b": NARANJA[4], "c": NARANJA[5], "w": CREMA[5]})
    return c


def nave():
    """Cartucho volador original: aletas, cabina, turbina y pantalla con la máscara."""
    c = Lienzo(76, 46)
    # llama
    c.tonos(c.poli([(0, 25), (11, 19), (11, 31)]), NARANJA, 1 + c.xx / 4)
    c.color(c.poli([(5, 25), (11, 22), (11, 28)]), ORO[3])
    # turbina
    c.placa(c.poli([(10, 18), (17, 15), (17, 35), (10, 32)]), METAL, 6, 3)
    c.color(c.rect(12, 18, 1, 14), NARANJA[2])
    # aleta superior y bajos
    c.placa(c.poli([(18, 13), (14, 2), (22, 2), (34, 13)]), NARANJA, 3, 1, (2, 1, -1, -1))
    c.placa(c.poli([(24, 36), (14, 43), (24, 43), (44, 36)]), NARANJA, 2, 1, (1, 1, -1, -1))
    # cuerpo de cartucho
    cu = c.poli([(16, 12), (58, 12), (62, 15), (62, 34), (58, 37), (16, 37)])
    c.placa(cu, CREMA, 4, 2, (1, 1, -1, -2), tram=0.4)
    for k in range(4):  # estrías de agarre
        c.color(c.rect(19 + k * 3, 15, 1, 19), CREMA[1])
        c.color(c.rect(20 + k * 3, 15, 1, 19), CREMA[5])
    # etiqueta con la máscara
    c.color(c.rect(33, 15, 21, 18, 1), NEGRO)
    c.tonos(c.rect(34, 16, 19, 16, 1), NARANJA, 3.6 - (c.yy - 16) / 7, 0.4)
    c.letras(36, 17, ["n.............n", "nn...........nn", ".nnn..nnn..nnn.", ".nnnnnnonnnnnn.", "..nnnnnonnnnn..", "..nnnnnonnnnn..",
                      "..noonnnnnoon..", "..nnooonooonn..", "...nnnnnnnnn...", "...nnwnnnwnn...", "....nwooowwn...", ".....nnnnn.....", "......nnn......"],
             {"n": NEGRO, "o": NARANJA[4], "w": CREMA[5]})
    # morro con cañón y cabina
    c.placa(c.poli([(60, 17), (69, 20), (72, 25), (69, 31), (60, 33)]), METAL, 6, 3, (1, 1, -1, -2))
    c.color(c.rect(70, 24, 6, 4), NEGRO)
    c.color(c.rect(70, 25, 5, 1), METAL[7])
    c.color(c.rect(62, 25, 5, 2), NARANJA[4])
    c.placa(c.poli([(40, 12), (44, 5), (54, 5), (59, 12)]), MORADO, 3, 2, (1, 1, -1, -1))
    c.puntos([(46, 7), (47, 7), (45, 8), (46, 8), (45, 9)], CREMA[5])
    c.color(c.rect(38, 11, 23, 2), NEGRO)
    c.color(c.rect(39, 12, 21, 1), NARANJA[4])
    # contactos dorados abajo
    for k in range(6):
        c.color(c.rect(45 + k * 2, 37, 1, 3), ORO[2])
        c.color(c.rect(46 + k * 2, 37, 1, 3), ORO[0])
    c.color(c.rect(44, 40, 13, 1), NEGRO)
    c.contorno()
    return c


# ---------------------------------------------------------------- gente
CABEZAS = {
    "nino": ["....ccccccc....", "...cCCCcccdc...", "..cCCCccccddc..", "..cCCcnnncddd..", "..cccccccccdd..", ".CCCCCCCCCCCcc.",
             ".ddddddddddddd.", "..hkkkkkkkksh..", "..hkwokkkwosh..", "..kkwokkkwosk..", "...klkkkkkss...", "...kkkmmmkks...",
             "....skkkkss....", "......sss......"],
    "chica": ["...fffffffff...", "..fhhHHHhhhhf..", ".fhhHHHHhhhhhf.", ".hhHHHhhhhhhhh.", ".hhHhhhkhhhhhh.", "aahhkkkkkhkkhaa",
              "aahkwokkkwoshaa", "aahkwokkkwoshaa", ".hhkkkkkkkkshh.", ".hhklkkkkklshh.", ".hhkkkmmmkkshh.", ".hh.skkkkss.hh.",
              ".hh...sss...hh.", "..h.........h.."],
    "abuelo": ["....HHHHHHh....", "...HHHHHhhhhh..", "..HHHlkkkkhhhh.", "..HlllkkkkkkhH.", "..HllkkkkkkksH.", "..HHHkkkkkHHsh.",
               "..nnnnnknnnnnn.", "..knwonknwonsk.", "..knnnnknnnnsk.", "..skkkkkkkkkss.", "...kHHHkHHhks..", "...kkkmmmkks...",
               "....skkkkss....", "......sss......"],
    "afro": ["...hhhhhhhhh...", "..hhHhhHhhhhh..", ".hhHHhhhHhhhhh.", "hhHhhHhhhhhhhhh", "hHHhhhhhHhhhhhh", "hhhhkkkkkkkhhhh",
             "hhhkkkkkkkkkhhh", "hhhkwokkkwoshhh", ".hhkwokkkwoshh.", ".hakkkkkkkksah.", "..hkkkkkkkssh..", "...kkkmmmkks...",
             "....skkkkss....", "......sss......"],
    "gamer": ["...fffffffff...", "..fHHHHhhhhhf..", ".fHHHhhhhhhhhf.", ".fHhhhHhhhhhhf.", ".hHhhHhhhhhhhh.", "aahhkhkkhkkhhaa",
              "aahkkkkkkkkshaa", "aakkwokkkwoskaa", "aakkwokkkwoskaa", ".akkkkkkkkkssa.", "...klkkkkkss...", "...kkkmmmkks...",
              "....skkkkss....", "......sss......"],
    # perfil mirando a la derecha, con audífonos
    "perfil": ["...ffff......", "..hffhhhh....", ".hhHffhhhhh..", "hhHHHfhhhhhh.", "hHHHhfhhhhhh.", "hhhaaaahkkkh.", "hhaAAAakkkwo.",
               "hhaAAAakkkwok", "hhaAAAakkkkkk", ".haaaaakkkkk.", "..h.skkkkmmk.", "....sskkkkk..", "....sssss...."],
    # gorra hacia delante, mirando a la derecha
    "gorra": ["...cccccc....", "..cCCCcccc...", ".cCCCcccccc..", ".cCCccccccc..", ".cccccccccccc", "hhhhddddddddd", "hhHhkkkkkkwo.",
              "hhHhkkkkkkwok", ".hhskkkkkkkkk", "..hskkkkkkkk.", "....skkkkmmk.", "....sskkkkk..", "....sssss...."],
}
PELO = {"negro": ("#272220", "#4A3B34"), "cafe": ("#3B2018", "#6B3A26"), "cano": ("#94776A", "#D2C7BE"), "vino": ("#4A1A16", "#8A3018")}


def cabeza(c, x, y, tipo, piel, pelo="negro", gorra=NARANJA[1:5], feliz=False, oreja=NARANJA):
    p, (h, hh) = PIEL[piel], PELO[pelo]
    cols = {"k": p[2], "s": p[1], "l": p[3], "m": p[0], "o": NEGRO, "w": CREMA[5], "n": NEGRO, "h": h, "H": hh, "f": METAL[6],
            "a": oreja[2], "A": oreja[3], "c": gorra[1], "C": gorra[2], "d": gorra[0]}
    filas = CABEZAS[tipo]
    c.letras(x, y, filas, cols)
    if feliz:  # boca abierta
        for j, f in enumerate(filas):
            if "mmm" in f:
                i = f.index("mmm")
                c.puntos([(x + i, y + j), (x + i + 1, y + j), (x + i + 2, y + j)], CREMA[5])
                c.puntos([(x + i, y + j + 1), (x + i + 1, y + j + 1), (x + i + 2, y + j + 1)], NARANJA[1])


def vol(c, m, rampa, cont=True, medio=None):
    """Parte del cuerpo: tono medio, luz arriba/izquierda y sombra a la derecha."""
    k = len(rampa) // 2 if medio is None else medio
    if cont:
        c.color(dilata(m) & ~m, NEGRO)
    c.color(m, rampa[k])
    c.color(m & ~mueve(m, -1, 0), rampa[max(k - 1, 0)])
    c.color(m & ~mueve(m, 0, -1), rampa[max(k - 1, 0)])
    c.color(m & (~mueve(m, 1, 0) | ~mueve(m, 0, 1)), rampa[min(k + 1, len(rampa) - 1)])


def trazo(c, pts, g):
    """Extremidad: línea gruesa con puntas redondeadas."""
    m = np.zeros((c.h, c.w), bool)
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        n = int(max(abs(x1 - x0), abs(y1 - y0), 1) * 2)
        for t in np.arange(n + 1) / n:
            m |= np.hypot(c.xx - (x0 + (x1 - x0) * t), c.yy - (y0 + (y1 - y0) * t)) <= g / 2
    return m


def jugador(tipo, piel, pelo, ropa, pant, zapato, pierna=9, detalle=None, gorra=NARANJA[1:5]):
    """Cuatro cuadros: reposo, respira, brazos arriba y salto."""
    cuadros = []
    for k in range(4):
        c = Lienzo(28, 38)
        pies = 36 - (4 if k == 3 else 0)
        cad = pies - pierna + (1 if k == 2 else 0)
        top = cad - 10 + (1 if k == 1 else 0)
        for s in (-1, 1):  # piernas y tenis
            x = 13 + s * 3
            xf = x + s * (2 if k == 3 else 1 if k == 2 else 0)
            vol(c, trazo(c, [(x, cad), (xf, pies - 2)], 4), pant)
            vol(c, c.rect(xf - 2 - (s < 0), pies - 2, 6, 3, 1) | c.rect(xf - 2 - (s < 0), pies - 1, 6, 2), zapato)
            c.color(c.rect(xf - 2 - (s < 0), pies, 6, 1), CREMA[5])
        arriba = k >= 2
        if not arriba:
            for s in (-1, 1):
                b = trazo(c, [(13 + s * 6, top + 3), (13 + s * 8, top + 9)], 3.4)
                vol(c, b, ropa)
                vol(c, c.rect(13 + s * 8 - 1, top + 9, 3, 3), PIEL[piel])
        vol(c, c.rect(7, top, 13, 10, 2) | c.rect(8, top + 5, 11, 6), ropa)
        if detalle:
            detalle(c, top, k)
        if arriba:
            for s in (-1, 1):
                alto = top - (9 if k == 3 else 7)
                vol(c, trazo(c, [(13 + s * 6, top + 2), (13 + s * 10, top - 1), (13 + s * 10, alto + 3)], 3.4), ropa)
                vol(c, c.rect(13 + s * 10 - 1, alto, 3, 4), PIEL[piel])
        cab = Lienzo(28, 38)
        cabeza(cab, 6, top - 12, tipo, piel, pelo, gorra, arriba)
        m = cab.opaco()
        c.color(dilata(m) & ~m, NEGRO)
        c.px[m] = cab.px[m]
        c.contorno()
        cuadros.append(c)
    return fila(cuadros)


AZUL = ["#1D1917", "#35303A", "#4E4756", "#6D6577"]  # denim apagado


def jugador_1():
    def det(c, t, k):  # buzo con la máscara
        c.letras(11, t + 3, ["a...a", "aaaaa", "a.a.a", ".aaa."], {"a": CREMA[5]})
        c.color(c.rect(9, t + 8, 9, 1), NARANJA[1])
    return jugador("nino", "clara", "cafe", NARANJA[1:5], AZUL, [METAL[4], CREMA[2], CREMA[4]], 7, det, MORADO[1:5])


def jugador_2():
    def det(c, t, k):  # chaqueta abierta y bubble tea
        c.color(c.rect(11, t + 1, 5, 10), CREMA[4])
        c.color(c.rect(11, t + 1, 1, 10) | c.rect(15, t + 1, 1, 10), MORADO[1])
        c.color(c.rect(12, t + 4, 3, 2), NARANJA[3])
        if k < 2:
            c.color(c.rect(20, t + 4, 6, 8), NEGRO)
            c.color(c.rect(21, t + 5, 4, 6), "#D9A878")
            c.color(c.rect(21, t + 5, 1, 6), CREMA[5])
            c.puntos([(21, t + 10), (23, t + 10), (24, t + 9), (22, t + 9)], "#3B2018")
            c.color(c.rect(20, t + 4, 6, 1), CREMA[5])
            c.color(c.rect(23, t, 1, 4), NARANJA[3])
            c.color(c.rect(19, t + 8, 2, 2), PIEL["media"][2])
    return jugador("chica", "media", "vino", MORADO[1:4], [METAL[1], METAL[3], METAL[4], METAL[5]], NARANJA[1:4], 9, det)


def jugador_3():
    def det(c, t, k):  # ruana de la sabana
        r = c.poli([(9, t), (17, t), (23, t + 9), (21, t + 12), (5, t + 12), (3, t + 9)]) if k < 2 else \
            c.poli([(8, t), (18, t), (21, t + 10), (19, t + 12), (7, t + 12), (5, t + 10)])
        vol(c, r, ["#4A3B34", "#94776A", "#C2AE9F", "#D2C7BE"], medio=2)
        for y, col in ((8, NARANJA[1]), (10, "#4A3B34")):
            c.color(erosiona(r) & (c.yy == t + y), col)
        c.color(c.rect(13, t + 2, 1, 10), "#94776A")
        c.letras(11, t, ["aaaaa", ".aaa.", "..a.."], {"a": METAL[3]})
        for x in range(6, 21, 2):
            if r[min(t + 12, 37), x]:
                c.punto(x, t + 13, "#94776A")
    return jugador("abuelo", "clara", "cano", ["#272220", "#4A3B34", "#6B5348"], [METAL[2], METAL[4], METAL[5]], ["#3B2018", "#6B3A26", "#8A5233"], 8, det)


def jugador_4():
    def det(c, t, k):  # camiseta de torneo
        c.color(c.rect(7, t + 8, 12, 1), NARANJA[2])
        c.letras(12, t + 2, ["nn.", ".n.", ".n.", ".n.", "nnn"], {"n": NEGRO})
        c.color(c.rect(11, t, 5, 1), PIEL["oscura"][2])
    return jugador("afro", "oscura", "cafe", ORO, AZUL, [CREMA[1], CREMA[3], CREMA[5]], 9, det)


# ---------------------------------------------------------------- muebles
def pantalla(c, x, y, w, h, escena, f=0):
    """Pantalla encendida con un juego inventado."""
    m = c.rect(x, y, w, h)
    if escena == "carrera":
        c.tonos(m, MORADO, 1 + 2.2 * (c.yy - y) / (h * 0.45), 0.5)
        hz = y + int(h * 0.45)
        c.color(c.elip(x + w * 0.62, hz, h * 0.26) & m & (c.yy < hz), ORO[2])
        suelo = m & (c.yy >= hz)
        c.color(suelo, NARANJA[0])
        c.color(suelo & ((c.yy - hz + f) % 4 < 2), NARANJA[1])
        med = (c.yy - hz + 1) * w * 0.5 / (h * 0.55)
        cx = x + w / 2 - 0.5
        c.color(suelo & (np.abs(c.xx - cx) < med + 1), CREMA[4])
        c.color(suelo & (np.abs(c.xx - cx) < med), METAL[3])
        c.color(suelo & (np.abs(c.xx - cx) < 1) & ((c.yy + f) % 4 < 2), CREMA[5])
    elif escena == "naves":
        c.color(m, BRASA[1])
        for k in range(w * h // 40):
            c.punto(x + (k * 7 + 3) % w, y + (k * 11 + f * 2) % h, METAL[6])
        for j in range(2):
            for i in range(max(w // 6, 2)):
                if x + 2 + i * 6 + 3 < x + w:
                    c.letras(x + 2 + i * 6 + f, y + 2 + j * 5, ["a.a", "aaa", ".a."], {"a": [VERDE[2], NARANJA[4]][j]})
        c.letras(x + w // 2 - 2, y + h - 4, ["..b..", ".bbb.", "bbbbb"], {"b": CREMA[5]})
        c.color(c.rect(x + w // 2, y + h - 10 - f * 2, 1, 3) & m, ORO[3])
    elif escena == "pelea":
        c.tonos(m, NARANJA, 4 - (c.yy - y) * 3.4 / h, 0.5)
        c.color(m & (c.yy >= y + h - 3), METAL[2])
        c.color(c.rect(x + 1, y + 1, w // 2 - 2, 2), VERDE[2])
        c.color(c.rect(x + w // 2 + 1, y + 1, w // 2 - 3, 2), ORO[2])
        for dx, col in ((w * 0.3, NEGRO), (w * 0.66, MORADO[2])):
            q = int(x + dx)
            c.color((c.rect(q - 1, y + h - 13, 3, 3) | c.rect(q - 2, y + h - 10, 5, 4) | c.rect(q - 3, y + h - 6, 2, 4)
                     | c.rect(q + 2, y + h - 6, 2, 4)) & m, col)
        c.color(c.rect(int(x + w * 0.3) + 2, y + h - 9, 4 + f, 2) & m, NEGRO)


def cabina():
    cuadros = []
    for f in (0, 1):
        c = Lienzo(46, 78)
        # costado en perspectiva
        c.placa(c.poli([(34, 2), (43, 5), (43, 22), (39, 27), (39, 40), (44, 46), (44, 75), (34, 76)]), METAL, 4, 2)
        c.color(c.linea([(41, 7), (41, 21), (37, 27), (37, 42), (42, 48), (42, 73)]), NARANJA[1])
        # cuerpo
        c.placa(c.rect(2, 2, 34, 75, 1), METAL, 5, 3, (1, 2, -1, -1), tram=0.2)
        # marquesina
        c.color(c.rect(2, 2, 34, 13), NEGRO)
        c.tonos(c.rect(4, 4, 30, 10, 1), NARANJA, (4.6 if f else 3.8) - np.abs(c.xx - 18.5) / 9, 0.3)
        c.letras(9, 6, ["n.n.nnn.nnn.nn.", "n.n.n.n..n..n.n", "n.n.n.n..n..n.n", "n.n.n.n..n..n.n", ".n..nnn.nnn.nn."], {"n": NEGRO})
        # pantalla
        c.color(c.poli([(4, 17), (34, 17), (32, 42), (6, 42)]), NEGRO)
        c.color(c.rect(7, 19, 24, 21, 1), MORADO[3])
        pantalla(c, 8, 20, 22, 19, "naves", f)
        c.puntos([(8, 20), (29, 20), (8, 38), (29, 38)], NEGRO)
        c.puntos([(10, 21), (9, 22), (11, 21), (9, 23)], CREMA[4])
        # panel de mandos que sobresale
        c.placa(c.poli([(3, 43), (34, 43), (38, 51), (0, 51)]), METAL, 7, 6, (0, 0, -1, -2), tram=0.2)
        c.color(c.rect(0, 51, 39, 4), NEGRO)
        c.color(c.rect(1, 51, 37, 2), NARANJA[3])
        c.color(c.rect(1, 53, 37, 1), NARANJA[1])
        c.color(c.rect(9, 41, 2, 6), CREMA[4])
        c.color(c.elip(9.5, 39, 3.6), NEGRO)
        c.bulto(c.elip(9.5, 39, 2.8), NARANJA, 2, 1, 5)
        for k, (x, y) in enumerate(((18, 45), (23, 45), (28, 45), (19, 48), (24, 48), (29, 48))):
            c.color(c.rect(x, y, 3, 2), NEGRO)
            c.color(c.rect(x, y, 3, 1), [NARANJA[4], ORO[2], VERDE[2]][(k + f) % 3])
        # puerta de monedas
        c.placa(c.rect(9, 57, 20, 17, 1), METAL, 4, 3, (2, 1, -1, -2))
        for x in (12, 21):
            c.color(c.rect(x, 60, 5, 6), NEGRO)
            c.color(c.rect(x + 1, 61, 3, 4), NARANJA[4] if f else NARANJA[3])
            c.color(c.rect(x + 2, 62, 1, 2), NEGRO)
        c.color(c.rect(14, 69, 10, 3), NEGRO)
        c.color(c.rect(3, 75, 33, 2), NEGRO)
        cuadros.append(c.apoya())
    return fila(cuadros)


def asiento_gamer(c, x, y, w, h, rampa=METAL):
    """Respaldo de silla gamer visto de frente."""
    m = c.poli([(x + 4, y), (x + w - 5, y), (x + w - 1, y + 8), (x + w - 3, y + h), (x + 2, y + h), (x, y + 8)])
    c.color(dilata(m) & ~m, NEGRO)
    c.placa(m, rampa, 5, 3, (2, 1, -1, -1), tram=0.2)
    for a in (x + 4, x + w - 6):
        c.color(c.rect(a, y + 3, 2, h - 4), NARANJA[3])
        c.color(c.rect(a + 1, y + 3, 1, h - 4), NARANJA[1])


def maquina():
    """La máquina Void: altar de monitores, cables al techo y un jugador en su silla."""
    c = Simetrico(170, 160)
    # cables que suben y se pierden
    rutas = [(((14, 46), (14, 30), (22, 22), (22, 0)), 3), (((26, 50), (26, 36), (44, 18), (44, 0)), 3), (((34, 54), (34, 44), (60, 18), (76, 18), (80, 14), (80, 0)), 2),
             (((44, 60), (52, 52), (52, 44), (66, 30), (84, 30)), 3), (((50, 70), (62, 70), (72, 60), (72, 44), (84, 44)), 2), (((4, 40), (4, 14), (8, 10), (8, 0)), 2)]
    for pts, g in rutas:
        m = c.SL(pts, g)
        c.color(dilata(m), NEGRO)
        c.color(m, METAL[5])
        c.color(m & ~mueve(m, 0, 1) | m & ~mueve(m, 1, 0), METAL[7 if g == 3 else 6])
    for u, y, t in ((22, 10, 3), (44, 8, 4), (80, 8, 2), (72, 52, 3)):  # pulsos de energía
        c.color(c.SR(u - 1, y, 3, 4), NARANJA[t])
        c.color(c.SR(u - 1, y, 3, 1), NARANJA[5])
    # columnas traseras
    esp = c.S([(0, 40), (34, 40), (46, 52), (56, 64), (60, 100), (58, 159), (0, 159)])
    c.placa(esp, METAL, 4, 3, tram=0)
    filo(c, esp & (c.yy < 68), 3, 2)
    for i in range(4):  # rejilla de calor
        c.color(c.SL([(38 + i * 3, 52 + i * 3), (38 + i * 3, 68)]), NEGRO)
        c.color(c.SL([(39 + i * 3, 53 + i * 3), (39 + i * 3, 68)]), METAL[6])
    # monitor grande de arriba con la máscara
    c.color(c.SR(0, 33, 30, 5, 1), NEGRO)
    c.placa(c.SR(4, 34, 18, 6, 1), METAL, 6, 5)
    caja = c.rect(51, 38, 68, 36, 2)
    c.color(dilata(caja), NEGRO)
    c.placa(caja, METAL, 6, 4, tram=0.2)
    filo(c, caja & (c.yy < 42), 4, 3)
    c.color(c.SR(0, 42, 29, 26, 1) | c.SR(0, 42, 28, 26), NEGRO)
    p = c.SR(0, 43, 28, 24)
    c.tonos(p, NARANJA, 2.4 - np.hypot((c.xx - 84.5) / 1.3, c.yy - 55) / 11, 0.6)
    c.color(p & (c.yy % 3 == 0) & (c.by < 0.3), NEGRO)
    cara = ["o.................o", "oo...............oo", ".oo.............oo.", ".ooo...ooooo...ooo.", "..oooooooooooooooo.", "..ooooooonoooooooo.",
            "..oooooonnnooooooo.", "..oooooonnnooooooo.", "..onnoooonoooonnoo.", "..onnnnoonoonnnnoo.", "..oonnnnooonnnnooo.", "...oonnnooonnnooo..",
            "...ooooooooooooo...", "....ooooooooooo....", "....owonnnnnowo....", ".....wwnnnnnww.....", "......ooooooo......", "........ooo........"]
    cara = [f[:9] + f[9] + f[:9][::-1] for f in cara]  # espejo exacto
    c.letras(75, 46, cara, {"o": NARANJA[4], "n": "#2E1A14", "w": CREMA[5]})
    for i in range(3):
        c.color(c.SR(14 + i * 5, 70, 3, 2), [VERDE[2], NARANJA[3], METAL[2]][i])
    c.color(c.SR(1, 70, 10, 2), METAL[1])
    # monitores medianos inclinados a los lados
    for s in (0, 1):
        x = 18 if s == 0 else 114
        q = [(x, 70), (x + 37, 76), (x + 37, 104), (x, 102)]
        if s:
            q = [(169 - a, b) for a, b in [(18, 70), (55, 76), (55, 104), (18, 102)]]
        m = c.poli(q)
        c.color(dilata(m), NEGRO)
        c.placa(m, METAL, 6, 5, tram=0)
        filo(c, m & (c.yy < 80), 4, 3)
        v = erosiona(m, 4)
        t = Lienzo(170, 160)
        pantalla(t, x - 1, 72, 40, 32, "carrera" if s == 0 else "pelea")
        c.px[v] = t.px[v]
        c.color(v & ~erosiona(v), NEGRO)
        c.color(c.linea([(x + 6, 80), (x + 10, 76)]) & v, CREMA[5])
    # racks de abajo con luces y rejillas
    c.color(c.SR(25, 105, 38, 55), NEGRO)
    c.placa(c.SR(26, 106, 36, 53, 2), METAL, 5, 4, tram=0.2)
    c.color(c.SR(28, 106, 32, 1), NARANJA[3])
    for i in range(4):
        y = 110 + i * 12
        c.placa(c.SR(29, y, 30, 10, 1), METAL, 6, 5, (1, 1, -1, -2), tram=0)
        if i % 2:
            for k in range(5):
                c.color(c.SR(34 + k * 4, y + 3, 2, 4), NEGRO)
        else:
            c.color(c.SR(32, y + 3, 18, 4), NEGRO)
            for k in range(5):
                c.color(c.SR(33 + k * 3, y + 4, 2, 2), [NARANJA[4], NARANJA[2], VERDE[2], NARANJA[0], ORO[2]][(k + i) % 5])
        c.color(c.SR(54, y + 4, 2, 2), NARANJA[3])
    # cables colgando de los lados
    for pts in (((62, 92), (70, 100), (71, 124), (64, 134)), ((60, 84), (78, 92), (80, 130), (74, 150), (64, 152))):
        m = c.SL(curva(pts, 6))
        c.color(dilata(m) & ~c.opaco(), NEGRO)
        c.color(m, METAL[6])
    # hueco central iluminado
    c.color(c.SR(0, 78, 28, 82, 2) | c.SR(0, 78, 26, 82), NEGRO)
    h = c.SR(0, 80, 25, 80)
    c.tonos(h, MORADO, 2.6 - np.hypot((c.xx - 84.5) / 1.1, (c.yy - 98) / 1.4) / 11, 0.7)
    # silla
    asiento_gamer(c, 67, 86, 36, 52)
    c.placa(c.rect(74, 89, 22, 7, 2), METAL, 3, 2, (2, 1, -1, -1))
    c.color(c.rect(79, 92, 12, 1), NARANJA[4])
    for s in (-1, 1):  # apoyabrazos
        c.placa(c.rect(84 + s * 21 - 4, 121, 9, 5, 1), METAL, 6, 5)
        c.color(c.rect(84 + s * 21 - 1, 126, 4, 12), METAL[2])
    c.placa(c.rect(64, 136, 42, 8, 2), METAL, 5, 3)
    # jugador sentado con control
    pant = AZUL
    for s in (-1, 1):
        x = 84 + s * 7
        vol(c, trazo(c, [(x, 136), (x + s * 3, 140), (x + s * 3, 152)], 7.5), pant)
        z = c.rect(x + s * 3 - 5 + (s > 0), 151, 10, 6, 2) | c.rect(x + s * 3 - 5 + (s > 0), 154, 10, 3)
        vol(c, z, NARANJA[1:5])
        c.color(z & (c.yy == 156), CREMA[5])
    vol(c, c.rect(74, 115, 21, 22, 4), [METAL[2], METAL[4], METAL[5], METAL[6]])
    c.color(c.rect(84, 117, 1, 18), METAL[2])
    c.color(c.rect(75, 121, 19, 2), NARANJA[3])
    for s in (-1, 1):
        vol(c, trazo(c, [(84 + s * 10, 119), (84 + s * 14, 128), (84 + s * 7, 131)], 5.2), [METAL[2], METAL[4], METAL[5], METAL[6]])
    vol(c, c.rect(76, 127, 17, 7, 2), CREMA[1:5])
    c.color(c.rect(79, 129, 1, 3) | c.rect(78, 130, 3, 1), NEGRO)
    c.puntos([(88, 129), (90, 131)], NARANJA[3])
    for x in (74, 91):
        vol(c, c.rect(x, 128, 4, 5, 1), PIEL["media"])
    cab = Lienzo(170, 160)
    cabeza(cab, 77, 101, "gamer", "media", "cafe", feliz=True)
    m = cab.opaco()
    c.color(dilata(m) & ~m, NEGRO)
    c.px[m] = cab.px[m]
    # los cables se apagan al salir del cuadro
    c.funde(np.maximum(np.clip((14 - c.yy) / 3.4, 0, 4), np.clip((np.abs(c.xx - 84.5) - 70) / 3.6, 0, 4) * (c.yy < 60)))
    return c


def simulador():
    """Puesto de carreras de perfil: butaca, volante, pedales y pantalla."""
    c = Lienzo(112, 78)
    # estructura de tubo
    for pts in (((6, 73), (104, 73)), ((44, 72), (62, 46)), ((62, 46), (72, 46)), ((14, 72), (22, 60)), ((94, 72), (94, 50))):
        m = c.linea(pts, 3)
        c.color(dilata(m), NEGRO)
        c.color(m, METAL[6])
        c.color(m & ~mueve(m, 0, 1), NARANJA[4])
    # pantalla curva en perspectiva
    p = c.poli([(78, 14), (106, 5), (108, 8), (108, 54), (106, 56), (78, 48)])
    c.color(dilata(p), NEGRO)
    c.placa(p, METAL, 6, 4, tram=0.2)
    v = c.poli([(81, 17), (104, 10), (104, 51), (81, 45)])
    t = Lienzo(112, 78)
    pantalla(t, 80, 8, 27, 46, "carrera")
    c.px[v] = t.px[v]
    c.color(v & ~erosiona(v), NEGRO)
    c.color(c.linea([(84, 24), (90, 18)]), CREMA[5])
    c.color(c.poli([(106, 8), (108, 10), (108, 52), (106, 54)]), METAL[3])
    # butaca de competición
    b = c.poli([(8, 14), (18, 12), (22, 20), (24, 46), (48, 50), (56, 55), (54, 64), (20, 64), (12, 56), (7, 24)])
    c.color(dilata(b), NEGRO)
    c.placa(b, NARANJA, 2.6, 1, (2, 1, -1, -1), tram=0.3)
    i = c.poli([(13, 20), (18, 20), (21, 49), (46, 53), (50, 57), (22, 58), (16, 50)])
    c.color(i, METAL[2])
    c.color(i & ~mueve(i, 1, 0), METAL[4])
    vol(c, c.rect(14, 18, 6, 10, 1), [METAL[3], METAL[5], METAL[6]])
    c.color(c.rect(15, 22, 3, 2), NARANJA[4])
    c.color(c.linea([(22, 61), (50, 61)]), NARANJA[5])
    # piloto: piernas, tronco
    pant = AZUL
    vol(c, trazo(c, [(28, 52), (50, 49), (64, 62), (70, 66)], 8), pant)
    z = c.poli([(66, 62), (72, 60), (80, 64), (80, 69), (66, 69)])
    vol(c, z, CREMA[1:6])
    c.color(c.poli([(80, 60), (83, 59), (86, 70), (82, 71)]), METAL[7])  # pedal
    buzo = [METAL[4], CREMA[2], CREMA[3], CREMA[5]]
    vol(c, c.poli([(20, 31), (30, 29), (37, 33), (38, 52), (22, 53)]), buzo)
    c.color(c.linea([(24, 33), (36, 48)], 2), NARANJA[2])  # cinturón
    # volante
    vo = c.elip(58, 41, 4.4, 10.5)
    c.color(dilata(vo), NEGRO)
    c.color(vo, METAL[7])
    c.color(c.elip(58, 41, 2.6, 8), NEGRO)
    c.color(c.rect(56, 40, 5, 3), NARANJA[3])
    c.color(c.linea([(60, 42), (70, 46)], 3), METAL[6])
    vol(c, trazo(c, [(31, 35), (40, 46), (54, 38)], 6), buzo)
    vol(c, c.rect(53, 35, 6, 6, 2), PIEL["clara"])
    cab = Lienzo(112, 78)
    cabeza(cab, 23, 17, "perfil", "clara", "negro")
    m = cab.opaco()
    c.color(dilata(m) & ~m, NEGRO)
    c.px[m] = cab.px[m]
    return c.apoya()


def sofa():
    """Dos amigos con control en el sofá, frente al televisor."""
    c = Lienzo(112, 62)
    tela = [METAL[1], METAL[3], METAL[4], METAL[5], MORADO[3]]
    # respaldo y brazos
    vol(c, c.rect(3, 22, 70, 30, 4), tela, medio=2)
    c.color(c.rect(37, 25, 1, 18), tela[0])
    c.color(c.rect(7, 22, 62, 1), tela[4])
    vol(c, c.rect(5, 41, 66, 12, 2), tela, medio=3)
    c.color(c.rect(37, 42, 1, 10), tela[0])
    for x in (4, 69):
        c.color(c.rect(x, 54, 4, 6), METAL[6])
    amigos = ((13, "gorra", "clara", "cafe", NARANJA[1:5], ORO), (43, "perfil", "oscura", "negro", [METAL[4], CREMA[2], CREMA[4], CREMA[5]], MORADO[1:5]))
    for x, tipo, piel, pelo, ropa, gorra in amigos:
        vol(c, trazo(c, [(x + 5, 42), (x + 17, 43), (x + 19, 54)], 6.5), AZUL)
        vol(c, c.rect(x + 16, 54, 10, 5, 2) | c.rect(x + 16, 56, 10, 3), [CREMA[1], CREMA[3], CREMA[5]])
        vol(c, c.rect(x - 1, 27, 12, 17, 3), ropa)
        vol(c, trazo(c, [(x + 4, 31), (x + 9, 38), (x + 16, 36)], 4.4), ropa)
        vol(c, c.rect(x + 16, 32, 8, 6, 1), CREMA[2:6] if x < 30 else METAL[4:8])
        c.puntos([(x + 21, 33), (x + 22, 35)], NARANJA[3])
        vol(c, c.rect(x + 15, 35, 4, 3), PIEL[piel])
        cab = Lienzo(112, 62)
        cabeza(cab, x - 1, 14, tipo, piel, pelo, gorra)
        m = cab.opaco()
        c.color(dilata(m) & ~m, NEGRO)
        c.px[m] = cab.px[m]
    vol(c, c.rect(0, 33, 8, 22, 3), tela, medio=3)
    vol(c, c.rect(69, 33, 8, 22, 3), tela, medio=2)
    # televisor en perspectiva sobre un mueble con la consola
    c.placa(c.poli([(84, 44), (110, 42), (110, 60), (84, 60)]), METAL, 6, 4, tram=0.2)
    c.color(c.rect(88, 48, 14, 5), NEGRO)
    c.color(c.rect(89, 49, 12, 3), CREMA[3])
    c.color(c.rect(90, 50, 2, 1), VERDE[2])
    c.color(c.rect(92, 38, 8, 6), NEGRO)
    c.color(c.rect(94, 38, 4, 5), METAL[5])
    p = c.poli([(83, 12), (109, 4), (110, 6), (110, 42), (83, 38)])
    c.color(dilata(p), NEGRO)
    c.placa(p, METAL, 7, 5, tram=0)
    v = c.poli([(85, 14), (107, 7), (107, 39), (85, 36)])
    t = Lienzo(112, 62)
    pantalla(t, 85, 8, 23, 31, "pelea")
    c.px[v] = t.px[v]
    c.color(c.linea([(87, 21), (93, 15)]), CREMA[5])
    return c.apoya()


def pcgamer():
    """Escritorio con monitor, torre de luces, teclado y bubble tea."""
    c = Lienzo(72, 64)
    # patas y tablero
    for x in (5, 62):
        c.placa(c.rect(x, 46, 5, 17), METAL, 5, 3)
    c.color(c.rect(10, 50, 52, 2), METAL[3])
    # monitor
    c.placa(c.rect(22, 33, 6, 8), METAL, 5, 4)
    c.placa(c.rect(15, 38, 20, 4, 1), METAL, 6, 5)
    c.placa(c.rect(2, 4, 46, 31, 2), METAL, 6, 4, tram=0)
    c.color(c.rect(4, 6, 42, 26), NEGRO)
    pantalla(c, 5, 7, 40, 24, "carrera")
    for x, y, w in ((7, 9, 10), (7, 12, 6)):  # marcador
        c.color(c.rect(x, y, w, 2), CREMA[5] if w == 10 else NARANJA[4])
    c.letras(20, 24, ["..rrrrrr..", ".rrnnnnrr.", "rrrrrrrrrr", "roorrrroor", "nn......nn"], {"r": NARANJA[3], "n": NEGRO, "o": ORO[3]})
    c.puntos([(38, 9), (39, 9), (37, 10), (38, 10), (36, 11)], CREMA[5])
    # torre con ventana y aros de luz
    c.placa(c.rect(50, 10, 20, 32, 1), METAL, 6, 4, tram=0.2)
    c.color(c.rect(53, 13, 14, 26, 1), NEGRO)
    for y, r in ((19, NARANJA), (32, MORADO[1:] + [CREMA[5]])):
        c.color(c.elip(59.5, y, 5.6), r[2])
        c.color(c.elip(59.5, y, 4.6), r[3])
        c.color(c.elip(59.5, y, 3.6), NEGRO)
        c.color((c.rect(59, y - 3, 2, 7) | c.rect(56, y, 8, 1)), METAL[5])
        c.color(c.rect(59, y, 2, 1), r[4])
    c.color(c.rect(54, 25, 12, 1), NARANJA[4])
    # tablero del escritorio
    c.placa(c.rect(0, 42, 72, 6, 1), METAL, 7, 5, (0, 0, -1, -2), tram=0)
    c.color(c.rect(1, 43, 70, 1), NARANJA[4])
    c.color(c.rect(3, 48, 66, 1), NARANJA[1])
    # teclado, ratón y bebida
    c.color(c.rect(8, 37, 28, 6, 1), NEGRO)
    for j in range(2):
        for i in range(8):
            c.color(c.rect(10 + i * 3, 38 + j * 2, 2, 1), [NARANJA[4], ORO[2], VERDE[2], MORADO[4]][(i // 2 + j) % 4])
    c.color(c.rect(38, 39, 5, 4, 1), NEGRO)
    c.color(c.rect(39, 40, 3, 2), CREMA[4])
    c.color(c.rect(43, 31, 8, 12, 1), NEGRO)
    c.color(c.rect(44, 33, 6, 9), "#C98A5E")
    c.color(c.rect(44, 33, 1, 9), CREMA[5])
    c.color(c.rect(43, 32, 8, 1), CREMA[5])
    c.color(c.rect(47, 26, 1, 6), NARANJA[3])
    c.puntos([(45, 41), (47, 41), (49, 41), (46, 39), (48, 39)], "#3B2018")
    return c.apoya()


PIEZAS = {
    "jefe": (jefe, 1), "jefe-ojos": (jefe_ojos, 2), "cielo": (cielo, 1), "estrellas": (estrellas, 1),
    "nube-1": (nube_1, 1), "nube-2": (nube_2, 1), "nube-3": (nube_3, 1), "ciudad": (ciudad, 1),
    "plataforma": (plataforma, 1), "explosion": (explosion, 5), "disparo": (disparo, 1), "nave": (nave, 1),
    "cabina": (cabina, 2), "jugador-1": (jugador_1, 4), "jugador-2": (jugador_2, 4), "jugador-3": (jugador_3, 4),
    "jugador-4": (jugador_4, 4), "maquina": (maquina, 1), "simulador": (simulador, 1), "sofa": (sofa, 1),
    "pcgamer": (pcgamer, 1),
}


def hoja_contacto(imagenes, ruta, ancho=720, escala=4):
    """Todas las piezas juntas, ampliadas por enteros sobre el negro de la página."""
    x = y = alto = 0
    sitio = []
    for im in imagenes:
        if x and x + im.width > ancho:
            x, y, alto = 0, y + alto + 6, 0
        sitio.append((x, y))
        x, alto = x + im.width + 6, max(alto, im.height)
    hoja = Image.new("RGB", (ancho, y + alto), NEGRO)
    for im, q in zip(imagenes, sitio):
        hoja.paste(im, q, im)
    hoja.resize((hoja.width * escala, hoja.height * escala), Image.Resampling.NEAREST).save(ruta)


def main():
    SALIDA.mkdir(parents=True, exist_ok=True)
    imagenes = []
    for nombre, (f, n) in PIEZAS.items():
        im = f().imagen()
        imagenes.append(im)
        ruta = SALIDA / f"{nombre}.webp"
        im.save(ruta, lossless=True, quality=100, method=6)
        print(f"{nombre}.webp | {im.width // n}x{im.height} | {n} | {ruta.stat().st_size / 1024:.1f} KB")
    if len(sys.argv) > 1:
        hoja_contacto(imagenes, Path(sys.argv[1]) / "escena-contacto-x4.png")


if __name__ == "__main__":
    main()
