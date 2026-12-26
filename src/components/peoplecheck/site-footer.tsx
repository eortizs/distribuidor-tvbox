import Link from "next/link"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import { PRECIO_MXN, PROMO_ENERO_2027 } from "@/lib/peoplecheck-site"

/**
 * Pie de página del sitio PeopleCheck (Lite, Pro, pricing y blog): enlaces al
 * producto (Lite / Pro / Precios) y al blog, con marca y línea legal mínima.
 * Sin estado: puede vivir en landings cliente y páginas de servidor por igual.
 */
const PRODUCTO = [
  {
    href: "/lite",
    titulo: "PeopleCheck Lite",
    detalle: "Hasta 10 empleados · $249/mes",
  },
  {
    href: "/pro",
    titulo: "PeopleCheck Pro",
    detalle: "+10 empleados · beacon y candados",
  },
  {
    href: "/pricing",
    titulo: "Precios",
    detalle: "Tabla oficial de Lite y Pro",
  },
] as const

const RECURSOS = [
  {
    href: "/blog",
    titulo: "Blog y Guías LFT",
    detalle: "Legal, nómina y operación PyME",
  },
] as const

function GrupoEnlaces({
  etiqueta,
  enlaces,
}: {
  etiqueta: string
  enlaces: readonly { href: string; titulo: string; detalle: string }[]
}) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-xs font-bold uppercase tracking-widest text-[#4DB8E6]">
        {etiqueta}
      </h3>
      <ul className="flex flex-col">
        {enlaces.map((enlace) => (
          <li key={enlace.href}>
            <Link
              href={enlace.href}
              className="group inline-flex min-h-[44px] flex-col justify-center gap-0.5 py-1"
            >
              <span className="text-sm font-semibold text-white/90 transition-colors group-hover:text-[#4DB8E6]">
                {enlace.titulo}
              </span>
              <span className="text-xs text-white/55">{enlace.detalle}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Año horneado en el build (cacheComponents bloquea `new Date()` en prerender). */
const ANIO_COPYRIGHT = 2026

export function SiteFooter() {
  const producto = PROMO_ENERO_2027.activa
    ? PRODUCTO.map((enlace) =>
        enlace.href === "/lite"
          ? {
              ...enlace,
              detalle: `Enero 2027: $0 el 1er mes · luego $${PRECIO_MXN}/mes`,
            }
          : enlace
      )
    : PRODUCTO
  return (
    <footer className="bg-[#0B141A]" aria-label="Pie de página">
      <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-12 lg:px-10">
        <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
          <div className="flex flex-col gap-3">
            <Link
              href="/"
              aria-label="PeopleCheck — inicio"
              className="inline-flex min-h-[44px] items-center"
            >
              <PeopleCheckLogo variante="lite" tono="claro" pill={false} />
            </Link>
            <p className="max-w-xs text-sm leading-relaxed text-white/70">
              El reloj checador en WhatsApp para tu negocio: entradas y salidas
              con ubicación en tiempo real.
            </p>
          </div>
          <nav
            aria-label="Enlaces del sitio"
            className="grid grid-cols-1 gap-8 min-[400px]:grid-cols-2 md:gap-16"
          >
            <GrupoEnlaces etiqueta="Producto" enlaces={producto} />
            <GrupoEnlaces etiqueta="Recursos" enlaces={RECURSOS} />
          </nav>
        </div>
        <div className="mt-8 border-t border-white/10 pt-6">
          <p className="text-xs text-white/50">
            © {ANIO_COPYRIGHT} PeopleCheck · Lite y Pro
          </p>
        </div>
      </div>
    </footer>
  )
}
