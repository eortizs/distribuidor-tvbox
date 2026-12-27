import Link from "next/link"
import { ArrowRightIcon } from "lucide-react"

import { CONTENEDOR, SCROLL_MT_CHROME } from "@/components/peoplecheck/theme"
import { PROMO_PRIMER_MES, promoHref } from "@/lib/peoplecheck-site"

/**
 * Sección de conversión de /lite (antes del cierre): explica la promoción
 * permanente (primer mes gratis, pasos, condiciones y tope de 10 empleados en
 * una sucursal) y lleva al CTA de activación. Estática, con
 * `id="promo-primer-mes"` como destino del enlace de la barra superior.
 */
export function EscenaPromoPrimerMes({ waUrl }: { waUrl: string | null }) {
  const promo = PROMO_PRIMER_MES
  if (!promo.activa) return null

  const destino = promoHref(waUrl)
  const externo = /^https?:\/\//.test(destino)
  const claseCta =
    "inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#25D366] px-6 text-center text-sm font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90 sm:w-auto sm:shrink-0"
  const cta = (
    <>
      {promo.lite.cta}
      <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0" />
    </>
  )

  return (
    <section
      id={promo.ancla}
      data-escena-promo-primer-mes
      aria-labelledby="titulo-promo-primer-mes"
      className={`relative w-full ${SCROLL_MT_CHROME} bg-[#F8FAFC] py-16 md:py-24`}
    >
      <div className={CONTENEDOR}>
        <div className="rounded-3xl border-2 border-[#4DB8E6] bg-white p-5 shadow-sm sm:p-8 lg:p-10">
          <div className="grid gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12">
            <div>
              <span className="inline-flex rounded-full bg-[#13222C] px-3 py-1 text-xs font-bold uppercase tracking-widest text-[#4DB8E6]">
                {promo.lite.kicker}
              </span>
              <h2
                id="titulo-promo-primer-mes"
                className="mt-4 text-2xl font-extrabold leading-tight tracking-tight text-balance text-[#13222C] sm:text-3xl md:text-4xl"
              >
                {promo.lite.titulo}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 sm:text-lg">
                {promo.lite.cuerpo}
              </p>
            </div>
            <div>
              <h3 className="text-base font-extrabold tracking-tight text-[#13222C] sm:text-lg">
                {promo.lite.subtitulo}
              </h3>
              <ol className="mt-4 flex flex-col gap-3">
                {promo.lite.pasos.map((paso, i) => (
                  <li
                    key={paso}
                    className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3 sm:p-4"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#13222C] text-sm font-black text-[#4DB8E6]"
                    >
                      {i + 1}
                    </span>
                    <span className="text-sm leading-relaxed text-[#13222C] sm:text-base">
                      {paso}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
          <div className="mt-8 flex flex-col gap-4 border-t border-slate-100 pt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <p className="max-w-2xl text-sm leading-relaxed text-slate-600">
              {promo.lite.condiciones}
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
      </div>
    </section>
  )
}
