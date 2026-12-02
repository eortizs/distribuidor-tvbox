import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { createWhatsAppPairingLink } from "@/server/whatsapp/gateway"
import { pairingLinkPath } from "@/lib/whatsapp-pairing-link"

/**
 * Enlace PÚBLICO del QR de vinculación (solo admin): abre el QR vivo en otro
 * dispositivo, sin iniciar sesión — para el dueño que solo tiene a mano el
 * teléfono con el WhatsApp del negocio (no puede escanear su propia pantalla
 * y WhatsApp Business no ofrece «Vincular con número de teléfono»).
 *
 * Mismo arranque de sesión que «Mostrar QR»; devuelve la RUTA (el cliente le
 * antepone su propio origen: siempre el host del tenant). Token de 256 bits,
 * un enlace vivo por tenant, 10 minutos de vigencia y sellado al vincular o
 * revocar; la página solo sirve el QR en el host del PROPIO tenant.
 */
export async function POST() {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }

    const link = await createWhatsAppPairingLink(admin.tenantId ?? "")
    if (!link) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "whatsapp_qr_no_disponible",
            message:
              "No hay QR activo: la sesión ya puede estar vinculada o el gateway no está conectando.",
          },
        },
        { status: 404 }
      )
    }

    return Response.json(
      {
        ok: true,
        data: {
          path: pairingLinkPath(link.token),
          expiresInSeconds: Math.max(1, Math.round((link.expiresAt - Date.now()) / 1000)),
        },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
