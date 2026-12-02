-- Pase VOID — reglas atómicas y límites de uso (ver docs/pase-void.md, "Concurrencia").
-- Las reglas de sellos, canjes e historias se validan dentro del mismo INSERT
-- (INSERT ... SELECT ... WHERE) en api/db.js; esto agrega lo que esas sentencias
-- necesitan y un respaldo en la base para la regla de 1 historia por semana.

-- Clave canónica de la estación (solo letras y dígitos, en mayúsculas) para la regla
-- de 1 premio por estación cada 4 horas: "PS5-1", "PS5 1" y "PS51" son la misma.
ALTER TABLE stories ADD COLUMN station_key TEXT;
UPDATE stories
   SET station_key = UPPER(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
         station, ' ', ''), '-', ''), '_', ''), '.', ''), '/', ''), '#', ''), ':', ''))
 WHERE station_key IS NULL;
CREATE INDEX idx_stories_station_key_created ON stories(station_key, created_at);

-- Respaldo de la regla "1 historia por semana por cuenta": la cuenta es el Instagram
-- o, para menores (sin Instagram), el jugador.
CREATE UNIQUE INDEX ux_stories_cuenta_semana ON stories(COALESCE(ig, 'p' || player_id), week_start);

-- Límite de uso por balde (consulta pública por red, cambios de PIN por admin).
CREATE TABLE rate_hits (
  bucket TEXT NOT NULL,
  at     TEXT NOT NULL
);
CREATE INDEX idx_rate_hits_bucket_at ON rate_hits(bucket, at);
CREATE INDEX idx_rate_hits_at ON rate_hits(at);
