import { NextResponse, connection, type NextRequest } from "next/server"

import { errorResponse } from "@/server/http"
import {
  obtenerContextoVozCompleto,
  obtenerContextoVozReducido,
} from "@/server/peoplecheck/voz"
import { secretoVozValido } from "@/server/peoplecheck/voz-secret"

/*
 * GET /api/peoplecheck/voz/contexto — endpoint INTERNO (secreto compartido)
 * que llama el relay de voz al abrir una sesión para precargar en Celeste el
 * conocimiento vigente y responder directo, sin delegar ni decir «un momento»
 * en cada turno. `?modo=reducido` (default) entrega el contexto de sesión
 * (~12k chars: precios, promo, rutas, notas e índice de guías — el cuerpo de
 * cada guía se pide bajo demanda con la herramienta consultar_guia);
 * `?modo=completo` queda SOLO para diagnóstico. Nunca se expone al navegador.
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

  const modo = request.nextUrl.searchParams.get("modo") ?? "reducido"

  try {
    const data =
      modo === "completo"
        ? await obtenerContextoVozCompleto()
        : await obtenerContextoVozReducido()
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
