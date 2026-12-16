import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import { leerKiosco } from "@/server/reloj-checador/kiosco"
import {
  NO_STORE_HEADERS,
  hostDe,
  ipRealDe,
  relojMissLimiter,
  tenantDeHost,
} from "@/server/reloj-checador/publico"

/**
 * GET /api/reloj-checador/kiosco/trabajadores?token=<kiosco>
 *
 * PÚBLICA (pantalla del kiosco): punto activo + padrón ACTIVO (nombre
 * visible y si ya tiene PIN). Sin token válido o en host ajeno → 404 sin
 * oráculo (el fallo consume cupo de IP).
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
    const tenantDelHost = await tenantDeHost(hostDe(request))
    if (tenantDelHost === null) {
      return Response.json(
        { ok: false, error: { code: "no_disponible", message: "Este kiosco no está disponible." } },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }
    const lectura = await leerKiosco(token)
    if (lectura.estado === "no_disponible") {
      relojMissLimiter.register(ip)
      return Response.json(
        { ok: false, error: { code: "no_disponible", message: "Este kiosco no está disponible." } },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }
    return Response.json(
      {
        ok: true,
        data: {
          puntoNombre: lectura.puntoNombre,
          puntoId: lectura.puntoId,
          trabajadores: lectura.trabajadores,
        },
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
