-- Pase VOID + Historia de Instagram — esquema inicial.
-- Contrato completo en docs/pase-void.md. Fechas de visita en YYYY-MM-DD (hora de Bogotá);
-- marcas de tiempo (*_at) en ISO 8601 UTC. cards.expires_at es una fecha YYYY-MM-DD inclusive.

-- Empleados. El PIN nunca se guarda: solo su hash PBKDF2-SHA256 y la sal.
CREATE TABLE staff (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  initials   TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('admin', 'cajero')),
  pin_hash   TEXT NOT NULL,
  pin_salt   TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- Sesiones del panel. Solo se guarda el SHA-256 del token de la cookie.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id   INTEGER NOT NULL REFERENCES staff(id),
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_staff ON sessions(staff_id);

-- Intentos fallidos de PIN, para el bloqueo de 5 fallos / 15 minutos por IP.
CREATE TABLE login_attempts (
  ip TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX idx_login_attempts_ip_at ON login_attempts(ip, at);

-- Jugadores. code = 'V-0001' (número de tarjeta/bono), se asigna al crear.
-- phone = '57' + 10 dígitos. ig en minúsculas sin @; NULL para menores.
CREATE TABLE players (
  id         INTEGER PRIMARY KEY,
  code       TEXT UNIQUE,
  name       TEXT NOT NULL,
  phone      TEXT UNIQUE,
  ig         TEXT UNIQUE,
  is_minor   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES staff(id)
);
CREATE INDEX idx_players_phone ON players(phone);
CREATE INDEX idx_players_ig ON players(ig);

-- Tarjetas de 5 sellos. seq = tarjeta n.º 1, 2, 3… del jugador.
CREATE TABLE cards (
  id           INTEGER PRIMARY KEY,
  player_id    INTEGER NOT NULL REFERENCES players(id),
  seq          INTEGER NOT NULL,
  issued_at    TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  completed_at TEXT,
  issued_by    INTEGER REFERENCES staff(id),
  UNIQUE (player_id, seq)
);

-- Sellos. Nunca se borran: anular = marcar voided_at con motivo y quién.
CREATE TABLE stamps (
  id          INTEGER PRIMARY KEY,
  card_id     INTEGER NOT NULL REFERENCES cards(id),
  player_id   INTEGER NOT NULL REFERENCES players(id),
  kind        TEXT NOT NULL CHECK (kind IN ('horas', 'comida')),
  visit_date  TEXT NOT NULL,
  staff_id    INTEGER NOT NULL REFERENCES staff(id),
  created_at  TEXT NOT NULL,
  voided_at   TEXT,
  void_reason TEXT,
  voided_by   INTEGER REFERENCES staff(id)
);
CREATE INDEX idx_stamps_player_date ON stamps(player_id, visit_date);
CREATE INDEX idx_stamps_card ON stamps(card_id);

-- Canjes de premios (3 o 5). Un premio de cada nivel por tarjeta.
CREATE TABLE redemptions (
  id         INTEGER PRIMARY KEY,
  card_id    INTEGER NOT NULL REFERENCES cards(id),
  player_id  INTEGER NOT NULL REFERENCES players(id),
  tier       INTEGER NOT NULL CHECK (tier IN (3, 5)),
  visit_date TEXT NOT NULL,
  staff_id   INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL,
  UNIQUE (card_id, tier)
);
CREATE INDEX idx_redemptions_player_date ON redemptions(player_id, visit_date);

-- Historias de Instagram. player_id puede ser NULL si la cuenta no es jugador registrado.
-- ig NULL para menores (se identifican por player_id). expires_on = último día para usar la hora.
CREATE TABLE stories (
  id          INTEGER PRIMARY KEY,
  player_id   INTEGER REFERENCES players(id),
  ig          TEXT,
  week_start  TEXT NOT NULL,
  visit_date  TEXT NOT NULL,
  station     TEXT NOT NULL,
  with_drink  INTEGER NOT NULL DEFAULT 0,
  first_visit INTEGER NOT NULL DEFAULT 0,
  expires_on  TEXT NOT NULL,
  used_at     TEXT,
  used_by     INTEGER REFERENCES staff(id),
  staff_id    INTEGER NOT NULL REFERENCES staff(id),
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_stories_ig_week ON stories(ig, week_start);
CREATE INDEX idx_stories_player_week ON stories(player_id, week_start);
CREATE INDEX idx_stories_station_created ON stories(station, created_at);
CREATE INDEX idx_stories_visit_date ON stories(visit_date);
