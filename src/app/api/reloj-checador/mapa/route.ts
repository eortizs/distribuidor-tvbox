import { connection } from "next/server"

import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { permitirReloj } from "@/server/reloj-checador/rate"
import { resolverEnlaceMapa } from "@/server/reloj-checador/mapa"

/**
 * POST /api/reloj-checador/mapa { enlace } → { lat, lng, fuente }. Campo
 * asistido del punto de acceso: el usuario pega un enlace de Google Maps y
 * el servidor devuelve las coordenadas (determinista; el enlace corto se
 * abre UNA vez para leer el redirect — solo al host del acortador). Tope
 * 20/min por usuario; 422 honesto si el enlace no trae coordenadas.
 */
export async function POST(request: Request) {
  try {
    await connection()
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()

    if (!permitirReloj(user.id, "mapa")) {
      throw new AppError(
        429,
        "limite_mapa",
        "Demasiados enlaces seguidos; espera un momento."
      )
    }

    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const enlace = (body.body as { enlace?: unknown } | null)?.enlace
    if (typeof enlace !== "string" || enlace.trim().length === 0) {
      throw new AppError(
        422,
        "enlace_requerido",
        "Pega el enlace de Google Maps para extraer las coordenadas."
      )
    }

    const coordenadas = await resolverEnlaceMapa(enlace)
    return Response.json(
      { ok: true, data: coordenadas },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
