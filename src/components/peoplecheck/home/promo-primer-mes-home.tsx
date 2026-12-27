import Link from "next/link"
import { ArrowRightIcon, CheckIcon } from "lucide-react"

import { CONTENEDOR } from "@/components/peoplecheck/theme"
import { PROMO_PRIMER_MES, promoHref } from "@/lib/peoplecheck-site"

/**
 * Bloque promocional del home (justo debajo del hero): callout de la promoción
 * permanente (primer mes gratis) con la oferta, el antes/después del precio y
 * el CTA. Estático (sin GSAP): se renderiza completo también sin JS o con
 * reduced-motion.
 */
export function PromoPrimerMesHome({ waUrl }: { waUrl: string | null }) {
  const promo = PROMO_PRIMER_MES
  if (!promo.activa) return null

  const destino = promoHref(waUrl)
  const externo = /^https?:\/\//.test(destino)
  const claseCta =
    "inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#25D366] px-4 text-center text-sm font-bold text-balance text-[#13222C] transition-colors hover:bg-[#25D366]/90"
  const cta = (
    <>
      {promo.home.cta}
      <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0" />
    </>
  )

  return (
    <section
      data-promo-primer-mes-home
      className="relative w-full bg-white pb-4 pt-2 md:pb-8"
    >
      <div className={CONTENEDOR}>
        <div className="rounded-3xl border-2 border-[#4DB8E6] bg-[#F8FAFC] p-5 shadow-sm sm:p-8 lg:p-10">
          <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-center lg:gap-10">
            <div>
              <span className="inline-flex rounded-full bg-[#13222C] px-3 py-1 text-xs font-bold uppercase tracking-widest text-[#4DB8E6]">
                {promo.home.kicker}
              </span>
              <h2 className="mt-4 text-2xl font-extrabold leading-tight tracking-tight text-balance text-[#13222C] sm:text-3xl md:text-4xl">
                {promo.home.titulo}
              </h2>
              <p className="mt-3 text-base leading-relaxed text-slate-600 sm:text-lg">
                {promo.home.cuerpo}
              </p>
            </div>
            <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
              <ul className="flex flex-col gap-3">
                {promo.home.bullets.map((bullet) => (
                  <li
                    key={bullet}
                    className="flex items-start gap-2.5 text-sm font-semibold leading-snug text-[#13222C] sm:text-base"
                  >
                    <CheckIcon
                      aria-hidden="true"
                      className="mt-0.5 size-5 shrink-0 text-[#15803D]"
                    />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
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
        </div>
      </div>
    </section>
  )
}
