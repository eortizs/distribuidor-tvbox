import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { isOwnerRole } from "@/server/auth/types"
import {
  normalizarFiltrosBitacora,
  RELOJ_LISTA_DEFAULT,
  RELOJ_LISTA_MAX,
} from "@/lib/reloj-checador"
import {
  contarBitacora,
  listarBitacora,
} from "@/server/reloj-checador/repository"
import { obtenerRegistroPorSolicitud } from "@/server/reloj-pro/consultas"
import {
  permitirLecturaDispositivo,
  requireDispositivo,
} from "@/server/reloj-pro/auth"
import { esSolicitudIdValida, filaReducidaDe } from "@/server/reloj-pro/forma"
import { runWithTenant } from "@/server/tenant/context"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

function respuesta429(): Response {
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

/**
 * GET /api/reloj-pro/v1/registros?desde=&hasta=&limit=&solicitudId= →
 * { items, total }. La SUCURSAL ve SOLO sus registros (`soloUserId`
 * impuesto en servidor); el propietario ve todo el tenant. Para el
 * trabajador la forma es REDUCIDA (folio, punto, fecha y hora en CDMX,
 * método, distancia y fueraDeRadio). Con `solicitudId` (UUID) resuelve el
 * registro nacido de ese intento — folio y hora para un `ya_registrado` de
 * la cola sin conexión.
 *
 * El POST (registro por QR) fue RETIRADO con el QR del panel (plan
 * reloj-checador-entrada-salida-ubicacion): el registro de la app de Pro
 * vive en POST /api/reloj-pro/v1/registros-ubicacion (ubicación dentro del
 * radio).
 */
export async function GET(request: Request) {
  try {
    await connection()
    const guardia = await requireDispositivo(request)
    if (!guardia.ok) return guardia.response
    const { ctx } = guardia
    if (!permitirLecturaDispositivo(ctx.deviceId)) return respuesta429()

    const params = new URL(request.url).searchParams
    const soloUserId = isOwnerRole(ctx.role) ? null : ctx.userId

    const solicitudId = (params.get("solicitudId") ?? "").trim()
    if (solicitudId.length > 0) {
      if (!esSolicitudIdValida(solicitudId)) {
        throw new AppError(
          422,
          "solicitud_invalida",
          "El identificador de la solicitud no es válido."
        )
      }
      const registro = await runWithTenant(ctx.tenantId, () =>
        obtenerRegistroPorSolicitud(ctx.userId, solicitudId)
      )
      return Response.json(
        { ok: true, data: { items: registro ? [registro] : [], total: registro ? 1 : 0 } },
        NO_STORE
      )
    }

    const filtros = normalizarFiltrosBitacora({
      desde: params.get("desde") ?? undefined,
      hasta: params.get("hasta") ?? undefined,
    })
    if (!filtros.ok) {
      throw new AppError(422, "filtros_invalidos", filtros.error)
    }
    const limit =
      Number(params.get("limit")) > 0
        ? Math.min(Math.trunc(Number(params.get("limit"))), RELOJ_LISTA_MAX)
        : RELOJ_LISTA_DEFAULT

    const { items, total } = await runWithTenant(ctx.tenantId, async () => {
      const [filas, total] = await Promise.all([
        listarBitacora(filtros.filtros, { limit, soloUserId }),
        contarBitacora(filtros.filtros, { soloUserId }),
      ])
      return {
        items: isOwnerRole(ctx.role)
          ? filas
          : filas.map((fila) => filaReducidaDe(fila)),
        total,
      }
    })

    return Response.json({ ok: true, data: { items, total } }, NO_STORE)
  } catch (error) {
    return errorResponse(error)
  }
}
