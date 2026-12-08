import { isOwnerRole } from "@/server/auth/types"
import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { usdAMxn } from "@/server/banxico"
import {
  contarTurnosUltimaHora,
  gastoUltimos30Dias,
  gastoUltimos30DiasMxn,
  listarConversaciones,
} from "@/server/videos/repository"
import { conversacionParaUi } from "@/server/videos/ui"
import {
  presupuestoUsd,
  turnosPorHora,
  videosConfigurado,
} from "@/lib/videos"

/** Lista de conversaciones + topes de uso para que la UI los anticipe. */
export async function GET() {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const [conversaciones, turnos, gasto, gastoMxn, presupuestoMxn] =
      await Promise.all([
        listarConversaciones(user.id),
        contarTurnosUltimaHora(user.id),
        gastoUltimos30Dias(user.id),
        gastoUltimos30DiasMxn(user.id),
        // Presupuesto en pesos al TC FIX actual (misma conversión del
        // runner); null sin tasa disponible y la UI lo dice.
        usdAMxn(presupuestoUsd()),
      ])

    return Response.json(
      {
        ok: true,
        data: {
          configurado: videosConfigurado(),
          conversaciones: conversaciones.map(conversacionParaUi),
          usage: {
            turnosUltimaHora: turnos,
            limiteTurnos: turnosPorHora(),
            gasto30dUsd: gasto,
            gasto30dMxn: gastoMxn,
            presupuestoUsd: presupuestoUsd(),
            presupuestoMxn,
            exento: isOwnerRole(user.role),
          },
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
