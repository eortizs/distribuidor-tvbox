import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { listDestinatariosPostIt } from "@/server/postit/repository"

/**
 * GET /api/postit/contactos → cuentas del tenant con WhatsApp registrado.
 * Solo propietario (mismo alcance que la página): el broadcast es una
 * herramienta del dueño.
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
    const contactos = await listDestinatariosPostIt()
    return Response.json(
      { ok: true, data: contactos },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
