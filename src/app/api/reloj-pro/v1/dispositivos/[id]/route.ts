import { connection } from "next/server"

import { errorResponse } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { isOwnerRole } from "@/server/auth/types"
import { requireDispositivo, revocarDispositivo } from "@/server/reloj-pro/auth"
import { runWithTenant } from "@/server/tenant/context"

type RouteContext = { params: Promise<{ id: string }> }

const NO_STORE = { headers: { "Cache-Control": "private, no-store" } } as const

/**
 * DELETE /api/reloj-pro/v1/dispositivos/[id] → { revocado: true }. Dueño o
 * EL PROPIO dispositivo: el propietario revoca cualquiera del tenant; una
 * sucursal solo el suyo (403 en otro caso). 404 sin oráculo para ids
 * ajenos (RLS acota el UPDATE).
 */
export async function DELETE(request: Request, contexto: RouteContext) {
  try {
    await connection()
    const guardia = await requireDispositivo(request)
    if (!guardia.ok) return guardia.response
    const { ctx } = guardia

    const { id } = await contexto.params
    if (!isOwnerRole(ctx.role) && id !== ctx.deviceId) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "forbidden",
            message: "Solo el propietario puede revocar otros dispositivos.",
          },
        },
        { status: 403 }
      )
    }

    const revocado = await runWithTenant(ctx.tenantId, () =>
      revocarDispositivo(ctx.tenantId, id)
    )
    if (!revocado) {
      throw new AppError(
        404,
        "not_found",
        "El dispositivo indicado no existe o ya estaba revocado."
      )
    }

    return Response.json({ ok: true, data: { revocado: true } }, NO_STORE)
  } catch (error) {
    return errorResponse(error)
  }
}
