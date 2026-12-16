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
 * GET /api/reloj-checador/trabajadores → cuentas del tenant con WhatsApp
 * registrado (la MISMA fuente que los destinatarios del post-it): el
 * diálogo «Registrar manualmente» solo ofrece a quien puede quedar
 * registrado en la bitácora. SOLO propietario.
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

    const trabajadores = await listDestinatariosPostIt()
    return Response.json(
      { ok: true, data: { items: trabajadores } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
