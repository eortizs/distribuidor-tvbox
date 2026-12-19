import { isOwnerRole } from "@/server/auth/types"
import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { FlujoApiError } from "@/server/flujotv/errors"
import { flujoErrorResponse } from "@/server/flujotv/http"
import { mpErrorResponse } from "@/server/mercadopago/errors"
import {
  ACCIONES_ATASCO,
  resolverRenovacionAtascada,
  type AccionAtasco,
} from "@/server/mercadopago/renewal-stuck"

/**
 * Resuelve una renovación ATASCADA (solo admin; decisión humana). Cuerpo:
 * `{ accion: "confirmar" | "reintentar" | "fallar" }`.
 *
 * - `confirmar`: el admin renovó a mano en el panel de licencias; el servidor
 *   lee el vencimiento REAL y solo cierra la orden como renovada si avanzó
 *   respecto al que ya explicaban esta orden y las demás del cliente. Si el
 *   panel sigue igual, responde 409 `renewal_not_applied` sin tocar nada.
 * - `reintentar`: verifica lo mismo y, solo si la renovación NO se ve
 *   aplicada, genera una clave de idempotencia nueva y lanza la compra
 *   DESACOPLADA (202): el resultado llega por campana y tiempo real. Si el
 *   panel ya la mostraba aplicada, cierra la orden en vez de comprar un mes
 *   extra. Máximo una clave nueva cada 10 min por orden (409).
 * - `fallar`: saca la orden del limbo `paid` hacia `renewal_failed`, donde
 *   los cauces existentes la reembolsan o reintentan.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireApiUser("flujo")
    if (!user) return unauthorizedResponse()
    if (!isOwnerRole(user.role)) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "forbidden",
            message: "Solo un administrador puede resolver renovaciones atascadas.",
          },
        },
        { status: 403 }
      )
    }

    const body = (await request.json().catch(() => null)) as {
      accion?: unknown
    } | null
    const accion = body?.accion
    if (
      typeof accion !== "string" ||
      !(ACCIONES_ATASCO as readonly string[]).includes(accion)
    ) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "invalid_action",
            message: "La acción debe ser confirmar, reintentar o fallar.",
          },
        },
        { status: 422 }
      )
    }

    const { id } = await params
    const result = await resolverRenovacionAtascada(id, accion as AccionAtasco, {
      id: user.id,
      tenantId: user.tenantId ?? null,
    })
    return Response.json(
      { ok: true, data: result },
      // El reintento corre desacoplado: la compra al panel tarda minutos.
      { status: result.resultado === "en_curso" ? 202 : 200 }
    )
  } catch (error) {
    if (error instanceof FlujoApiError) return flujoErrorResponse(error)
    return mpErrorResponse(error)
  }
}
