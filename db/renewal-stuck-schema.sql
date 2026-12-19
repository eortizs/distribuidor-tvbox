-- Renovaciones ATASCADAS: aviso al administrador cuando una orden cobrada
-- (`mp_orders.status = 'paid'`) no llega a un estado terminal.
--
-- Caso real (orden c4ef2ec1, 9-dic-2026): el panel de licencias devolvió un
-- 502 a mitad de la compra y dejó la Idempotency-Key «en curso» para siempre.
-- El scheduler reintentó cada 30 s (48 intentos) sin avisar a nadie: el
-- comprador ya pagó y la renovación nunca se aplicó. El fallo terminal
-- (`renewal_failed`) ya avisaba; el limbo `paid`, no.
--
-- `renewal_stuck_alerted_at`: último aviso de atasco enviado al admin para la
-- orden. Es la deduplicación del detector (un aviso por episodio + un reaviso
-- cada 24 h mientras siga atascada: src/lib/renewal-stuck.ts) y la marca que
-- pone la orden en sondeo lento (cada 10 min en vez de 30 s) mientras siga
-- `paid`. NULL = sin aviso. No se limpia al resolverse: la orden deja de ser
-- `paid` y el detector ya no la considera.
--
-- Kind nuevo de la campana `renewal_stuck` (solo admins): patrón idempotente
-- del repo — se suelta el CHECK previo y se vuelve a crear con el SUPERSET
-- COMPLETO de kinds vigentes. Si faltara un kind ya escrito en la tabla, el
-- ADD CONSTRAINT de una re-ejecución fallaría con 23514 y rompería la cadena
-- de despliegue: alertas-schema.sql, client-renewal-schema.sql y
-- payment-orders-schema.sql recrean el mismo CHECK y llevan esta misma lista
-- (al agregar un kind nuevo, actualizarla en los CINCO archivos que lo
-- recrean; reloj-checador-blindado-schema.sql es el ÚLTIMO de la cadena).

ALTER TABLE mp_orders
  ADD COLUMN IF NOT EXISTS renewal_stuck_alerted_at timestamptz;

DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
    ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
      CHECK (kind IN (
        'renewal_success', 'renewal_failed', 'transfer_rejected',
        'alert_hit', 'reminder', 'client_renewal_notice', 'payment_order',
        'renewal_stuck', 'reloj_alerta'
      ));
  END IF;
END $$;
