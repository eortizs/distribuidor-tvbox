import { isOwnerRole } from "@/server/auth/types"
import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { mpErrorResponse } from "@/server/mercadopago/errors"
import { listarRenovacionesAtascadas } from "@/server/mercadopago/renewal-stuck"

/**
 * Renovaciones ATASCADAS (solo admin): órdenes cobradas cuya renovación no
 * llega a un estado terminal y que el detector ya avisó — el limbo `paid`
 * que antes solo se descubría cuando el comprador reclamaba. Alimenta la
 * sección «Renovaciones atascadas» de /clientes, donde el admin las resuelve
 * (`POST /api/mercadopago/orders/[id]/stuck`).
 */
export async function GET() {
  try {
    const user = await requireApiUser("flujo")
    if (!user) return unauthorizedResponse()
    if (!isOwnerRole(user.role)) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "forbidden",
            message: "Solo un administrador puede revisar renovaciones atascadas.",
          },
        },
        { status: 403 }
      )
    }

    const orders = await listarRenovacionesAtascadas()
    return Response.json(
      { ok: true, data: { orders } },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return mpErrorResponse(error)
  }
}
