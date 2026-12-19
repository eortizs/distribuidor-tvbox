import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import { requireDispositivo, revocarDispositivo } from "@/server/reloj-pro/auth"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

/**
 * POST /api/reloj-pro/v1/auth/logout → { revocado: true }. Revoca el
 * dispositivo DEL TOKEN (no uno arbitrario): el reloj del dispositivo
 * muere aunque el cliente pierda el token sin avisar.
 */
export async function POST(request: Request) {
  try {
    await connection()
    const guardia = await requireDispositivo(request)
    if (!guardia.ok) return guardia.response
    const { ctx } = guardia

    await revocarDispositivo(ctx.tenantId, ctx.deviceId)

    return Response.json({ ok: true, data: { revocado: true } }, NO_STORE)
  } catch (error) {
    return errorResponse(error)
  }
}
