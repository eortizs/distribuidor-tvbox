import Link from "next/link"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import { PromoBar } from "@/components/peoplecheck/promo-bar"

/** Enlaces directos del header de la portada (md+; en móvil solo logo + Empezar). */
const ENLACES = [
  { href: "/lite", label: "Lite" },
  { href: "/pro", label: "Pro" },
  { href: "/pricing", label: "Precios" },
  { href: "/blog", label: "Blog" },
] as const

/**
 * Header fijo de la portada scrollytelling: logo de marca (sin píldora Lite/Pro:
 * la portada es de PeopleCheck, no de una versión) + enlaces directos (Lite,
 * Pro, Precios, Blog, md+) + CTA compacto «Empezar» que salta a la bifurcación
 * (#rutas). En móvil no se satura: solo logo y «Empezar»; los enlaces viven en
 * el pie y en las escenas. Mismo alto que SiteHeader (h-14 / sm:h-16) para que
 * la barra de progreso de lectura quede pegada por debajo.
 */
export function HomeHeader({ waPromo }: { waPromo: string | null }) {
  return (
    <div className="fixed inset-x-0 top-0 z-50">
      <PromoBar waUrl={waPromo} />
      <header className="border-b border-slate-200/70 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-1.5 px-4 sm:h-16 sm:gap-2 sm:px-6 lg:px-10">
          <Link href="/" aria-label="PeopleCheck — inicio" className="min-w-0 shrink-0">
            <PeopleCheckLogo variante="lite" pill={false} />
          </Link>
          <nav
            aria-label="Secciones del sitio"
            className="ml-auto hidden items-center gap-1 md:flex"
          >
            {ENLACES.map((enlace) => (
              <Link
                key={enlace.href}
                href={enlace.href}
                className="relative inline-flex min-h-[44px] items-center rounded-full px-3 text-sm font-semibold text-[#13222C]/80 transition-colors after:absolute after:-inset-1 after:content-[''] hover:bg-slate-100 hover:text-[#13222C] md:after:hidden"
              >
                {enlace.label}
              </Link>
            ))}
          </nav>
          <a
            href="#rutas"
            className="relative ml-auto inline-flex h-9 shrink-0 items-center rounded-full bg-[#4DB8E6] px-3 text-xs font-bold text-[#13222C] transition-colors after:absolute after:-inset-1 after:content-[''] hover:bg-[#4DB8E6]/90 md:ml-2 md:h-11 md:px-4 md:text-sm md:after:hidden"
          >
            Empezar
          </a>
        </div>
      </header>
    </div>
  )
}
