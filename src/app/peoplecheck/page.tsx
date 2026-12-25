import type { Metadata } from "next"

import { HomeLanding } from "@/components/peoplecheck/home-landing"
import { ultimosResumenesBlog } from "@/data/blog-posts"
import {
  PLANES_PEOPLECHECK,
  peoplecheckBaseUrl,
  salesWaUrl,
  salesWhatsappNumber,
} from "@/lib/peoplecheck-site"

const [planLite, planPro] = PLANES_PEOPLECHECK

const TITLE = "PeopleCheck — Control de asistencia por WhatsApp o con beacon"
const DESCRIPTION = `Elige tu ruta: ${planLite.nombre} (${planLite.modalidad}, desde $${planLite.precioMensualMxn}/mes) para equipos de 1 a ${planLite.empleadosMaxBase}, o ${planPro.nombre} (${planPro.modalidad}, desde $${planPro.precioMensualMxn}/mes) para +${planPro.empleadosMaxBase} empleados y sucursales. Reportes inalterables y blindaje ante la LFT 2027 y la STPS.`

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  metadataBase: new URL(peoplecheckBaseUrl()),
  alternates: { canonical: "/" },
  icons: { icon: "/peoplecheck-icon.svg" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/",
    siteName: "PeopleCheck",
    locale: "es_MX",
    type: "website",
    images: [
      {
        url: "/peoplecheck-og.png",
        width: 1200,
        height: 630,
        alt: "PeopleCheck — Control de asistencia por WhatsApp o con beacon",
      },
    ],
  },
  twitter: { card: "summary_large_image" },
}

export default function PeopleCheckHomePage() {
  // Los hrefs y los resúmenes del blog se hornean en el prerender: la env no
  // existe en el bundle cliente y los cuerpos completos no viajan al flight.
  return (
    <HomeLanding
      waLite={salesWaUrl("lite")}
      waNumber={salesWhatsappNumber()}
      posts={ultimosResumenesBlog(2)}
    />
  )
}
