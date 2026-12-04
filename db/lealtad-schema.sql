-- Plan de LEALTAD (captación por WhatsApp tras pago de Pedidos): UNA fila
-- por (tenant, teléfono). La invitación nace SOLO cuando una nota digital
-- quedó `paid` y el pagador recibió su ticket (`entregarTicketCompraAlPagador`);
-- la respuesta del pagador (`1`/`2`/`baja`/`stop`) es el consentimiento.
--
--   status: invited → active (aceptó) | declined (rechazó, NUNCA más se
--     re-invita) | unsubscribed (BAJA/STOP desde invited o active).
--   name: nombre de perfil de WhatsApp aprendido al responder (el primero
--     no vacío gana; dato informativo, jamás interviene en decisiones).
--   invitation_order_id: la nota que invitó. ON DELETE SET NULL a propósito:
--     el dueño ya barrió payment_orders una vez (28/nov) y una FK dura
--     bloquearía esas limpiezas.
--   answer_text: el texto EXACTO recibido (trazabilidad ARCO); consent_at
--     = answered_at cuando status='active'.
--   SIN DELETE ni grant de DELETE (patrón wa_contacts): la baja es un cambio
--     de estado; una cancelación ARCO se atiende a mano con el rol dueño.

CREATE TABLE IF NOT EXISTS loyalty_members (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone                text NOT NULL,
  owner_user_id        uuid REFERENCES users(id),
  status               text NOT NULL DEFAULT 'invited'
                       CHECK (status IN ('invited','active','declined','unsubscribed')),
  name                 text CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 80),
  invitation_order_id  uuid REFERENCES payment_orders(id) ON DELETE SET NULL,
  invitation_version   text NOT NULL,
  invited_at           timestamptz NOT NULL DEFAULT now(),
  answered_at          timestamptz,
  answer_text          text,
  consent_at           timestamptz,
  unsubscribed_at      timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT loyalty_members_tenant_phone_key UNIQUE (tenant_id, phone)
);

CREATE INDEX IF NOT EXISTS loyalty_members_tenant_status_idx
  ON loyalty_members (tenant_id, status);

CREATE INDEX IF NOT EXISTS loyalty_members_tenant_invited_idx
  ON loyalty_members (tenant_id, invited_at DESC);

DROP TRIGGER IF EXISTS set_tenant_id ON loyalty_members;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON loyalty_members
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE loyalty_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON loyalty_members;
CREATE POLICY tenant_isolation ON loyalty_members
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON loyalty_members TO speilink_app;
-- El ACL por default del esquema da ALL: sin este REVOKE el rol de la app
-- podría borrar filas (la baja es UPDATE; la cancelación ARCO va a mano con
-- el rol dueño). Mismo patrón que articulos / payment_qr_requests.
REVOKE DELETE ON loyalty_members FROM speilink_app;
