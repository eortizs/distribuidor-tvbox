import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { obtenerVocesDeModelo } from "@/server/videos/modelos"
import { esIdDeModelo } from "@/lib/video-storyboard"

/**
 * Voces que acepta un modelo de voz del catálogo (`valores`; null si no se
 * conocen y el usuario captura el Voice ID a mano) y su voz por defecto.
 */
export async function GET(request: Request) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const modelo = new URL(request.url).searchParams.get("modelo") ?? ""
    if (!esIdDeModelo(modelo)) {
      throw new AppError(422, "modelo_invalido", "El modelo no es válido.")
    }

    const voces = await obtenerVocesDeModelo(modelo)
    return Response.json(
      {
        ok: true,
        data: { valores: voces.valores, valorPorDefecto: voces.valorPorDefecto },
      },
      { headers: { "Cache-Control": "private, max-age=3600" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
