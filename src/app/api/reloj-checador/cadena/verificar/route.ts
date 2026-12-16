import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { verificarCadena, type ResultadoVerificacionCadena } from "@/server/reloj-checador/cadena"
import { permitirReloj } from "@/server/reloj-checador/rate"

/**
 * GET /api/reloj-checador/cadena/verificar?desde=<uuid opcional>
 *
 * SOLO propietario, 6/min: verifica la cadena de integridad de la bitácora
 * por PORCIONES (5 000 filas por llamada); `desde` retoma la verificación
 * partida (el cliente puede encadenar llamadas). Devuelve el estado del
 * ancla, los podados y el primer defecto si la cadena rota.
 */
export async function GET(request: Request) {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }
    if (!permitirReloj(admin.id, "cadena")) {
      return Response.json(
        { ok: false, error: { code: "limite_verificacion", message: "Espera un momento antes de verificar de nuevo." } },
        { status: 429 }
      )
    }
    const url = new URL(request.url)
    const desde = (url.searchParams.get("desde") ?? "").trim()

    let resultado: ResultadoVerificacionCadena
    try {
      resultado = await verificarCadena({
        desde: desde.length > 0 ? desde : null,
        limite: 5_000,
      })
    } catch (error) {
      return errorResponse(error)
    }
    return Response.json(
      { ok: true, data: resultado },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
