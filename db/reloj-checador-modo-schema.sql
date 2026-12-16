-- RELOJ CHECADOR: MODO DE VALIDACIÓN CONFIGURABLE (plan
-- .kilo/plans/1797398928291-reloj-checador-modo-validacion.md).
--
-- Aditiva e idempotente, AL FINAL de la cadena (después de
-- apply-reloj-checador-geocerca.mjs, antes de verify-tenant-rls.mjs).
-- Sin tablas nuevas (TABLES del canario no cambia).
--
--   reloj_puntos_acceso.modo_validacion — «doble» (QR + ubicación en vivo,
--     comportamiento actual) o «simple» (cualquiera de los dos). Los puntos
--     existentes y los nuevos nacen en «doble»: desplegar no debilita nada.
--   Sin CHECK de coordenadas↔modo en BD: los puntos viejos sin coordenadas
--     siguen en «doble» y bloqueados (fail-closed actual); la regla «doble
--     exige coordenadas» se aplica en la app (validarPuntoInput /
--     actualizarModoDeTodos).

ALTER TABLE reloj_puntos_acceso
  ADD COLUMN IF NOT EXISTS modo_validacion text NOT NULL DEFAULT 'doble';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'reloj_puntos_modo_chk'
       AND conrelid = 'reloj_puntos_acceso'::regclass
  ) THEN
    ALTER TABLE reloj_puntos_acceso
      ADD CONSTRAINT reloj_puntos_modo_chk
      CHECK (modo_validacion IN ('doble', 'simple'));
  END IF;
END $$;
