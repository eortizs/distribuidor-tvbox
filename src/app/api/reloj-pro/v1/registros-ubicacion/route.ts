import { connection } from "next/server"

import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { validarTipoRegistro } from "@/lib/reloj-checador"
import { registrarPorUbicacion } from "@/server/reloj-checador/repository"
import {
  permitirRegistroDispositivo,
  requireDispositivo,
} from "@/server/reloj-pro/auth"
import {
  esSolicitudIdValida,
  validarCoordenadas,
  validarPrecisionM,
} from "@/server/reloj-pro/forma"
import { runWithTenant } from "@/server/tenant/context"

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

/**
 * POST /api/reloj-pro/v1/registros-ubicacion { lat, lng, precisionM?,
 * solicitudId, tipo? } → ResultadoRegistroUbicacion (HTTP 200 para
 * resultados de negocio: registrado / ya_registrado / muy_pronto /
 * sin_punto / enfriamiento / …). Registra en el punto activo con
 * coordenadas más cercano dentro de su radio (`registrarPorUbicacion`):
 * AQUÍ la ubicación SÍ es obligatoria y finita/en rango — sin ella no hay
 * punto que elegir. `tipo` opcional («entrada»|«salida», fail-closed 422
 * `tipo_invalido`): entra al enfriamiento de 2 h AL MISMO tipo, así que una
 * entrada no bloquea la salida del mismo turno. Identidad impuesta en
 * servidor (cuenta del token); sin WhatsApp → 422.
 */
export async function POST(request: Request) {
  try {
    await connection()
    const guardia = await requireDispositivo(request)
    if (!guardia.ok) return guardia.response
    const { ctx } = guardia
    if (!permitirRegistroDispositivo(ctx.deviceId)) {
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

    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const data = (body.body ?? {}) as Record<string, unknown>

    const solicitudId = typeof data.solicitudId === "string" ? data.solicitudId.trim() : ""
    if (!esSolicitudIdValida(solicitudId)) {
      throw new AppError(
        422,
        "solicitud_invalida",
        "El identificador de la solicitud no es válido."
      )
    }
    const coords = validarCoordenadas(data.lat, data.lng, { requeridas: true })
    if (!coords.ok) {
      throw new AppError(422, coords.code, coords.error)
    }
    const precision = validarPrecisionM(data.precisionM)
    if (!precision.ok) {
      throw new AppError(422, precision.code, precision.error)
    }
    let tipo: "entrada" | "salida" | null = null
    if (data.tipo !== undefined && data.tipo !== null) {
      const resultadoTipo = validarTipoRegistro(data.tipo)
      if (!resultadoTipo.ok) {
        throw new AppError(422, resultadoTipo.code, resultadoTipo.error)
      }
      tipo = resultadoTipo.tipo
    }
    if (!ctx.phone) {
      throw new AppError(
        422,
        "sin_whatsapp",
        "Tu cuenta no tiene WhatsApp registrado; pide que lo registren en el panel para poder checar."
      )
    }

    const resultado = await runWithTenant(ctx.tenantId, () =>
      registrarPorUbicacion({
        phone: ctx.phone as string,
        userId: ctx.userId,
        lat: coords.lat as number,
        lng: coords.lng as number,
        precisionM: precision.precisionM,
        tipo,
        pushName: null,
        username: ctx.username,
        messageId: solicitudId,
      })
    )

    return Response.json({ ok: true, data: resultado }, NO_STORE)
  } catch (error) {
    return errorResponse(error)
  }
}
