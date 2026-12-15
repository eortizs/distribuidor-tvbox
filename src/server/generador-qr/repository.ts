import { pool, withTransaction } from "@/server/db"
import { ACCOUNT_ENTITY_NAME } from "@/server/auth/types"
import {
  QR_LECTURAS_LISTA_DEFAULT,
  QR_LECTURAS_LISTA_MAX,
  QR_LECTURAS_MAX_POR_TENANT,
  QR_NOMBRE_MAX,
  QR_NOMBRE_SIN_RESERVA,
  type LecturaQr,
} from "@/lib/lector-qr"

/*
 * Repositorio del lector de QR por WhatsApp (`qr_lecturas`). Escritura
 * apéndice-solo bajo RLS: el tenant sale del contexto ALS (el gateway corre
 * el entrante bajo `runWithTenant` de su sesión). El tope por tenant se
 * aplica con advisory lock + count en la misma transacción; la poda de las
 * más viejas usa la función SECURITY DEFINER `podar_qr_lecturas` porque
 * UPDATE/DELETE están revocados a los roles de la app. El evento realtime
 * `qr_lecturas` se publica SIEMPRE tras el COMMIT.
 */

export interface RegistrarLecturaQrInput {
  userId: string
  /** Dígitos canónicos del remitente (8–15). */
  phone: string
  /** Nombre visible resuelto (pushName → perfil → «Sin nombre»). */
  pushName?: string | null
  codigo: string
}

/**
 * Inserta una lectura y poda las más viejas si el tenant superó el tope.
 * Todo ocurre en una transacción con advisory lock por tenant (mismo patrón
 * que artículos/alertas): el count no puede quedar viejo frente a inserts
 * concurrentes. Publica el aviso realtime al hacer COMMIT.
 */
export async function registrarLecturaQr(
  input: RegistrarLecturaQrInput
): Promise<{ id: string }> {
  const phone = input.phone.replace(/\D+/g, "")
  const nombreCrudo =
    typeof input.pushName === "string" ? input.pushName.trim() : ""
  const pushName =
    nombreCrudo.length > 0
      ? nombreCrudo.slice(0, QR_NOMBRE_MAX).trim() || null
      : null

  const id = await withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtextextended(COALESCE(current_setting('app.tenant_id', true), ''), 0)
       )`
    )
    const insertado = await client.query(
      `INSERT INTO qr_lecturas (user_id, phone, push_name, codigo)
       VALUES ($1::uuid, $2, $3, $4)
       RETURNING id`,
      [input.userId, phone, pushName, input.codigo]
    )
    const conteo = await client.query(
      "SELECT count(*)::int AS count FROM qr_lecturas"
    )
    if (Number(conteo.rows[0]?.count ?? 0) > QR_LECTURAS_MAX_POR_TENANT) {
      await client.query("SELECT podar_qr_lecturas($1)", [
        QR_LECTURAS_MAX_POR_TENANT,
      ])
    }
    return String(insertado.rows[0]?.id ?? "")
  })

  notificarLecturasQrCambiadas()
  return { id }
}

/**
 * Lecturas más recientes del tenant para el módulo (solo propietario). El
 * filtro por tenant lo aplica RLS; el orden usa el índice
 * `(tenant_id, created_at DESC)`.
 */
export async function listarLecturasRecientes(
  limit: number = QR_LECTURAS_LISTA_DEFAULT
): Promise<LecturaQr[]> {
  const bruto = Number.isFinite(limit) ? Math.trunc(limit) : QR_LECTURAS_LISTA_DEFAULT
  const capped = Math.min(Math.max(bruto, 1), QR_LECTURAS_LISTA_MAX)
  const result = await pool.query<{
    id: string
    phone: string
    push_name: string | null
    codigo: string
    created_at: Date | string
  }>(
    `SELECT id, phone, push_name, codigo, created_at
       FROM qr_lecturas
      ORDER BY created_at DESC, id DESC
      LIMIT $1`,
    [capped]
  )
  return result.rows.map((row) => {
    const nombre =
      typeof row.push_name === "string" && row.push_name.trim().length > 0
        ? row.push_name
        : QR_NOMBRE_SIN_RESERVA
    return {
      id: String(row.id),
      phone: String(row.phone),
      nombre,
      codigo: String(row.codigo),
      createdAt: new Date(row.created_at).toISOString(),
    }
  })
}

/**
 * Nombre completo del perfil del panel (entidad Cuenta, mismo join que el
 * listado del Post-it). Solo se consulta cuando el `pushName` de WhatsApp
 * vino vacío. Null si no hay capturado.
 */
export async function nombreDePerfil(userId: string): Promise<string | null> {
  const result = await pool.query<{ nombre: string | null }>(
    `SELECT max(acc.doc->'dynamicProperties'->>'fullName') AS nombre
       FROM users u
       LEFT JOIN entities acc
         ON acc.deleted_at IS NULL
        AND acc.entity_name = $2
        AND acc.doc->'dynamicProperties'->>'userId' = u.id::text
        AND acc.doc->'dynamicProperties'->>'distribuidorId' = u.id::text
      WHERE u.id = $1::uuid
      GROUP BY u.id`,
    [userId, ACCOUNT_ENTITY_NAME]
  )
  const nombre = result.rows[0]?.nombre
  return typeof nombre === "string" && nombre.trim().length > 0
    ? nombre.trim()
    : null
}

/** Tiempo real: el módulo del propietario refresca la lista en vivo. */
function notificarLecturasQrCambiadas(): void {
  import("@/server/realtime/bus")
    .then(({ publishRealtimeDetached }) =>
      publishRealtimeDetached({ kind: "qr_lecturas" })
    )
    .catch(() => undefined)
}
