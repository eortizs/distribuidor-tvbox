import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import {
  listarDispositivosDeTenant,
  permitirLecturaDispositivo,
  requireDispositivo,
} from "@/server/reloj-pro/auth"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

/**
 * GET /api/reloj-pro/v1/dispositivos → dispositivos del tenant (SOLO
 * propietario). JAMÁS incluye `token_hash`: el hash no sale de la base ni
 * por accidente.
 */
export async function GET(request: Request) {
  try {
    await connection()
    const guardia = await requireDispositivo(request, { owner: true })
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

    const items = await listarDispositivosDeTenant(ctx.tenantId)

    return Response.json({ ok: true, data: { items } }, NO_STORE)
  } catch (error) {
    return errorResponse(error)
  }
}
