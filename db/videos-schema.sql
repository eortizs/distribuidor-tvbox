-- MÓDULO VIDEOS (/modulos/videos): conversación con fal Agent (@fal-ai/client).
--
--   video_agent_conversations: conversaciones propias del usuario con el
--     agente; `fal_conversation_id` queda NULL hasta que fal acepta el
--     primer turno. Baja SUAVE (`deleted_at`): conservar el historial
--     también conserva la trazabilidad del gasto.
--   video_agent_turns: un turno = un envío del usuario (o una respuesta a
--     una pregunta del agente se registra en la MISMA fila del turno que
--     originó la espera). Snapshots monotónicos por `fal_sequence_number`;
--     `request_id` con índice único parcial para idempotencia del cliente.
--   video_agent_artifacts: medios producidos (video/imagen/audio), con la
--     copia local en `user_files` (`file_id`); los URLs de fal expiran, la
--     copia local alimenta la galería. Upsert por
--     (turn_id, fal_artifact_id, file_index).
--
--   Gasto: expenses gana `source_video_turn_id` (único parcial) como ancla
--   idempotente del gasto espejo en el control de gastos (categoría
--   «Videos»).
--
--   Storyboard (2026-12-08): `video_agent_turns.input_settings` guarda los
--   overrides de generación del turno (formato y modelos de voz/música
--   fijados) y el resumen del guion; NULL en el chat libre. El tope de
--   `input_text` sube a 16000 (un guion de 12 escenas no cabía en 4000).
--
--   Aditiva e idempotente. AL FINAL de la cadena de despliegue: DESPUÉS de
--   apply-promociones.mjs y ANTES de scripts/verify-tenant-rls.mjs.

CREATE TABLE IF NOT EXISTS video_agent_conversations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fal_conversation_id text,
  title              text NOT NULL DEFAULT '' CHECK (char_length(title) <= 60),
  deleted_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS video_agent_conversations_user_idx
  ON video_agent_conversations (tenant_id, user_id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS video_agent_turns (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id                    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id            uuid NOT NULL REFERENCES video_agent_conversations(id) ON DELETE CASCADE,
  request_id                 uuid,
  input_text                 text NOT NULL DEFAULT '' CHECK (char_length(input_text) <= 16000),
  input_attachments          jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Ajustes de generación del turno (storyboard): { ajustes, storyboard }.
  -- NULL en los turnos del chat libre.
  input_settings             jsonb,
  confirm_before_generating  boolean NOT NULL DEFAULT true,
  status                     text NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','running','waiting_for_input','completed','incomplete','failed','cancelled')),
  needs_refresh              boolean NOT NULL DEFAULT false,
  fal_response_id            text,
  fal_conversation_id        text,
  fal_phase                  text,
  fal_sequence_number        integer NOT NULL DEFAULT 0,
  output_text                text NOT NULL DEFAULT '',
  activities                 jsonb NOT NULL DEFAULT '[]'::jsonb,
  pending_inputs             jsonb NOT NULL DEFAULT '[]'::jsonb,
  answer                     jsonb,
  answered_at                timestamptz,
  error                      jsonb,
  input_tokens               integer,
  output_tokens              integer,
  cost_usd                   numeric(12,6) CHECK (cost_usd IS NULL OR cost_usd >= 0),
  cost_mxn                   numeric(14,2),
  cost_source                text,
  auto_approvals             integer NOT NULL DEFAULT 0,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  finished_at                timestamptz,
  CONSTRAINT video_agent_turns_con_input_chk
    CHECK (input_text <> '' OR jsonb_array_length(input_attachments) > 0)
);

-- Idempotencia de creación: un doble envío del mismo requestId devuelve el
-- turno existente (sin segundo gasto en fal).
CREATE UNIQUE INDEX IF NOT EXISTS video_agent_turns_request_idx
  ON video_agent_turns (user_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS video_agent_turns_conversation_idx
  ON video_agent_turns (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS video_agent_turns_user_idx
  ON video_agent_turns (user_id, created_at DESC);
-- Cola de trabajo del runner (tick de conciliación) y topes por usuario.
CREATE INDEX IF NOT EXISTS video_agent_turns_active_idx
  ON video_agent_turns (user_id, status)
  WHERE status IN ('queued','running','waiting_for_input');

CREATE TABLE IF NOT EXISTS video_agent_artifacts (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  turn_id               uuid NOT NULL REFERENCES video_agent_turns(id) ON DELETE CASCADE,
  fal_artifact_id       text NOT NULL,
  file_index            integer NOT NULL,
  kind                  text NOT NULL,
  media_type            text,
  file_role             text,
  mime_type             text,
  file_id               uuid REFERENCES user_files(id) ON DELETE SET NULL,
  file_name             text,
  size_bytes            bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  source_url            text,
  source_url_expires_at timestamptz,
  deleted_at            timestamptz,
  copy_purged_at        timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT video_agent_artifacts_file_key UNIQUE (turn_id, fal_artifact_id, file_index)
);

CREATE INDEX IF NOT EXISTS video_agent_artifacts_user_idx
  ON video_agent_artifacts (user_id, created_at DESC) WHERE deleted_at IS NULL;

-- Ancla idempotente del gasto del sistema en el control de gastos.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS source_video_turn_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS expenses_by_source_video_turn
  ON expenses (source_video_turn_id) WHERE source_video_turn_id IS NOT NULL;

-- Storyboard: el brief completo de un turno no cabía en 4000 caracteres
-- (hasta 12 escenas con sus diálogos). El CHECK nació inline en la tabla
-- con el nombre automático de Postgres; se recrea con el nuevo tope, que
-- es el mismo de VIDEO_PROMPT_MAX (src/lib/videos.ts).
ALTER TABLE video_agent_turns ADD COLUMN IF NOT EXISTS input_settings jsonb;
ALTER TABLE video_agent_turns
  DROP CONSTRAINT IF EXISTS video_agent_turns_input_text_check;
ALTER TABLE video_agent_turns
  ADD CONSTRAINT video_agent_turns_input_text_check
  CHECK (char_length(input_text) <= 16000);

-- Trigger + RLS por tabla (patrón promociones/lealtad/artículos).
DROP TRIGGER IF EXISTS set_tenant_id ON video_agent_conversations;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON video_agent_conversations
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE video_agent_conversations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON video_agent_conversations;
CREATE POLICY tenant_isolation ON video_agent_conversations
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

DROP TRIGGER IF EXISTS set_tenant_id ON video_agent_turns;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON video_agent_turns
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE video_agent_turns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON video_agent_turns;
CREATE POLICY tenant_isolation ON video_agent_turns
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

DROP TRIGGER IF EXISTS set_tenant_id ON video_agent_artifacts;
CREATE TRIGGER set_tenant_id BEFORE INSERT ON video_agent_artifacts
  FOR EACH ROW EXECUTE FUNCTION app_set_tenant_id();
ALTER TABLE video_agent_artifacts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON video_agent_artifacts;
CREATE POLICY tenant_isolation ON video_agent_artifacts
  USING (app_tenant_ok(tenant_id))
  WITH CHECK (app_tenant_ok(tenant_id));

-- Grants explícitos: el ACL por default del esquema da ALL. Las bajas son
-- `deleted_at` (conservar turnos = conservar el historial de gasto y evitar
-- evadir el presupuesto borrando).
GRANT SELECT, INSERT, UPDATE ON video_agent_conversations TO speilink_app;
REVOKE DELETE ON video_agent_conversations FROM speilink_app;
GRANT SELECT, INSERT, UPDATE ON video_agent_turns TO speilink_app;
REVOKE DELETE ON video_agent_turns FROM speilink_app;
GRANT SELECT, INSERT, UPDATE ON video_agent_artifacts TO speilink_app;
REVOKE DELETE ON video_agent_artifacts FROM speilink_app;
