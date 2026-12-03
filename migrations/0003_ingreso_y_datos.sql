-- Pase VOID — ingreso con iniciales + PIN y protección de datos (ver docs/pase-void.md).
-- Las iniciales no llevan índice único: una base vieja podría tenerlas repetidas. La API no
-- deja repetirlas y el panel avisa para corregirlas; mientras tanto nadie queda sin ingreso.

-- Aparatos conocidos: donde alguien del equipo ya entró bien. Solo se guarda el SHA-256 de la cookie.
CREATE TABLE staff_devices (
  token_hash TEXT NOT NULL,
  staff_id   INTEGER NOT NULL REFERENCES staff(id),
  last_at    TEXT NOT NULL,
  PRIMARY KEY (token_hash, staff_id)
);

-- Cada intento guarda desde qué clase de aparato llegó ('propio', 'equipo' o 'nuevo'), el
-- aparato y las iniciales que se escribieron: cada clase tiene sus propios límites.
ALTER TABLE login_attempts ADD COLUMN kind TEXT NOT NULL DEFAULT 'nuevo';
ALTER TABLE login_attempts ADD COLUMN device TEXT;
ALTER TABLE login_attempts ADD COLUMN account TEXT;

-- Autorización de datos (de menores, la da el acudiente): cuándo y quién la registró.
-- NULL = jugador registrado antes de pedirla; el panel avisa.
ALTER TABLE players ADD COLUMN consent_at TEXT;
ALTER TABLE players ADD COLUMN consent_by INTEGER REFERENCES staff(id);

-- Datos borrados: la fila queda sin nombre, teléfono ni Instagram para conservar los conteos.
ALTER TABLE players ADD COLUMN deleted_at TEXT;
ALTER TABLE players ADD COLUMN deleted_by INTEGER REFERENCES staff(id);
