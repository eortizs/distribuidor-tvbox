-- Branding por tenant (2026-12-02): logo del negocio (SVG subido por el
-- propietario, servido como PNG). NULL = sin branding; la marca de fecha
-- (epoch) viaja como versión en las URLs con cache-busting (?v=).
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS branding_logo_at timestamptz;
