-- Bajas del canal WhatsApp (opt-out con la palabra CANCELAR): una fila por
-- tenant y teléfono. `active = false` = el propietario la reactivó (la baja
-- se conserva como historial; jamás se borra). Los envíos encolados del
-- tenant a un teléfono con baja activa se suprimen en el dispatcher.

CREATE TABLE IF NOT EXISTS wa_opt_outs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone           text NOT NULL,
  active          boolean NOT NULL DEFAULT true,
  opted_out_at    timestamptz NOT NULL DEFAULT now(),
  reactivated_at  timestamptz,
  reactivated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wa_opt_outs_tenant_phone_key UNIQUE (tenant_id, phone)
);

CREATE INDEX IF NOT EXISTS wa_opt_outs_tenant_active_idx
  ON wa_opt_outs (tenant_id, active, opted_out_at DESC);

DROP TRIGGER IF EXISTS set_tenant_id ON wa_opt_outs;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON wa_opt_outs
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();

ALTER TABLE wa_opt_outs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON wa_opt_outs;
CREATE POLICY tenant_isolation ON wa_opt_outs
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

GRANT SELECT, INSERT, UPDATE ON wa_opt_outs TO speilink_app;
REVOKE DELETE ON wa_opt_outs FROM speilink_app;
