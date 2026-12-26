import type { Metadata } from "next"

import { PricingView } from "@/components/peoplecheck/pricing-view"
import {
  peoplecheckBaseUrl,
  PROMO_ENERO_2027,
  salesWaUrl,
} from "@/lib/peoplecheck-site"

const TITLE = "Precios — PeopleCheck: planes Lite y Pro"
const DESCRIPTION = PROMO_ENERO_2027.activa
  ? "Tabla oficial de precios de PeopleCheck: Lite con 30 días gratis en enero 2027 (luego $249 MXN/mes, 100 % WhatsApp) y Pro por $349 MXN/mes (app Android + proximidad BLE). Hasta 10 empleados incluidos; empleado adicional desde +$25 MXN/mes."
  : "Tabla oficial de precios de PeopleCheck: Lite por $249 MXN/mes (100 % WhatsApp) y Pro por $349 MXN/mes (app Android + proximidad BLE). Hasta 10 empleados incluidos; empleado adicional desde +$25 MXN/mes."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  metadataBase: new URL(peoplecheckBaseUrl()),
  alternates: { canonical: "/pricing" },
  icons: { icon: "/peoplecheck-icon.svg" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/pricing",
    siteName: "PeopleCheck",
    locale: "es_MX",
    type: "website",
    images: [
      {
        url: "/peoplecheck-og.png",
        width: 1200,
        height: 630,
        alt: "Tabla oficial de precios — PeopleCheck Lite y Pro",
      },
    ],
  },
  twitter: { card: "summary_large_image" },
}

export default function PricingPage() {
  // Los href se hornean en el prerender (la env no existe en el bundle cliente).
  return <PricingView waLite={salesWaUrl("lite")} waPro={salesWaUrl("pro")} />
}
