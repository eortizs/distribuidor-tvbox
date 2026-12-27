import Link from "next/link"
import { ArrowRightIcon } from "lucide-react"

import { PROMO_PRIMER_MES, promoHref } from "@/lib/peoplecheck-site"

/**
 * Barra promocional (announcement bar) de la promoción permanente (primer mes
 * gratis): ocupa la fila superior del chrome fijo (h-12 = 48px) sobre el
 * header en todo el sitio. `waUrl` llega horneado del build (la env no existe
 * en el bundle cliente); si es null (fail-closed) el CTA lleva al bloque de la
 * promo en /lite. El copy se acorta por breakpoint para caber en 1–2 líneas
 * dentro de la altura fija.
 */
export function PromoBar({ waUrl }: { waUrl: string | null }) {
  const promo = PROMO_PRIMER_MES
  if (!promo.activa) return null

  const destino = promoHref(waUrl)
  const externo = /^https?:\/\//.test(destino)
  const { corta, media, completa } = promo.barra
  const claseCta =
    "relative inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-full bg-[#4DB8E6] px-2.5 text-xs font-bold text-[#13222C] transition-colors after:absolute after:-inset-1 after:content-[''] hover:bg-[#4DB8E6]/90 sm:px-3 md:px-4"

  const cta = (
    <>
      <span className="md:hidden">{promo.barra.ctaCorta}</span>
      <span className="hidden md:inline">{promo.barra.cta}</span>
      <ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
    </>
  )

  return (
    <div data-promo-bar className="relative h-12 w-full bg-[#13222C] text-white">
      <div className="mx-auto flex h-full w-full max-w-6xl items-center gap-2 px-3 sm:gap-4 sm:px-6 lg:px-10">
        <p className="min-w-0 flex-1 text-xs font-semibold leading-[1.35] text-white/90">
          <span className="sm:hidden">
            <span className="font-bold text-[#4DB8E6]">{corta.acento}</span>
            {corta.resto}
          </span>
          <span className="hidden sm:inline md:hidden">
            <span className="font-bold text-[#4DB8E6]">{media.acento}</span>
            {media.resto}
          </span>
          <span className="hidden md:block">
            <span className="font-bold text-[#4DB8E6]">{completa.acento}</span>
            {completa.resto}
          </span>
        </p>
        {externo ? (
          <a
            href={destino}
            target="_blank"
            rel="noopener noreferrer"
            data-promo-cta
            className={claseCta}
          >
            {cta}
          </a>
        ) : (
          <Link href={destino} data-promo-cta className={claseCta}>
            {cta}
          </Link>
        )}
      </div>
    </div>
  )
}
