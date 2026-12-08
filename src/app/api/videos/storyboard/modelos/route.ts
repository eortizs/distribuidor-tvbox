import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { obtenerCatalogoAudio } from "@/server/videos/modelos"

/**
 * Catálogo de audio del Storyboard: modelos de voz (texto a voz) y de
 * música que el agente de fal puede usar. Es de la cuenta, no del usuario;
 * el navegador lo cachea cinco minutos.
 */
export async function GET() {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const catalogo = await obtenerCatalogoAudio()
    return Response.json(
      { ok: true, data: catalogo },
      { headers: { "Cache-Control": "private, max-age=300" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
