import { connection, type NextRequest } from "next/server"

import {
  shortLinkIp,
  withShortLinkHeaders,
} from "@/server/links-pago/short-link-guard"
import { requestHost } from "@/server/tenant/request-host"
import { loadPublicPairing } from "@/server/whatsapp/pairing-public"

/**
 * Sondeo PÚBLICO del enlace del QR de vinculación: lo llama la página
 * `/vincular-whatsapp/<token>` cada 5 s. El token es la credencial (256 bits,
 * 10 minutos, un enlace vivo por tenant) y solo responde en el host del
 * PROPIO tenant; los fallos pasan por el mismo cubo anti-enumeración que el
 * shortener. Devuelve el estado: QR vigente (`waiting`), ya vinculado
 * (`linked`) o revocada (`revoked`).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  // cacheComponents: sin esto la ruta se prerenderiza en el build.
  await connection()
  const { token } = await params
  const result = await loadPublicPairing({
    token,
    host: await requestHost(),
    ip: shortLinkIp(request),
  })

  if (result.status !== 200) {
    return withShortLinkHeaders(
      Response.json(
        {
          ok: false,
          error: {
            code: result.status === 429 ? "too_many_requests" : "pairing_link_invalid",
            message:
              result.status === 429
                ? "Demasiadas consultas. Espera unos segundos e inténtalo de nuevo."
                : "Este enlace de vinculación no existe o ya venció.",
          },
        },
        { status: result.status }
      )
    )
  }

  return withShortLinkHeaders(
    Response.json({ ok: true, data: result.pairing }, { status: 200 })
  )
}
