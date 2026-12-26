import { NextResponse, connection, type NextRequest } from "next/server"

import { errorResponse } from "@/server/http"
import { obtenerContextoVozCompleto } from "@/server/peoplecheck/voz"
import { secretoVozValido } from "@/server/peoplecheck/voz-secret"

/*
 * GET /api/peoplecheck/voz/contexto — endpoint INTERNO (secreto compartido)
 * que llama el relay al abrir una sesión de voz para precargar en GPT-Live el
 * conocimiento vigente COMPLETO de peoplecheck.app y responder directo, sin
 * delegar ni decir «un momento» en cada turno. Nunca se expone al navegador.
 */
export async function GET(request: NextRequest) {
  await connection()

  if (!secretoVozValido(request)) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: "no_autorizado", message: "No autorizado" },
      },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    )
  }

  try {
    const data = await obtenerContextoVozCompleto()
    return NextResponse.json(
      { ok: true, data },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    const response = errorResponse(error)
    response.headers.set("Cache-Control", "no-store")
    return response
  }
}
