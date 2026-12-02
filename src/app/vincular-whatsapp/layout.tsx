/*
 * Layout del ENLACE PÚBLICO del QR de vinculación de WhatsApp: mínimo a
 * propósito — pantalla centrada, sin la barra del panel ni sesión. La ve el
 * dueño en otro dispositivo mientras escanea con el teléfono del negocio.
 */

export const instant = false

export default function VincularWhatsappLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div className="bg-background text-foreground flex min-h-svh flex-col">
      {children}
    </div>
  )
}
