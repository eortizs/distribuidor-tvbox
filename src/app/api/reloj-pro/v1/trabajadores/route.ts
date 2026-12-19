import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import {
  permitirLecturaDispositivo,
  requireDispositivo,
} from "@/server/reloj-pro/auth"
import { listDestinatariosPostIt } from "@/server/postit/repository"
import { runWithTenant } from "@/server/tenant/context"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

/**
 * GET /api/reloj-pro/v1/trabajadores → PostItDestinatario[] (SOLO
 * propietario): cuentas del tenant con WhatsApp registrado — la MISMA
 * fuente que el registro manual y el post-it del panel.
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

    const trabajadores = await runWithTenant(ctx.tenantId, () =>
      listDestinatariosPostIt()
    )

    return Response.json({ ok: true, data: trabajadores }, NO_STORE)
  } catch (error) {
    return errorResponse(error)
  }
}
