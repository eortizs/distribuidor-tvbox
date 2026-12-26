import type { Metadata } from "next"
import { LiteLanding } from "@/components/peoplecheck/lite-landing"
import {
  peoplecheckBaseUrl,
  PROMO_ENERO_2027,
  salesWaUrl,
} from "@/lib/peoplecheck-site"

const TITLE = "PeopleCheck Lite — Tu reloj checador en WhatsApp"
const DESCRIPTION = PROMO_ENERO_2027.activa
  ? "Sistema de asistencia 100% en WhatsApp para equipos de 1 a 10 empleados. Promo enero 2027: prueba 30 días gratis (2 quincenas completas); después $249 pesos al mes."
  : "Sistema de asistencia 100% en WhatsApp para equipos de 1 a 10 empleados. Cero cables, cero aparatos. $249 pesos al mes."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  metadataBase: new URL(peoplecheckBaseUrl()),
  alternates: { canonical: "/lite" },
  icons: { icon: "/peoplecheck-icon.svg" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/lite",
    siteName: "PeopleCheck",
    locale: "es_MX",
    type: "website",
    images: [
      {
        url: "/peoplecheck-og.png",
        width: 1200,
        height: 630,
        alt: "PeopleCheck Lite — Tu reloj checador en WhatsApp",
      },
    ],
  },
  twitter: { card: "summary_large_image" },
}

export default function PeopleCheckLitePage() {
  // El href se hornea en el prerender (la env no existe en el bundle cliente).
  return <LiteLanding waUrl={salesWaUrl("lite")} />
}
