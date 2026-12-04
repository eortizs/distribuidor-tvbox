-- Pago con TARJETA (Mercado Pago Checkout Pro) en la nota digital del
-- módulo Pedidos (payment_orders.origin='nota'): segundo riel de pago en el
-- chat del pagador. Columnas propias del carril de tarjeta — NUNCA se toca
-- `mp_payment_id` (es la reserva de DEPÓSITOS: índice único parcial +
-- reserva cruzada `isMpDepositClaimed`) ni los CHECK de `origin`/`status`,
-- y NO hay tabla nueva (sin RLS que registrar).
--
--   card_preference_id / card_init_point / card_expires_at: la preferencia
--     de Checkout Pro creada con el TOKEN DEL VENDEDOR (init_point entregado
--     al pagador; expira en PEDIDOS_TARJETA_VIGENCIA_HORAS, default 24 h).
--   card_requested_at: primera emisión del enlace (COALESCE: el reenvío
--     idempotente no la mueve).
--   card_payment_id / card_paid_at / card_payment_method: el pago de MP que
--     confirmó la orden, leído de la API con el token del vendedor (el
--     cuerpo de la notificación no es fuente de verdad). Índice único
--     parcial: un pago con tarjeta confirma UNA sola orden (idempotencia
--     ante reintentos del webhook de MP).

ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS card_preference_id text;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS card_init_point text;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS card_expires_at timestamptz;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS card_requested_at timestamptz;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS card_payment_id text;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS card_paid_at timestamptz;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS card_payment_method text;

CREATE UNIQUE INDEX IF NOT EXISTS payment_orders_card_payment_uidx
  ON payment_orders (card_payment_id)
  WHERE card_payment_id IS NOT NULL;
