import type { Metadata } from "next"

import {
  PostItView,
  type PostItContacto,
  type PostItEnvioVista,
} from "@/components/herramientas/postit/postit-view"
import { requireRole } from "@/server/auth/guards"
import { resolvePaymentOrderWhatsAppNumber } from "@/server/links-pago/wa-link"
import {
  leerTemplatePostIt,
  POSTIT_ANCHO_PX,
} from "@/server/postit/render"
import {
  listDestinatariosPostIt,
  listEnviosPostIt,
} from "@/server/postit/repository"

export const metadata: Metadata = {
  title: "Post-it",
}

export default async function PostItPage() {
  const user = await requireRole("propietario", "core")

  // Primer pintado con datos reales; un fallo de BD no tumba la página
  // (mismo contrato que Notas: el cliente muestra error con reintentar).
  let contactos: PostItContacto[] = []
  let cargaFallida = false
  try {
    contactos = (await listDestinatariosPostIt()).map((c) => ({
      id: c.id,
      username: c.username,
      nombre: c.nombre,
      whatsappPhone: c.whatsappPhone,
    }))
  } catch {
    cargaFallida = true
  }

  let envios: PostItEnvioVista[] = []
  try {
    envios = (await listEnviosPostIt()).map((e) => ({
      id: e.id,
      destinatario: e.destinatario,
      phone: e.phone,
      title: e.title,
      status: e.status,
      createdAt: e.createdAt,
      sentAt: e.sentAt,
      lastError: e.lastError,
    }))
  } catch {
    envios = []
  }

  // El template viaja al cliente para la vista previa viva (iframe): UNA
  // sola composición (src/lib/postit.ts) alimenta la previsualización y la
  // captura JPEG del envío. Null = template faltante en el servidor.
  const templateHtml = await leerTemplatePostIt().catch(() => null)

  const whatsappConfigured =
    (await resolvePaymentOrderWhatsAppNumber(user.tenantId ?? null)) !== null

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
      <h1 className="sr-only">Post-it</h1>
      <PostItView
        contactos={contactos}
        cargaFallida={cargaFallida}
        envios={envios}
        templateHtml={templateHtml}
        anchoPx={POSTIT_ANCHO_PX}
        whatsappConfigured={whatsappConfigured}
      />
    </div>
  )
}
