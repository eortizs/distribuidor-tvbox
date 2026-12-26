import { NextResponse, connection, type NextRequest } from "next/server"

import { errorResponse, readJsonBody } from "@/server/http"
import { atenderDelegacionVoz } from "@/server/peoplecheck/voz"
import { secretoVozValido } from "@/server/peoplecheck/voz-secret"

/*
 * POST /api/peoplecheck/voz/delegacion — endpoint INTERNO que llama el relay
 * de voz (servicio `peoplecheck-voz`, en la misma máquina) como respaldo si
 * el contexto completo no se pudo precargar en la sesión GPT-Live (modo
 * delegación). Exige el secreto compartido `x-peoplecheck-voz-secret`
 * (comparación en tiempo constante); sin secreto válido responde 401. Body
 * máximo 8 KB; nada se persiste. El relay lo invoca por 127.0.0.1, por eso no
 * se exige el host peoplecheck.app (sí la config pública).
 */

function sinCache(response: Response): Response {
  response.headers.set("Cache-Control", "no-store")
  return response
}

export async function POST(request: NextRequest) {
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

  const parsed = await readJsonBody(request, 8 * 1024)
  if (!parsed.ok) return sinCache(parsed.response)

  const body = parsed.body
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      {
        ok: false,
        error: { code: "pregunta_invalida", message: "Solicitud inválida." },
      },
      { status: 422, headers: { "Cache-Control": "no-store" } }
    )
  }
  const { pregunta, historial } = body as {
    pregunta?: unknown
    historial?: unknown
  }

  try {
    const resultado = await atenderDelegacionVoz({
      pregunta: typeof pregunta === "string" ? pregunta : "",
      historial,
      signal: request.signal,
    })
    return NextResponse.json(
      { ok: true, data: resultado },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return sinCache(errorResponse(error))
  }
}
