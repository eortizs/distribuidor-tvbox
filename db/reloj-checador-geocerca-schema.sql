-- RELOJ CHECADOR: DOBLE FACTOR QR + GEOCERCA (plan
-- .kilo/plans/1797393844937-reloj-checador-geocerca-doble-factor.md).
--
-- Aditiva e idempotente, AL FINAL de la cadena (después de
-- apply-reloj-checador.mjs, antes de verify-tenant-rls.mjs). Sin tablas
-- nuevas: las tres tablas del reloj ya están en TABLES del canario.
--
--   reloj_puntos_acceso.radio_m — radio de la geocerca del punto
--     (default 150, entre 10 y 5000). Los puntos existentes SIN coordenadas
--     siguen con lat/lng NULL y DEJAN DE REGISTRAR (fail-closed) hasta que
--     el dueño configure su ubicación; `emitirToken` y `registrarPorQr` lo
--     rechazan con `punto_sin_coordenadas`.
--   reloj_registros — evidencia del doble factor:
--     distancia_m / radio_aplicado_m (geocerca evaluada al registrar),
--     motivo_manual (obligatorio SOLO en metodo='manual', 1–200) y
--     registrado_por (el propietario que registró a mano). El CHECK de
--     `metodo` se recrea con ('qr','ubicacion','manual') y el nuevo
--     `(metodo = 'manual') = (motivo_manual IS NOT NULL)` cierra la
--     coherencia motivo↔método; el CHECK existente
--     `(metodo = 'qr') = (token IS NOT NULL)` se conserva (manual lleva
--     token NULL).

ALTER TABLE reloj_puntos_acceso
  ADD COLUMN IF NOT EXISTS radio_m integer NOT NULL DEFAULT 150;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'reloj_puntos_radio_chk'
       AND conrelid = 'reloj_puntos_acceso'::regclass
  ) THEN
    ALTER TABLE reloj_puntos_acceso
      ADD CONSTRAINT reloj_puntos_radio_chk CHECK (radio_m BETWEEN 10 AND 5000);
  END IF;
END $$;

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS distancia_m integer
    CHECK (distancia_m IS NULL OR distancia_m >= 0);

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS radio_aplicado_m integer
    CHECK (radio_aplicado_m IS NULL OR radio_aplicado_m >= 0);

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS motivo_manual text;

ALTER TABLE reloj_registros
  ADD COLUMN IF NOT EXISTS registrado_por uuid REFERENCES users(id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'reloj_registros_motivo_manual_chk'
       AND conrelid = 'reloj_registros'::regclass
  ) THEN
    ALTER TABLE reloj_registros
      ADD CONSTRAINT reloj_registros_motivo_manual_chk
      CHECK (motivo_manual IS NULL OR char_length(btrim(motivo_manual)) BETWEEN 1 AND 200);
  END IF;
END $$;

-- Recreación del CHECK de valores de `metodo` con el SUPERSET de 3. La
-- tabla nació con un CHECK sin nombre (Postgres lo llama
-- reloj_registros_metodo_check) con solo ('qr','ubicacion'): se localiza por
-- su definición y se suelta ANTES de crear el nombrado, o 'manual' sería
-- rechazado por el viejo. `reloj_registros_metodo_token_chk`
-- (`(metodo = 'qr') = (token IS NOT NULL)`) y
-- `reloj_registros_motivo_manual_chk` también contienen «metodo»/«qr» en su
-- definición: se excluyen POR NOMBRE para no soltarlos.
DO $$
DECLARE
  viejo text;
BEGIN
  SELECT c.conname INTO viejo
    FROM pg_constraint c
   WHERE c.conrelid = 'reloj_registros'::regclass
     AND c.contype = 'c'
     AND c.conname <> 'reloj_registros_metodo_valores_chk'
     AND c.conname <> 'reloj_registros_metodo_token_chk'
     AND c.conname <> 'reloj_registros_motivo_manual_chk'
     AND pg_get_constraintdef(c.oid) LIKE '%metodo%'
     AND pg_get_constraintdef(c.oid) LIKE '%qr%'
   LIMIT 1;
  IF viejo IS NOT NULL THEN
    EXECUTE format('ALTER TABLE reloj_registros DROP CONSTRAINT %I', viejo);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'reloj_registros_metodo_valores_chk'
       AND conrelid = 'reloj_registros'::regclass
  ) THEN
    ALTER TABLE reloj_registros
      ADD CONSTRAINT reloj_registros_metodo_valores_chk
      CHECK (metodo IN ('qr', 'ubicacion', 'manual'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'reloj_registros_manual_motivo_chk'
       AND conrelid = 'reloj_registros'::regclass
  ) THEN
    ALTER TABLE reloj_registros
      ADD CONSTRAINT reloj_registros_manual_motivo_chk
      CHECK ((metodo = 'manual') = (motivo_manual IS NOT NULL));
  END IF;
END $$;
