import type { Metadata } from "next"

import { PeopleExpressSite } from "@/components/people-express/site"

const TITLE =
  "People Express — Recibe pedidos por WhatsApp y acaba con las filas en tu negocio"
const DESCRIPTION =
  "Tus clientes piden desde tu WhatsApp para recoger en tu local, la orden llega directo a tu celular y se imprime en tu cocina al instante. $249 MXN al mes, todo incluido."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  metadataBase: new URL(
    process.env.PEOPLE_EXPRESS_BASE_URL?.trim() || "https://people-express.com"
  ),
  alternates: { canonical: "/" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/",
    siteName: "People Express",
    locale: "es_MX",
    type: "website",
    images: [
      {
        url: "/people-express-og.png?v=1",
        width: 1200,
        height: 630,
        alt: "People Express — Pedidos locales por WhatsApp",
      },
    ],
  },
}

/**
 * Sitio de ventas de People Express (people-express.com): PRERENDER
 * estático (`○`) — sin `connection()` ni BD. Los números de WhatsApp de los
 * CTAs se hornean en el build desde `PEOPLE_EXPRESS_SALES_WHATSAPP` y
 * `PEOPLE_EXPRESS_DEMO_WHATSAPP`: cambiarlos exige `npm run build` +
 * `pm2 reload distribuidor-tvbox` (no basta con editar el `.env`). Solo lo
 * sirve el proxy reescribiendo el host express; el panel jamás se expone en
 * este dominio.
 */
export default function PeopleExpressPage() {
  return <PeopleExpressSite />
}
