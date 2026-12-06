import { esUuidRecompensa } from "@/lib/recompensas"
import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { canjearRecompensa } from "@/server/recompensas/repository"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

export const instant = false

/**
 * POST /api/recompensas/canjear { phone, recompensaId } — canje EN
 * MOSTRADOR por 1 unidad. CUALQUIER usuario del tenant con el módulo
 * visible (la sucursal cobra en mostrador; las reglas son del dueño).
 * Una sola transacción: puntos + salida de kardex (modo inventario)
 * confirman juntos o se revierten (422 `sin_stock` / `saldo_insuficiente`).
 */
export async function POST(request: Request) {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const raw = body.body as Record<string, unknown>
    const phone = typeof raw.phone === "string" ? raw.phone : ""
    const recompensaId = raw.recompensaId
    if (!phone.trim()) {
      throw new AppError(422, "telefono_invalido", "Indica el teléfono del cliente.")
    }
    if (!esUuidRecompensa(recompensaId)) {
      throw new AppError(422, "recompensa_invalida", "Elige una recompensa del catálogo.")
    }
    const resultado = await canjearRecompensa({
      phone,
      recompensaId,
      userId: user.id,
    })
    return Response.json(
      { ok: true, data: resultado },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
