import type { Metadata } from "next"
import { headers } from "next/headers"
import { connection } from "next/server"

import { VincularWhatsappView } from "@/components/whatsapp/vincular-whatsapp-view"
import { pairingLinkMinutesLeft } from "@/lib/whatsapp-pairing-link"
import { shortLinkIp } from "@/server/links-pago/short-link-guard"
import { requestHost } from "@/server/tenant/request-host"
import { loadPublicPairing } from "@/server/whatsapp/pairing-public"

export const metadata: Metadata = {
  title: "Vincular WhatsApp",
  robots: { index: false, follow: false },
  // El token viaja en la URL: que no salga a ningún tercero por Referer.
  referrer: "no-referrer",
}

/**
 * Página PÚBLICA del QR de vinculación (`/vincular-whatsapp/<token>`): el
 * módulo de WhatsApp emite el enlace (10 minutos, un vivo por tenant) y aquí
 * se abre en cualquier otro dispositivo, sin sesión, para escanear con el
 * teléfono del negocio. El proxy la declara pública y responde 404 REAL para
 * formas malformadas; esta página valida el resto (token vigente, host del
 * PROPIO tenant, tenant activo) y, si no resuelve, renderiza el estado «no
 * disponible» con el diseño del panel — a propósito en vez de `notFound()`
 * porque con PPR el 404 de una página sale con estado HTTP 200 y un rewrite
 * desde un route handler hacia una página falla en esta versión; el sondeo
 * `/api/whatsapp/vincular/<token>` sí responde 404/429 reales. El primer
 * render trae el QR vivo.
 */
export default async function VincularWhatsappPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  await connection()
  const { token } = await params
  const result = await loadPublicPairing({
    token,
    host: await requestHost(),
    ip: shortLinkIp({ headers: await headers() }),
  })
  if (result.status !== 200) {
    return <VincularWhatsappView token="" businessName="" agentNumber="" initialState="expired" initialQr={null} initialMinutesLeft={0} />
  }
  const { pairing } = result
  return (
    <VincularWhatsappView
      token={token}
      businessName={pairing.tenant.name}
      agentNumber={pairing.tenant.number}
      initialState={pairing.state}
      initialQr={pairing.state === "waiting" ? pairing.dataUrl : null}
      initialMinutesLeft={
        pairing.state === "waiting" ? pairingLinkMinutesLeft(pairing.expiresAt) : 0
      }
    />
  )
}
