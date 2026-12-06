-- RECOMPENSAS (puntos + catálogo de canje): programa de lealtad del negocio
-- ligado al módulo Pedidos (notas digitales). Cumple la promesa publicada
-- del Plan de Lealtad («pronto te enviaremos... cómo funcionan los puntos»).
--
--   recompensas_config: UNA fila por tenant; SIN fila = programa APAGADO
--     (no se acredita nada y no hay retroactividad al encenderlo).
--   recompensas_exclusiones: artículos que NO acumulan (todos acumulan por
--     defecto; el borrado ES la operación de quitar la excepción).
--   recompensas_catalogo: UNA recompensa por artículo (UNIQUE tenant+articulo),
--     con UN modo de disponibilidad (indefinida/inventario/fecha). El estado
--     (agotado, vencido, pausado) SE CALCULA en el servidor, nunca se guarda.
--   recompensas_monedero: balance por teléfono canónico (derivado del ledger).
--   recompensas_movimientos: ledger APÉNDICE-SOLO (REVOKE UPDATE/DELETE),
--     con CHECK de balance (saldo_despues = saldo_antes + delta + signo por
--     kind) y FK al monedero: la bitácora no puede quedar torcida. Igual
--     patrón que inventory_movements.
--
--   order_id ON DELETE SET NULL a propósito (patrón loyalty_members): el
--     dueño ya barrió payment_orders una vez y una FK dura bloquearía esas
--     limpiezas. El índice único parcial `(order_id) WHERE kind='abono'` es
--     la idempotencia del abono: UNA orden = UN abono, para siempre.
--
--   Todos los presupuestos numéricos son espejo de los CHECK.

CREATE TABLE IF NOT EXISTS recompensas_config (
  tenant_id     uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  activo        boolean NOT NULL DEFAULT false,
  mxn_por_punto numeric(10,2) NOT NULL DEFAULT 10
                CHECK (mxn_por_punto >= 1 AND mxn_por_punto <= 10000),
  version       bigint NOT NULL DEFAULT 1,
  updated_by    uuid REFERENCES users(id),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recompensas_exclusiones (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  articulo_id uuid NOT NULL REFERENCES articulos(id) ON DELETE CASCADE,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, articulo_id)
);

CREATE TABLE IF NOT EXISTS recompensas_catalogo (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  articulo_id    uuid NOT NULL REFERENCES articulos(id),
  puntos         integer NOT NULL CHECK (puntos >= 1 AND puntos <= 1000000),
  disponibilidad text NOT NULL DEFAULT 'indefinida'
                 CHECK (disponibilidad IN ('indefinida','inventario','fecha')),
  desde          date,
  hasta          date,
  activa         boolean NOT NULL DEFAULT true,
  version        bigint NOT NULL DEFAULT 1,
  created_by     uuid REFERENCES users(id),
  updated_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recompensas_catalogo_tenant_articulo_key UNIQUE (tenant_id, articulo_id),
  CONSTRAINT recompensas_catalogo_fechas_chk CHECK (
    (disponibilidad = 'fecha' AND desde IS NOT NULL AND hasta IS NOT NULL AND desde <= hasta)
    OR (disponibilidad <> 'fecha' AND desde IS NULL AND hasta IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS recompensas_monedero (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone      text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  puntos     integer NOT NULL DEFAULT 0
             CHECK (puntos >= 0 AND puntos <= 1000000000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recompensas_monedero_tenant_phone_key UNIQUE (tenant_id, phone)
);

CREATE TABLE IF NOT EXISTS recompensas_movimientos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone             text NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('abono','canje','ajuste')),
  delta             integer NOT NULL CHECK (delta <> 0),
  saldo_antes       integer NOT NULL CHECK (saldo_antes >= 0),
  saldo_despues     integer NOT NULL
                    CHECK (saldo_despues >= 0 AND saldo_despues <= 1000000000),
  order_id          uuid REFERENCES payment_orders(id) ON DELETE SET NULL,
  recompensa_id     uuid REFERENCES recompensas_catalogo(id) ON DELETE SET NULL,
  recompensa_nombre text,
  puntos_costo      integer,
  motivo            text
                    CHECK (motivo IS NULL OR (char_length(motivo) BETWEEN 1 AND 200 AND motivo = btrim(motivo))),
  created_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recompensas_movimientos_balance_chk CHECK (
    saldo_despues = saldo_antes + delta
    AND ((kind = 'abono' AND delta > 0) OR (kind = 'canje' AND delta < 0) OR kind = 'ajuste')
  ),
  CONSTRAINT recompensas_movimientos_monedero_fk
    FOREIGN KEY (tenant_id, phone) REFERENCES recompensas_monedero (tenant_id, phone)
);

CREATE UNIQUE INDEX IF NOT EXISTS recompensas_movimientos_order_abono_uidx
  ON recompensas_movimientos (order_id)
  WHERE order_id IS NOT NULL AND kind = 'abono';
CREATE INDEX IF NOT EXISTS recompensas_movimientos_phone_idx
  ON recompensas_movimientos (tenant_id, phone, created_at DESC);
CREATE INDEX IF NOT EXISTS recompensas_catalogo_tenant_activa_idx
  ON recompensas_catalogo (tenant_id, activa);

-- Trigger + RLS por tabla (patrón lealtad/artículos/inventario).
DROP TRIGGER IF EXISTS set_tenant_id ON recompensas_config;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON recompensas_config
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE recompensas_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recompensas_config;
CREATE POLICY tenant_isolation ON recompensas_config
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

DROP TRIGGER IF EXISTS set_tenant_id ON recompensas_exclusiones;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON recompensas_exclusiones
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE recompensas_exclusiones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recompensas_exclusiones;
CREATE POLICY tenant_isolation ON recompensas_exclusiones
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

DROP TRIGGER IF EXISTS set_tenant_id ON recompensas_catalogo;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON recompensas_catalogo
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE recompensas_catalogo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recompensas_catalogo;
CREATE POLICY tenant_isolation ON recompensas_catalogo
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

DROP TRIGGER IF EXISTS set_tenant_id ON recompensas_monedero;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON recompensas_monedero
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE recompensas_monedero ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recompensas_monedero;
CREATE POLICY tenant_isolation ON recompensas_monedero
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

DROP TRIGGER IF EXISTS set_tenant_id ON recompensas_movimientos;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON recompensas_movimientos
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE recompensas_movimientos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recompensas_movimientos;
CREATE POLICY tenant_isolation ON recompensas_movimientos
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

-- Grants explícitos. El ACL por default del esquema da ALL: sin los REVOKE
-- el rol de la app podría borrar filas.
GRANT SELECT, INSERT, UPDATE ON recompensas_config TO speilink_app;
GRANT SELECT, INSERT, DELETE ON recompensas_exclusiones TO speilink_app;
GRANT SELECT, INSERT, UPDATE ON recompensas_catalogo TO speilink_app;
REVOKE DELETE ON recompensas_catalogo FROM speilink_app;
GRANT SELECT, INSERT, UPDATE ON recompensas_monedero TO speilink_app;
GRANT SELECT, INSERT ON recompensas_movimientos TO speilink_app;
REVOKE UPDATE, DELETE ON recompensas_movimientos FROM speilink_app;
