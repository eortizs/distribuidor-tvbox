import { NextResponse, connection, type NextRequest } from "next/server"

import { obtenerTextoGuiaVoz } from "@/server/peoplecheck/voz"
import { secretoVozValido } from "@/server/peoplecheck/voz-secret"

/*
 * GET /api/peoplecheck/voz/guia?slug=… — endpoint INTERNO (secreto
 * compartido) que llama el relay de voz cuando Celeste pide el detalle de una
 * guía del blog con la herramienta `consultar_guia` (el contexto de sesión
 * reducido solo trae el índice). Valida la forma del slug y su existencia
 * contra BLOG_POSTS: slug malformado o vacío → 422; inexistente → 404 SIN
 * oráculo (misma respuesta para cualquier slug desconocido). Nunca se expone
 * al navegador.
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

  const slug = request.nextUrl.searchParams.get("slug") ?? ""
  const guia = obtenerTextoGuiaVoz(slug)
  if (!guia) {
    const existeForma = slug.trim().length > 0
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: existeForma ? "guia_no_encontrada" : "slug_invalido",
          message: "La guía solicitada no existe.",
        },
      },
      {
        status: existeForma ? 404 : 422,
        headers: { "Cache-Control": "no-store" },
      }
    )
  }

  return NextResponse.json(
    { ok: true, data: guia },
    { headers: { "Cache-Control": "no-store" } }
  )
}
