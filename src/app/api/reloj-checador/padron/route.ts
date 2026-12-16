import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import {
  cambiarEstatus,
  darDeAlta,
  listarCuentasFueraDelPadron,
  listarPadron,
  restablecerDispositivo,
} from "@/server/reloj-checador/trabajadores"

/**
 * Padrón de trabajadores del reloj checador (SOLO propietario):
 *   GET   → { padron, disponibles } (padrón + cuentas aún no dadas de alta)
 *   POST  → alta { userId }
 *   PATCH → { id, accion: "activar" | "desactivar" | "restablecer-dispositivo",
 *             version } (CAS; 409 con la fila vigente en details)
 * El modo BLINDADO solo registra a quien está activo en este padrón.
 */
export async function GET() {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }
    const [padron, disponibles] = await Promise.all([
      listarPadron(),
      listarCuentasFueraDelPadron(),
    ])
    return Response.json(
      { ok: true, data: { padron, disponibles } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}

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
    const userId = (body.body as { userId?: unknown } | null)?.userId
    if (typeof userId !== "string" || userId.length === 0) {
      throw new AppError(422, "cuenta_invalida", "Elige la cuenta a dar de alta.")
    }
    const trabajador = await darDeAlta(userId, admin.id)
    return Response.json(
      { ok: true, data: { trabajador } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}

const ACCIONES = new Set(["activar", "desactivar", "restablecer-dispositivo"])

export async function PATCH(request: Request) {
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
    const crudo = (body.body ?? {}) as {
      id?: unknown
      accion?: unknown
      version?: unknown
    }
    const id = typeof crudo.id === "string" ? crudo.id : ""
    const accion = typeof crudo.accion === "string" ? crudo.accion : ""
    const version = Number(crudo.version)
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
      !ACCIONES.has(accion) ||
      !Number.isInteger(version) ||
      version < 1
    ) {
      throw new AppError(422, "peticion_invalida", "La petición del padrón no es válida.")
    }
    const trabajador =
      accion === "restablecer-dispositivo"
        ? await restablecerDispositivo(id, version, admin.id)
        : await cambiarEstatus(id, accion === "activar", version, admin.id)
    return Response.json(
      { ok: true, data: { trabajador } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
