import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import {
  emitirEnlaceKiosco,
  kioscosActivos,
  revocarEnlaceKiosco,
} from "@/server/reloj-checador/kiosco"

/**
 * PÚBLICO — casi: SOLO propietario. Enlace público del kiosco por punto:
 *   GET  → { activos: { puntoId: { id, ultimoUsoAt } } }
 *   POST → { puntoId, accion: "emitir" | "revocar" }; emitir devuelve el
 *          token CRUDO UNA vez (en BD queda su sha256).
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
    const activos = await kioscosActivos()
    return Response.json(
      {
        ok: true,
        data: {
          activos: Object.fromEntries(
            [...activos.entries()].map(([puntoId, valor]) => [puntoId, valor])
          ),
        },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }
    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const crudo = (body.body ?? {}) as { puntoId?: unknown; accion?: unknown }
    const puntoId = typeof crudo.puntoId === "string" ? crudo.puntoId : ""
    const accion = typeof crudo.accion === "string" ? crudo.accion : ""
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(puntoId) ||
      (accion !== "emitir" && accion !== "revocar")
    ) {
      throw new AppError(422, "peticion_invalida", "La petición del kiosco no es válida.")
    }
    if (accion === "revocar") {
      await revocarEnlaceKiosco(puntoId)
      return Response.json(
        { ok: true, data: { estado: "revocado" } },
        { headers: { "Cache-Control": "private, no-store" } }
      )
    }
    const enlace = await emitirEnlaceKiosco(puntoId, admin.id)
    return Response.json(
      {
        ok: true,
        data: { estado: "emitido", token: enlace.token, url: enlace.url, puntoNombre: enlace.puntoNombre },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
