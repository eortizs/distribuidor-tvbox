-- PROMOCIONES y COMBOS del módulo Recompensas (/modulos/recompensas): la
-- capa de DESCUENTO del negocio sobre su catálogo de Artículos/Servicios.
--
--   recompensas_promociones: UNA promoción por artículo (UNIQUE
--     tenant+articulo) del tipo «lleva N, paga M» (2x1, 3x2…), con CUPO de
--     unidades («los siguientes 100 artículos entran al 2x1») y VIGENCIA
--     opcional. El estado (pausada, fuera de vigencia, cupo agotado) SE
--     CALCULA en el servidor, nunca se guarda.
--   recompensas_combos + recompensas_combo_items: paquete de artículos con
--     cantidad y PRECIO FIJO, con el mismo cupo y vigencia.
--
--   `unidades_usadas` es el cupo CONSUMIDO: se incrementa al crear la nota
--   digital que lo aplica (reserva) y se devuelve si la orden se cancela o
--   se rechaza. El bloqueo de fila (`FOR UPDATE`) al reservar serializa dos
--   ventas simultáneas sobre el mismo cupo.
--
--   nota_digital_items gana las columnas del descuento congelado:
--     promocion            etiqueta («2x1») para el ticket y la nota
--     importe_bruto        importe a precio de lista (informativo)
--     unidades_bonificadas unidades que el cliente no paga
--     unidades_cupo        unidades que consumieron el cupo (para devolverlo)
--     promocion_id / combo_id  origen del renglón (artículo XOR combo)
--   El importe_linea sigue siendo SIEMPRE lo que se cobra: el total de la
--   orden, el depósito y los puntos se calculan sobre él.
--
--   Aditiva e idempotente. AL FINAL de la cadena de despliegue: DESPUÉS de
--   apply-recompensas.mjs / apply-nota-digital.mjs y ANTES de
--   scripts/verify-tenant-rls.mjs.

CREATE TABLE IF NOT EXISTS recompensas_promociones (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  articulo_id     uuid NOT NULL REFERENCES articulos(id),
  lleva           integer NOT NULL CHECK (lleva >= 2 AND lleva <= 10),
  paga            integer NOT NULL CHECK (paga >= 1 AND paga < lleva),
  unidades_max    numeric(12,3)
                  CHECK (unidades_max IS NULL OR (unidades_max > 0 AND unidades_max <= 1000000)),
  unidades_usadas numeric(12,3) NOT NULL DEFAULT 0 CHECK (unidades_usadas >= 0),
  desde           date,
  hasta           date,
  activa          boolean NOT NULL DEFAULT true,
  version         bigint NOT NULL DEFAULT 1,
  created_by      uuid REFERENCES users(id),
  updated_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recompensas_promociones_tenant_articulo_key UNIQUE (tenant_id, articulo_id),
  CONSTRAINT recompensas_promociones_fechas_chk
    CHECK (desde IS NULL OR hasta IS NULL OR desde <= hasta)
);

CREATE INDEX IF NOT EXISTS recompensas_promociones_tenant_activa_idx
  ON recompensas_promociones (tenant_id, activa);

CREATE TABLE IF NOT EXISTS recompensas_combos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nombre          text NOT NULL CHECK (char_length(nombre) BETWEEN 1 AND 120),
  descripcion     text CHECK (descripcion IS NULL OR char_length(descripcion) BETWEEN 1 AND 500),
  precio          numeric(12,2) NOT NULL CHECK (precio > 0 AND precio <= 1000000),
  unidades_max    numeric(12,3)
                  CHECK (unidades_max IS NULL OR (unidades_max > 0 AND unidades_max <= 1000000)),
  unidades_usadas numeric(12,3) NOT NULL DEFAULT 0 CHECK (unidades_usadas >= 0),
  desde           date,
  hasta           date,
  activo          boolean NOT NULL DEFAULT true,
  version         bigint NOT NULL DEFAULT 1,
  created_by      uuid REFERENCES users(id),
  updated_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recompensas_combos_fechas_chk
    CHECK (desde IS NULL OR hasta IS NULL OR desde <= hasta)
);

CREATE INDEX IF NOT EXISTS recompensas_combos_tenant_activo_idx
  ON recompensas_combos (tenant_id, activo);

CREATE TABLE IF NOT EXISTS recompensas_combo_items (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  combo_id    uuid NOT NULL REFERENCES recompensas_combos(id) ON DELETE CASCADE,
  articulo_id uuid NOT NULL REFERENCES articulos(id),
  cantidad    numeric(10,3) NOT NULL CHECK (cantidad > 0 AND cantidad <= 9999.999),
  posicion    integer NOT NULL CHECK (posicion >= 0),
  PRIMARY KEY (combo_id, articulo_id)
);

CREATE INDEX IF NOT EXISTS recompensas_combo_items_tenant_idx
  ON recompensas_combo_items (tenant_id, combo_id);

-- Renglones de la nota digital: descuento congelado y origen del renglón.
ALTER TABLE nota_digital_items ADD COLUMN IF NOT EXISTS promocion text;
ALTER TABLE nota_digital_items ADD COLUMN IF NOT EXISTS importe_bruto numeric(12,2);
ALTER TABLE nota_digital_items ADD COLUMN IF NOT EXISTS unidades_bonificadas numeric(10,3) NOT NULL DEFAULT 0;
ALTER TABLE nota_digital_items ADD COLUMN IF NOT EXISTS unidades_cupo numeric(10,3) NOT NULL DEFAULT 0;
ALTER TABLE nota_digital_items ADD COLUMN IF NOT EXISTS promocion_id uuid
  REFERENCES recompensas_promociones(id) ON DELETE SET NULL;
ALTER TABLE nota_digital_items ADD COLUMN IF NOT EXISTS combo_id uuid
  REFERENCES recompensas_combos(id) ON DELETE SET NULL;

ALTER TABLE nota_digital_items DROP CONSTRAINT IF EXISTS nota_digital_items_promocion_chk;
ALTER TABLE nota_digital_items ADD CONSTRAINT nota_digital_items_promocion_chk
  CHECK (
    (promocion IS NULL AND importe_bruto IS NULL)
    OR (promocion ~ '^[0-9]{1,2}x[0-9]{1,2}$' AND importe_bruto IS NOT NULL AND importe_bruto >= 0)
  );

ALTER TABLE nota_digital_items DROP CONSTRAINT IF EXISTS nota_digital_items_origen_chk;
ALTER TABLE nota_digital_items ADD CONSTRAINT nota_digital_items_origen_chk
  CHECK ((articulo_id IS NOT NULL) <> (combo_id IS NOT NULL));

-- Trigger + RLS por tabla (patrón recompensas/lealtad/artículos).
DROP TRIGGER IF EXISTS set_tenant_id ON recompensas_promociones;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON recompensas_promociones
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE recompensas_promociones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recompensas_promociones;
CREATE POLICY tenant_isolation ON recompensas_promociones
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

DROP TRIGGER IF EXISTS set_tenant_id ON recompensas_combos;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON recompensas_combos
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE recompensas_combos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recompensas_combos;
CREATE POLICY tenant_isolation ON recompensas_combos
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

DROP TRIGGER IF EXISTS set_tenant_id ON recompensas_combo_items;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON recompensas_combo_items
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE recompensas_combo_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recompensas_combo_items;
CREATE POLICY tenant_isolation ON recompensas_combo_items
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

-- Grants explícitos: el ACL por default del esquema da ALL.
GRANT SELECT, INSERT, UPDATE ON recompensas_promociones TO speilink_app;
REVOKE DELETE ON recompensas_promociones FROM speilink_app;
GRANT SELECT, INSERT, UPDATE ON recompensas_combos TO speilink_app;
REVOKE DELETE ON recompensas_combos FROM speilink_app;
-- Los renglones de un combo se REEMPLAZAN al editarlo (borrar + insertar).
GRANT SELECT, INSERT, UPDATE, DELETE ON recompensas_combo_items TO speilink_app;
