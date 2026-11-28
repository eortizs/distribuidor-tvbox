import { NOTAS_TITULO_LLM_MIN } from "@/lib/notas"
import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import {
  checkRateLimitTitulo,
  generarTituloNota,
  limpiarCuerpoTitulo,
} from "@/server/notas/llm"
import { AppError } from "@/server/umejson/types"

/**
 * POST /api/notas/titulo { body } → { title } redactado por LLM. Solo
 * lectura: no toca la base; el editor decide si adopta el título (el
 * usuario sigue pudiendo escribir el suyo). Sin modelo configurado o con
 * el proveedor caído responde error y el cliente conserva su provisional
 * local (primera línea).
 */
export async function POST(request: Request) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    if (!checkRateLimitTitulo(user.id)) {
      throw new AppError(
        429,
        "rate_limited",
        "Has alcanzado el límite de títulos por minuto. Inténtalo de nuevo en un momento."
      )
    }

    const body = await readJsonBody(request)
    if (!body.ok) return body.response

    const texto = limpiarCuerpoTitulo((body.body as { body?: unknown }).body)
    if (texto === null) {
      throw new AppError(
        422,
        "invalid_request",
        `Escribe al menos ${NOTAS_TITULO_LLM_MIN} caracteres de texto para generar el título.`
      )
    }

    const title = await generarTituloNota(texto, request.signal)

    return Response.json(
      { ok: true, data: { title } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
