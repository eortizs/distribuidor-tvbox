import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { validarMotivoManual } from "@/lib/reloj-checador"
import { listDestinatariosPostIt } from "@/server/postit/repository"
import { registrarManual } from "@/server/reloj-checador/repository"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST /api/reloj-checador/registro-manual { userId, puntoId, motivo } →
 * registro MANUAL del propietario para los casos sin GPS (método «manual»,
 * motivo obligatorio 1–200). SOLO propietario; el `userId` debe ser una
 * cuenta del tenant con WhatsApp registrado (la MISMA fuente que los
 * destinatarios del post-it) y el `puntoId` un punto del tenant — 404 sin
 * oráculo para cualquiera de los dos. El registro no crea sesión de WhatsApp
 * ni toca el teléfono del trabajador.
 */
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
    const data = (body.body ?? {}) as Record<string, unknown>

    const userId = typeof data.userId === "string" ? data.userId.trim() : ""
    const puntoId = typeof data.puntoId === "string" ? data.puntoId.trim() : ""
    if (!UUID_RE.test(userId)) {
      throw new AppError(
        422,
        "trabajador_invalido",
        "El trabajador indicado no es válido."
      )
    }
    if (!UUID_RE.test(puntoId)) {
      throw new AppError(
        422,
        "punto_invalido",
        "El punto de acceso indicado no es válido."
      )
    }
    const motivo = validarMotivoManual(data.motivo)
    if (!motivo.ok) {
      throw new AppError(422, motivo.code, motivo.error)
    }

    // Misma fuente que los destinatarios del post-it: cuentas del tenant con
    // WhatsApp registrado. Un id ajeno (otro tenant / sin WhatsApp) → 404.
    const trabajadores = await listDestinatariosPostIt()
    const trabajador = trabajadores.find((t) => t.id === userId)
    if (!trabajador) {
      throw new AppError(
        404,
        "not_found",
        "El trabajador indicado no existe o no tiene WhatsApp registrado."
      )
    }

    const registro = await registrarManual({
      userId,
      puntoId,
      motivo: motivo.motivo,
      autorId: admin.id,
    })
    return Response.json(
      { ok: true, data: registro },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
