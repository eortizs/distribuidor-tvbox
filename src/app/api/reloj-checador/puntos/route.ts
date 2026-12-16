import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { listarPuntos } from "@/server/reloj-checador/repository"
import { validarPuntoInput } from "@/lib/reloj-checador"
import { crearPunto } from "@/server/reloj-checador/repository"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

/**
 * Puntos de acceso del reloj checador (RLS): GET para cualquier cuenta con
 * el módulo visible; POST SOLO del propietario (el dueño configura los
 * puntos; la sucursal que lo tenga visible solo abre la pantalla del QR y
 * ve sus registros).
 */

/** GET → puntos del tenant (activos primero). */
export async function GET() {
  try {
    await connection()
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()

    const puntos = await listarPuntos()
    return Response.json(
      { ok: true, data: { items: puntos } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}

/** POST → nuevo punto (solo propietario). */
export async function POST(request: Request) {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }

    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const validacion = validarPuntoInput(body.body as Record<string, unknown>)
    if (!validacion.ok) {
      throw new AppError(422, validacion.code, validacion.error)
    }
    const punto = await crearPunto(validacion.punto, admin.id)
    return Response.json(
      { ok: true, data: punto },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
