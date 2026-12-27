import Link from "next/link"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import { PromoBar } from "@/components/peoplecheck/promo-bar"
import { PROMO_PRIMER_MES } from "@/lib/peoplecheck-site"

import { VersionSelector } from "./version-selector"

/**
 * `waUrl` llega horneado del build (página de servidor): la env no existe en
 * el bundle cliente. `waPromo` es el enlace de la promoción permanente (Lite)
 * para la barra superior, también horneado en la RSC.
 */
export function SiteHeader({
  variante,
  waUrl,
  waPromo,
}: {
  variante: "lite" | "pro"
  waUrl: string | null
  waPromo: string | null
}) {
  const promoLite = PROMO_PRIMER_MES.activa && variante === "lite"
  const etiquetaLite = promoLite
    ? "Activar el primer mes gratis de PeopleCheck Lite"
    : "Activar por $249/mes"
  return (
    <div className="fixed inset-x-0 top-0 z-50">
      <PromoBar waUrl={waPromo} />
      <header className="border-b border-slate-200/70 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-1.5 px-4 sm:h-16 sm:gap-2 sm:px-6 lg:px-10">
          <Link href="/" aria-label="PeopleCheck — inicio" className="min-w-0 shrink-0">
            <PeopleCheckLogo variante={variante} />
          </Link>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 md:gap-2">
            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={variante === "lite" ? etiquetaLite : "Quiero información de PeopleCheck Pro"}
                className="relative hidden h-9 items-center rounded-full bg-[#4DB8E6] px-3 text-xs font-bold text-[#13222C] after:absolute after:-inset-1 after:content-[''] min-[360px]:inline-flex md:h-11 md:px-4 md:text-sm md:after:hidden transition-colors hover:bg-[#4DB8E6]/90"
              >
                {variante === "lite" ? (
                  promoLite ? (
                    <>
                      <span className="md:hidden">Activar</span>
                      <span className="hidden md:inline">Activar el primer mes gratis</span>
                    </>
                  ) : (
                    <>
                      <span className="md:hidden">
                        <span className="min-[420px]:hidden">Activar</span>
                        <span className="hidden min-[420px]:inline">Activar $249</span>
                      </span>
                      <span className="hidden md:inline">Activar por $249/mes</span>
                    </>
                  )
                ) : (
                  <>
                    <span className="md:hidden">Info</span>
                    <span className="hidden md:inline">Quiero información de Pro</span>
                  </>
                )}
              </a>
            ) : null}
            <VersionSelector variante={variante} />
          </div>
        </div>
      </header>
    </div>
  )
}
