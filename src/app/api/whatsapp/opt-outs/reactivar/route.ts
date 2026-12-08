import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import {
  reactivateWhatsAppOptOut,
} from "@/server/whatsapp/service"
import {
  isValidWhatsAppNumber,
  normalizeWhatsAppDigits,
} from "@/server/whatsapp/config"
import { AppError } from "@/server/umejson/types"

/**
 * Reactiva un número dado de baja (solo el propietario, y solo con el
 * consentimiento de su dueño). No envía nada: quien pidió la baja no
 * recibiría un aviso de la reactivación.
 */
export async function POST(request: Request) {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }

    const body = (await request.json().catch(() => null)) as {
      phone?: unknown
    } | null
    const phone =
      typeof body?.phone === "string" ? normalizeWhatsAppDigits(body.phone) : ""
    if (!isValidWhatsAppNumber(phone)) {
      throw new AppError(422, "whatsapp_opt_out_invalid", "El número no es válido.")
    }

    const reactivated = await reactivateWhatsAppOptOut(phone, admin.id)
    if (!reactivated) {
      throw new AppError(
        404,
        "whatsapp_opt_out_not_found",
        "El número no está dado de baja."
      )
    }

    return Response.json(
      { ok: true, data: { reactivated: true } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
