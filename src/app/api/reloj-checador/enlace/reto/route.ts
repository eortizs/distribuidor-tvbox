import { connection } from "next/server"

import { AppError } from "@/server/umejson/types"
import { errorResponse } from "@/server/http"
import { abrirEnlace, type ResultadoApertura } from "@/server/reloj-checador/enlaces"
import {
  NO_STORE_HEADERS,
  hostDe,
  ipRealDe,
  relojMissLimiter,
  tenantDeHost,
} from "@/server/reloj-checador/publico"

/**
 * GET /api/reloj-checador/enlace/reto?token=<enlace>&sesion=<opcional>
 *
 * PÚBLICA (página de captura blindada): abre el enlace efímero de un solo
 * uso y devuelve la sesión de captura con el RETO que el dispositivo firma.
 * Con `sesion` retoma la sesión viva del MISMO navegador (recarga). Fallos:
 * vencido (200 con estado), token inválido/host ajeno → 404 sin oráculo
 * (solo los fallos consumen el cupo de la IP), 429 con el cupo agotado.
 */
export async function GET(request: Request) {
  try {
    await connection()
    const ip = ipRealDe(request)
    if (relojMissLimiter.limited(ip)) {
      return Response.json(
        { ok: false, error: { code: "demasiadas_consultas", message: "Espera unos segundos e inténtalo de nuevo." } },
        { status: 429, headers: NO_STORE_HEADERS }
      )
    }
    const url = new URL(request.url)
    const token = (url.searchParams.get("token") ?? "").trim()
    const sesion = (url.searchParams.get("sesion") ?? "").trim()

    const tenantDelHost = await tenantDeHost(hostDe(request))
    if (tenantDelHost === null) {
      return Response.json(
        { ok: false, error: { code: "no_encontrado", message: "Este enlace de registro no existe o ya no está vigente." } },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }

    const resultado: ResultadoApertura = await abrirEnlace(
      token,
      sesion.length > 0 ? sesion : undefined,
      tenantDelHost
    )
    if (resultado.estado === "invalido") {
      // Token sin forma válida o de otro tenant (la apertura falla cerrada):
      // mismo 404 sin oráculo; el fallo consume cupo.
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "no_encontrado", message: "Este enlace de registro no existe o ya no está vigente." } },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }
    if (resultado.estado === "vencido") {
      return Response.json(
        { ok: true, data: { estado: "vencido" } },
        { headers: NO_STORE_HEADERS }
      )
    }
    return Response.json(
      { ok: true, data: { estado: "ok", sesion: resultado.sesion } },
      { headers: NO_STORE_HEADERS }
    )
  } catch (error) {
    if (error instanceof AppError) return errorResponse(error)
    return Response.json(
      { ok: false, error: { code: "error", message: "No se pudo preparar la captura; inténtalo de nuevo." } },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
