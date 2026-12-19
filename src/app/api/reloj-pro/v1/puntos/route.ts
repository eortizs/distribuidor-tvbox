import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import {
  permitirLecturaDispositivo,
  requireDispositivo,
} from "@/server/reloj-pro/auth"
import { runWithTenant } from "@/server/tenant/context"
import { listarPuntos } from "@/server/reloj-checador/repository"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

/**
 * GET /api/reloj-pro/v1/puntos → PuntoAcceso[] del tenant (`listarPuntos`,
 * activos primero). Misma fuente que el módulo web; el token del
 * dispositivo acota el tenant.
 */
export async function GET(request: Request) {
  try {
    await connection()
    const guardia = await requireDispositivo(request)
    if (!guardia.ok) return guardia.response
    const { ctx } = guardia
    if (!permitirLecturaDispositivo(ctx.deviceId)) {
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

    const puntos = await runWithTenant(ctx.tenantId, () => listarPuntos())

    return Response.json({ ok: true, data: puntos }, NO_STORE)
  } catch (error) {
    return errorResponse(error)
  }
}
