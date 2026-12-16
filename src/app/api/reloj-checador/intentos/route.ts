import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { pool } from "@/server/db"

export interface IntentoRechazado {
  id: string
  motivo: string
  phoneVisible: string
  puntoNombre: string | null
  usuario: string | null
  senales: Record<string, unknown> | null
  fechaCdmx: string
  horaCdmx: string
}

const TOPE = 50

/**
 * GET /api/reloj-checador/intentos → últimos intentos RECHAZADOS del modo
 * blindado (apéndice-solo `reloj_intentos`). SOLO propietario. Sin datos de
 * enlaces ni coordenadas: motivo, trabajador enmascarado y señales.
 */
export async function GET() {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }
    const fila = await pool.query(
      `SELECT i.id::text AS id, i.motivo, i.phone, i.senales, i.created_at,
              u.username, p.nombre AS punto_nombre
         FROM reloj_intentos i
         LEFT JOIN users u ON u.id = i.user_id
         LEFT JOIN reloj_puntos_acceso p ON p.id = i.punto_acceso_id
        ORDER BY i.created_at DESC, i.id DESC
        LIMIT $1`,
      [TOPE]
    )
    const { fechaCdmx, horaCdmx } = await import("@/lib/reloj-checador")
    const items: IntentoRechazado[] = fila.rows.map((row) => {
      const r = row as Record<string, unknown>
      const phone = typeof r.phone === "string" ? r.phone : ""
      const digitos = phone.replace(/\D+/g, "")
      return {
        id: String(r.id),
        motivo: String(r.motivo),
        phoneVisible: digitos.length >= 6 ? `+${digitos.slice(0, 2)}•••${digitos.slice(-2)}` : "—",
        puntoNombre:
          typeof r.punto_nombre === "string" && r.punto_nombre.length > 0
            ? r.punto_nombre
            : null,
        usuario: typeof r.username === "string" && r.username.length > 0 ? r.username : null,
        senales: (r.senales ?? null) as Record<string, unknown> | null,
        fechaCdmx: fechaCdmx(new Date(String(r.created_at)).toISOString()),
        horaCdmx: horaCdmx(new Date(String(r.created_at)).toISOString()),
      }
    })
    return Response.json(
      { ok: true, data: { items } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
