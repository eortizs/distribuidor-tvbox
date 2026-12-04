import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { listEnviosPostIt } from "@/server/postit/repository"

/**
 * GET /api/postit/envios → últimas filas de `wa_outbox` kind='postit' con
 * su estado real de entrega (pending/sending/sent/failed). El panel sondea
 * tras un broadcast para mostrar el avance sin tiempo real.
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
    const envios = await listEnviosPostIt()
    return Response.json(
      { ok: true, data: envios },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
