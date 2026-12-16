import { connection } from "next/server"

import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { permitirReloj } from "@/server/reloj-checador/rate"
import { emitirToken } from "@/server/reloj-checador/repository"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST /api/reloj-checador/qr { puntoId } → { token, emitidoAt, expiraAt,
 * punto }. La pantalla del punto lo pide cada 30 s (el servidor reutiliza
 * el token emitido hace < 30 s: dos pantallas del mismo punto muestran el
 * mismo QR). Tope 30/min por usuario. Cualquier cuenta con el módulo
 * visible; 422 si el punto está inactivo, 404 sin oráculo (RLS).
 */
export async function POST(request: Request) {
  try {
    await connection()
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()

    if (!permitirReloj(user.id, "qr")) {
      throw new AppError(
        429,
        "limite_qr",
        "Demasiadas peticiones del QR; espera un momento."
      )
    }

    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const puntoId =
      typeof (body.body as { puntoId?: unknown } | null)?.puntoId === "string"
        ? ((body.body as { puntoId: string }).puntoId.trim())
        : ""
    if (!UUID_RE.test(puntoId)) {
      throw new AppError(
        422,
        "punto_invalido",
        "El punto de acceso indicado no es válido."
      )
    }

    const emitido = await emitirToken(puntoId)
    return Response.json(
      {
        ok: true,
        data: {
          token: emitido.token,
          emitidoAt: emitido.emitidoAt,
          expiraAt: emitido.expiraAt,
          punto: emitido.punto,
        },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
