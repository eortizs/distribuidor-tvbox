import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import { PromoBar } from "@/components/peoplecheck/promo-bar"
import { salesWaUrl } from "@/lib/peoplecheck-site"

/**
 * Cabecera compartida de /blog y /blog/[slug]: enlace de regreso a la landing
 * (zona táctil 44 px) + logo. Sticky en flujo (sin offset del contenido); la
 * barra promocional viaja apilada arriba dentro del mismo bloque sticky.
 */
export function BlogHeader() {
  return (
    <div className="sticky top-0 z-50">
      <PromoBar waUrl={salesWaUrl("lite")} />
      <header className="border-b border-slate-200/70 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-4 sm:h-16 sm:px-6 lg:px-10">
          <Link
            href="/"
            className="relative inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[#13222C] transition-colors hover:text-[#0C77AC] after:absolute after:-inset-1 after:content-[''] md:after:hidden"
          >
            <ArrowLeftIcon className="size-4 shrink-0" aria-hidden="true" />
            Volver a PeopleCheck
          </Link>
          <Link href="/" aria-label="PeopleCheck — inicio" className="shrink-0">
            <PeopleCheckLogo variante="lite" pill={false} />
          </Link>
        </div>
      </header>
    </div>
  )
}
