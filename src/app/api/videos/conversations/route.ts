import { isOwnerRole } from "@/server/auth/types"
import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import {
  contarTurnosUltimaHora,
  gastoUltimos30Dias,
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

    const [conversaciones, turnos, gasto] = await Promise.all([
      listarConversaciones(user.id),
      contarTurnosUltimaHora(user.id),
      gastoUltimos30Dias(user.id),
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
            presupuestoUsd: presupuestoUsd(),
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
