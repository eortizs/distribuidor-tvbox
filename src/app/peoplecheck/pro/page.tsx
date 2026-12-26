import type { Metadata } from "next"
import { ProLanding } from "@/components/peoplecheck/pro-landing"
import { peoplecheckBaseUrl, salesWaUrl } from "@/lib/peoplecheck-site"

const TITLE = "PeopleCheck Pro — Reloj checador con beacon y candados anti-fraude"
const DESCRIPTION =
  "App Android + beacon físico + candados anti-fraude: GPS nativo sin simulación, proximidad Bluetooth y reloj automático. Reportes inalterables para equipos que no toleran trampas."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  metadataBase: new URL(peoplecheckBaseUrl()),
  alternates: { canonical: "/pro" },
  icons: { icon: "/peoplecheck-icon.svg" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/pro",
    siteName: "PeopleCheck",
    locale: "es_MX",
    type: "website",
    images: [
      {
        url: "/peoplecheck-og.png",
        width: 1200,
        height: 630,
        alt: "PeopleCheck Pro — Reloj checador con beacon y candados anti-fraude",
      },
    ],
  },
  twitter: { card: "summary_large_image" },
}

export default function PeopleCheckProPage() {
  // Los href se hornean en el prerender (la env no existe en el bundle cliente).
  return (
    <ProLanding waUrl={salesWaUrl("pro")} waPromo={salesWaUrl("lite")} />
  )
}
