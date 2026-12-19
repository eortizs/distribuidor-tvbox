import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import {
  permitirLecturaDispositivo,
  requireDispositivo,
} from "@/server/reloj-pro/auth"
import { usuariosConRegistroEnRango } from "@/server/reloj-pro/consultas"
import { listDestinatariosPostIt } from "@/server/postit/repository"
import {
  listarBitacora,
  type OpcionesBitacora,
} from "@/server/reloj-checador/repository"
import {
  diaCdmxHoy,
  rangoDiaCdmx,
  RELOJ_LISTA_MAX,
  type FiltrosBitacoraNormalizados,
} from "@/lib/reloj-checador"
import { runWithTenant } from "@/server/tenant/context"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

const FILTROS_VACIOS: FiltrosBitacoraNormalizados = {
  nombre: null,
  desdeIso: null,
  hastaIso: null,
  puntoId: null,
  metodo: null,
  tipo: null,
  soloAnomalias: false,
}

const OPCIONES_ULTIMOS: OpcionesBitacora = { limit: 20 }

/**
 * GET /api/reloj-pro/v1/resumen → { hoy, sinRegistrar, ultimos } (SOLO
 * propietario). `hoy`: registros del día en CDMX (rango del día con
 * `RELOJ_TZ`). `sinRegistrar`: cuentas del tenant con WhatsApp registrado
 * (`listDestinatariosPostIt`) menos quienes YA registraron hoy — el cruce
 * usa `usuariosConRegistroEnRango` porque `FilaBitacora` no lleva
 * `user_id`. `ultimos`: los últimos 20 movimientos del tenant.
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

    const dia = diaCdmxHoy()
    const rango = rangoDiaCdmx(dia)
    const filtrosHoy: FiltrosBitacoraNormalizados = {
      ...FILTROS_VACIOS,
      desdeIso: rango.desdeIso,
      hastaIso: rango.hastaIso,
    }

    const { itemsHoy, ultimos, sinRegistrar } = await runWithTenant(
      ctx.tenantId,
      async () => {
        const [itemsHoy, ultimos, registradosHoy, trabajadores] =
          await Promise.all([
            listarBitacora(filtrosHoy, { limit: RELOJ_LISTA_MAX }),
            listarBitacora(FILTROS_VACIOS, OPCIONES_ULTIMOS),
            usuariosConRegistroEnRango(rango.desdeIso, rango.hastaIso),
            listDestinatariosPostIt(),
          ])
        return {
          itemsHoy,
          ultimos,
          sinRegistrar: trabajadores.filter(
            (trabajador) => !registradosHoy.has(trabajador.id)
          ),
        }
      }
    )

    return Response.json(
      {
        ok: true,
        data: {
          hoy: { dia, items: itemsHoy },
          sinRegistrar,
          ultimos,
        },
      },
      NO_STORE
    )
  } catch (error) {
    return errorResponse(error)
  }
}
