import { pool } from "@/server/db"
import {
  LEALTAD_INVITACION_TTL_DIAS,
  type LealtadStatus,
} from "@/lib/lealtad"
import { canonicalWhatsAppDigits } from "@/server/whatsapp/config"

/*
 * Repositorio del plan de LEALTAD (tabla `loyalty_members`, una fila por
 * tenant + teléfono). Todas las consultas corren bajo el contexto del
 * TENANT actual (pool + RLS): el disparo llega bajo runWithTenant del
 * tenant de la orden y el interceptor del socket bajo el tenant de su
 * sesión — el mismo `loyalty_members` por teléfono NO cruza tenants.
 */

/** Miembro del plan de lealtad (forma de la app). */
export interface LoyaltyMember {
  id: string
  tenantId: string
  phone: string
  ownerUserId: string | null
  status: LealtadStatus
  name: string | null
  invitationOrderId: string | null
  invitationVersion: string
  invitedAt: string
  answeredAt: string | null
  answerText: string | null
  consentAt: string | null
  unsubscribedAt: string | null
  createdAt: string
  updatedAt: string
}

const SELECT_COLUMNS = `id, tenant_id, phone, owner_user_id, status, name,
    invitation_order_id, invitation_version, invited_at, answered_at,
    answer_text, consent_at, unsubscribed_at, created_at, updated_at`

function mapMember(row: Record<string, unknown>): LoyaltyMember {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    phone: String(row.phone),
    ownerUserId: row.owner_user_id == null ? null : String(row.owner_user_id),
    status: String(row.status) as LealtadStatus,
    name: row.name == null ? null : String(row.name),
    invitationOrderId:
      row.invitation_order_id == null ? null : String(row.invitation_order_id),
    invitationVersion: String(row.invitation_version),
    invitedAt: new Date(row.invited_at as string).toISOString(),
    answeredAt: row.answered_at
      ? new Date(row.answered_at as string).toISOString()
      : null,
    answerText: row.answer_text == null ? null : String(row.answer_text),
    consentAt: row.consent_at
      ? new Date(row.consent_at as string).toISOString()
      : null,
    unsubscribedAt: row.unsubscribed_at
      ? new Date(row.unsubscribed_at as string).toISOString()
      : null,
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  }
}

/**
 * Teléfonos de búsqueda: el entrante llega canónico (phoneFromJid), pero la
 * fila pudo nacer de un `payer_phone` de otra forma — matchear ambas como
 * `findUserByWhatsAppPhone`.
 */
function phoneVariants(phone: string): string[] {
  const canonical = canonicalWhatsAppDigits(phone)
  return canonical === phone ? [phone] : [phone, canonical]
}

/** Miembro por teléfono (null = el teléfono nunca fue invitado). */
export async function getMemberByPhone(
  phone: string
): Promise<LoyaltyMember | null> {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT ${SELECT_COLUMNS}
       FROM loyalty_members
      WHERE phone = ANY($1)
      LIMIT 1`,
    [phoneVariants(phone)]
  )
  return result.rows[0] ? mapMember(result.rows[0]) : null
}

/**
 * Registra la invitación: UNA sola por teléfono para siempre
 * (`UNIQUE (tenant_id, phone)` + ON CONFLICT DO NOTHING). Devuelve true SOLO
 * si creó la fila — es la puerta del envío del mensaje.
 */
export async function createInvitation(input: {
  phone: string
  ownerUserId: string
  orderId: string
  version: string
}): Promise<boolean> {
  const result = await pool.query(
    `INSERT INTO loyalty_members
       (phone, owner_user_id, invitation_order_id, invitation_version)
     VALUES ($1, $2::uuid, $3::uuid, $4)
     ON CONFLICT (tenant_id, phone) DO NOTHING
     RETURNING id`,
    [input.phone, input.ownerUserId, input.orderId, input.version]
  )
  return (result.rowCount ?? 0) > 0
}

/**
 * Registra la respuesta a una invitación VIGENTE (status 'invited', dentro
 * del TTL). 0 filas = ya respondido o vencida → el llamador consume el turno
 * en silencio. `consent_at` solo se fija al aceptar; el nombre del perfil
 * solo se rellena si estaba vacío (el primero no vacío gana).
 */
export async function answerInvitation(input: {
  phone: string
  status: "active" | "declined"
  answerText: string
  name: string | null
}): Promise<LoyaltyMember | null> {
  const result = await pool.query<Record<string, unknown>>(
    `UPDATE loyalty_members
        SET status = $2,
            answered_at = now(),
            answer_text = $3,
            consent_at = CASE WHEN $2 = 'active' THEN now() END,
            name = COALESCE(name, $4),
            updated_at = now()
      WHERE phone = ANY($1)
        AND status = 'invited'
        AND invited_at > now() - ($5::int * interval '1 day')
      RETURNING ${SELECT_COLUMNS}`,
    [
      phoneVariants(input.phone),
      input.status,
      input.answerText.slice(0, 200),
      input.name,
      LEALTAD_INVITACION_TTL_DIAS,
    ]
  )
  return result.rows[0] ? mapMember(result.rows[0]) : null
}

/**
 * Alta VOLUNTARIA por QR de afiliación (`<negocio>.recompensas.club`): el
 * cliente escaneó y envió la solicitud él mismo — eso ES el consentimiento.
 * Un solo INSERT ... ON CONFLICT DO NOTHING cubre el alta nueva y deja la
 * decisión del conflicto al llamador (que re-lee la fila y aplica las reglas
 * por estado: invited → active, declined → reactiva, unsubscribed →
 * reactiva SOLO por esta frase explícita, active → idempotente).
 * REGLA del repo: todo valor por placeholder y RETURNING obligatorio.
 */
export async function insertarAfiliacionVoluntaria(input: {
  phone: string
  version: string
  answerText: string
  name: string | null
}): Promise<LoyaltyMember | null> {
  const result = await pool.query<Record<string, unknown>>(
    `INSERT INTO loyalty_members
       (phone, owner_user_id, invitation_order_id, invitation_version,
        status, answered_at, answer_text, consent_at, name)
     VALUES ($1, NULL, NULL, $2, 'active', now(), $3, now(), $4)
     ON CONFLICT (tenant_id, phone) DO NOTHING
     RETURNING ${SELECT_COLUMNS}`,
    [input.phone, input.version, input.answerText.slice(0, 200), input.name]
  )
  return result.rows[0] ? mapMember(result.rows[0]) : null
}

/**
 * Reactiva o confirma la afiliación de una fila que NO está activa
 * (invited → active por iniciativa propia; declined → reactiva: lo pidió
 * explícitamente escaneando el QR; unsubscribed → reactiva SOLO con esta
 * frase explícita y queda en `answer_text`/log). 0 filas = carrera → el
 * llamador re-lee. El nombre del perfil solo se rellena si estaba vacío.
 */
export async function reactivarAfiliacion(input: {
  phone: string
  version: string
  answerText: string
  name: string | null
}): Promise<LoyaltyMember | null> {
  const result = await pool.query<Record<string, unknown>>(
    `UPDATE loyalty_members
        SET status = 'active',
            answered_at = now(),
            answer_text = $2,
            consent_at = COALESCE(consent_at, now()),
            unsubscribed_at = NULL,
            invitation_version = $3,
            name = COALESCE(name, $4),
            updated_at = now()
      WHERE phone = ANY($1)
        AND status IN ('invited','declined','unsubscribed')
      RETURNING ${SELECT_COLUMNS}`,
    [
      phoneVariants(input.phone),
      input.answerText.slice(0, 200),
      input.version,
      input.name,
    ]
  )
  return result.rows[0] ? mapMember(result.rows[0]) : null
}

/**
 * BAJA (BAJA/STOP) desde 'invited' o 'active': cambio de estado (sin DELETE
 * en la tabla). 0 filas = ya estaba declined/unsubscribed → silencio.
 */
export async function unsubscribeMember(input: {
  phone: string
  answerText: string
}): Promise<LoyaltyMember | null> {
  const result = await pool.query<Record<string, unknown>>(
    `UPDATE loyalty_members
        SET status = 'unsubscribed',
            unsubscribed_at = now(),
            answer_text = $2,
            updated_at = now()
      WHERE phone = ANY($1)
        AND status IN ('invited','active')
      RETURNING ${SELECT_COLUMNS}`,
    [phoneVariants(input.phone), input.answerText.slice(0, 200)]
  )
  return result.rows[0] ? mapMember(result.rows[0]) : null
}

/** Listado para el panel (solo lectura): los invitados más nuevos primero. */
export async function listMembers(
  limit = 200
): Promise<LoyaltyMember[]> {
  const capped = Math.min(Math.max(Math.trunc(limit), 1), 500)
  const result = await pool.query<Record<string, unknown>>(
    `SELECT ${SELECT_COLUMNS}
       FROM loyalty_members
      ORDER BY invited_at DESC
      LIMIT $1`,
    [capped]
  )
  return result.rows.map(mapMember)
}
