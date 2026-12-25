import Link from "next/link"

import { PeopleCheckLogo } from "./logo"
import { VersionSelector } from "./version-selector"

/** `waUrl` llega horneado del build (página de servidor): la env no existe en el bundle cliente. */
export function SiteHeader({
  variante,
  waUrl,
}: {
  variante: "lite" | "pro"
  waUrl: string | null
}) {
  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-slate-200/70 bg-white/90 backdrop-blur-md">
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
              aria-label={variante === "lite" ? "Activar por $249/mes" : "Quiero información de PeopleCheck Pro"}
              className="relative hidden h-9 items-center rounded-full bg-[#4DB8E6] px-3 text-xs font-bold text-[#13222C] after:absolute after:-inset-1 after:content-[''] min-[360px]:inline-flex md:h-11 md:px-4 md:text-sm md:after:hidden transition-colors hover:bg-[#4DB8E6]/90"
            >
              {variante === "lite" ? (
                <>
                  <span className="md:hidden">
                    <span className="min-[420px]:hidden">Activar</span>
                    <span className="hidden min-[420px]:inline">Activar $249</span>
                  </span>
                  <span className="hidden md:inline">Activar por $249/mes</span>
                </>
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
  )
}
