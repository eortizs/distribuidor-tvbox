import { connection } from "next/server"

import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { listDestinatariosPostIt } from "@/server/postit/repository"

/**
 * GET /api/postit/contactos → cuentas del tenant con WhatsApp registrado
 * (mismo alcance que la página; RLS acota por tenant).
 */
export async function GET() {
  try {
    await connection()
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const contactos = await listDestinatariosPostIt()
    return Response.json(
      { ok: true, data: contactos },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
