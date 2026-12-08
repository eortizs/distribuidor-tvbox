import { isOwnerRole } from "@/server/auth/types"
import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { usdAMxn } from "@/server/banxico"
import {
  obtenerSaldoCuenta,
  puedeForzarSaldo,
  type SaldoEstado,
} from "@/server/videos/saldo"

interface SaldoData {
  /** Solo el propietario ve el saldo: la cuenta de fal la paga él. */
  visible: boolean
  estado: SaldoEstado
  saldoUsd: number | null
  saldoMxn: number | null
  moneda: string | null
  username: string | null
  consultadoAt: string | null
}

const NO_VISIBLE: SaldoData = {
  visible: false,
  estado: "no_configurado",
  saldoUsd: null,
  saldoMxn: null,
  moneda: null,
  username: null,
  consultadoAt: null,
}

/**
 * Saldo actual de la cuenta de fal (créditos disponibles). Se lee en vivo
 * de fal —cacheado 60 s en el servidor— para que la cifra se actualice
 * después de cada generación. `?forzar=1` salta la caché (botón
 * «Actualizar» y cierre de un turno), con tope de 6 por minuto y usuario.
 */
export async function GET(request: Request) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const headers = { "Cache-Control": "no-store" }
    if (!isOwnerRole(user.role)) {
      return Response.json({ ok: true, data: NO_VISIBLE }, { headers })
    }

    const forzar =
      new URL(request.url).searchParams.get("forzar") === "1"
    if (forzar && !puedeForzarSaldo(user.id)) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "limite_saldo",
            message: "Espera un momento antes de volver a actualizar el saldo.",
          },
        },
        { status: 429, headers }
      )
    }

    const saldo = await obtenerSaldoCuenta({ forzar })
    const saldoMxn =
      saldo.saldoUsd !== null ? await usdAMxn(saldo.saldoUsd) : null
    const data: SaldoData = {
      visible: true,
      estado: saldo.estado,
      saldoUsd: saldo.saldoUsd,
      saldoMxn,
      moneda: saldo.moneda,
      username: saldo.username,
      consultadoAt: saldo.consultadoAt,
    }
    return Response.json({ ok: true, data }, { headers })
  } catch (error) {
    return errorResponse(error)
  }
}
