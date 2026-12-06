import type { Metadata } from "next"

import { PeopleRewardsSite } from "@/components/people-rewards/site"

const TITLE =
  "People Rewards — Programa de recompensas por WhatsApp para tu negocio"
const DESCRIPTION =
  "Tus clientes se afilian escaneando tu QR, acumulan puntos con cada compra y los canjean en tu mostrador. $299 MXN al mes + IVA, todo incluido."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  metadataBase: new URL(
    process.env.PEOPLE_REWARDS_BASE_URL?.trim() || "https://people-rewards.com"
  ),
  alternates: { canonical: "/" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/",
    siteName: "People Rewards",
    locale: "es_MX",
    type: "website",
    images: [
      {
        url: "/people-rewards-og.png",
        width: 1200,
        height: 630,
        alt: "People Rewards — Programa de recompensas por WhatsApp",
      },
    ],
  },
}

/**
 * Sitio de ventas de People Rewards (people-rewards.com): PRERENDER
 * estático (`○`) — sin `connection()` ni BD. El número de ventas del CTA se
 * hornea en el build desde `PEOPLE_REWARDS_SALES_WHATSAPP`: cambiarlo exige
 * `npm run build` + `pm2 reload distribuidor-tvbox` (no basta con editar el
 * `.env`). Solo lo sirve el proxy reescribiendo el host de marketing; el
 * panel jamás se expone en este dominio.
 */
export default function PeopleRewardsPage() {
  return <PeopleRewardsSite />
}
