-- RELOJ CHECADOR → ENTRADA/SALIDA por WhatsApp + ubicación en vivo
-- (plan .kilo/plans/1797646543822-reloj-checador-entrada-salida-ubicacion.md).
--
-- Queda UN solo método de registro sin códigos: el trabajador comparte su
-- UBICACIÓN EN TIEMPO REAL y escribe ENTRADA o SALIDA por WhatsApp; el
-- servidor registra en el punto activo con coordenadas más cercano dentro
-- de su radio (geocerca bloqueante). El QR se RETIRA del panel: tabla
-- `reloj_tokens`, su poda y todo su flujo (pantalla, emisión, lector y la
-- ruta de Pro que registraba por QR).
--
-- Aditiva/retirante e IDEMPOTENTE, AL FINAL de la cadena: DESPUÉS de
-- apply-reloj-pro.mjs y ANTES de scripts/verify-tenant-rls.mjs. Sin
-- CASCADE: `reloj_registros.token` NO tiene FK, así que el historial con
-- sus filas `qr` históricas (token guardado) no se toca.
--
-- SE CONSERVA:
--   reloj_registros — TODAS las filas con su evidencia legible (metodo,
--     nivel, distancia_m, radio_aplicado_m, precision_m, altitud_m, ip_*,
--     anomalias, selfie_sha256, hash/hash_anterior); los CHECK históricos
--     de metodo (qr/ubicacion/manual/kiosco), nivel y la coherencia
--     `(metodo='qr') = (token IS NOT NULL)` quedan intactos: ninguna fila
--     histórica pierde forma. Gana la columna `tipo` (entrada/salida, NULL
--     en históricos, manuales y registros de Pro).
--   La cadena de integridad sin cambios de canon (tipo NO entra al hash).
--   reloj_puntos_acceso tal cual (la exigencia de coordenadas vive en el
--     dominio; aquí solo se DESACTIVAN los activos sin coordenadas).
--
-- SE RETIRA:
--   reloj_tokens y su función de poda (podar_reloj_tokens).

-- ------------------------------------------------- columna tipo ------------
ALTER TABLE reloj_registros ADD COLUMN IF NOT EXISTS tipo text;

ALTER TABLE reloj_registros DROP CONSTRAINT IF EXISTS reloj_registros_tipo_chk;
ALTER TABLE reloj_registros
  ADD CONSTRAINT reloj_registros_tipo_chk
  CHECK (tipo IS NULL OR tipo IN ('entrada', 'salida'));

-- Apoyo al listado/filtro por tipo (el dedupe del último registro del
-- teléfono ya tiene `reloj_registros_tenant_phone_idx`).
CREATE INDEX IF NOT EXISTS reloj_registros_tenant_tipo_idx
  ON reloj_registros (tenant_id, tipo, registrado_at DESC);

-- ------------------------------------- puntos activos sin coordenadas ------
-- Sin QR ya no hay vía de registro para un punto sin coordenadas: los
-- activos que no las tengan quedan INACTIVOS (visibles con aviso
-- «Falta ubicación»).
UPDATE reloj_puntos_acceso
   SET activo = false,
       updated_at = now()
 WHERE activo
   AND (lat IS NULL OR lng IS NULL);

-- --------------------------------------------- retiro del QR (tokens) ------
DROP TABLE IF EXISTS reloj_tokens;

DROP FUNCTION IF EXISTS podar_reloj_tokens();
