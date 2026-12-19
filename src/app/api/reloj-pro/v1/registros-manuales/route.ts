import { connection } from "next/server"

import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { validarMotivoManual } from "@/lib/reloj-checador"
import { listDestinatariosPostIt } from "@/server/postit/repository"
import { registrarManual } from "@/server/reloj-checador/repository"
import {
  permitirRegistroDispositivo,
  requireDispositivo,
} from "@/server/reloj-pro/auth"
import { runWithTenant } from "@/server/tenant/context"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST /api/reloj-pro/v1/registros-manuales { userId, puntoId, motivo } →
 * ResultadoRegistroManual (SOLO propietario). Mismas guardias que la ruta
 * web del panel: `userId` de la lista de destinatarios del post-it (cuenta
 * del tenant con WhatsApp), `puntoId` del tenant (404 sin oráculo para
 * ambos) y motivo obligatorio 1–200. El registro entra por
 * `insertarRegistroConCadena` (método «manual», `registrado_por` = dueño).
 */
export async function POST(request: Request) {
  try {
    await connection()
    const guardia = await requireDispositivo(request, { owner: true })
    if (!guardia.ok) return guardia.response
    const { ctx } = guardia
    if (!permitirRegistroDispositivo(ctx.deviceId)) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "muchas_solicitudes",
            message: "Demasiadas solicitudes. Espera un minuto.",
          },
        },
        { status: 429 }
      )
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

    const registro = await runWithTenant(ctx.tenantId, async () => {
      // Misma fuente que el panel: cuentas del tenant con WhatsApp. Un id
      // ajeno (otro tenant / sin WhatsApp) → 404.
      const trabajadores = await listDestinatariosPostIt()
      if (!trabajadores.some((t) => t.id === userId)) {
        throw new AppError(
          404,
          "not_found",
          "El trabajador indicado no existe o no tiene WhatsApp registrado."
        )
      }
      return registrarManual({
        userId,
        puntoId,
        motivo: motivo.motivo,
        autorId: ctx.userId,
      })
    })

    return Response.json({ ok: true, data: registro }, NO_STORE)
  } catch (error) {
    return errorResponse(error)
  }
}
