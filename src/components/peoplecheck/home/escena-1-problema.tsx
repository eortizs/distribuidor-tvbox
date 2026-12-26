import { ArrowDownIcon, ChevronDown } from "lucide-react"

import { MockupEscena1 } from "@/components/peoplecheck/mockups"
import {
  CONTENEDOR,
  H1_HERO,
  HERO_INNER_MIN_H,
  LEAD,
  SECCION_HERO,
} from "@/components/peoplecheck/theme"

export function HomeEscena1Problema() {
  return (
    <section data-escena-1 className={`${SECCION_HERO} scroll-mt-14 bg-white sm:scroll-mt-16`}>
      <div
        className={`${CONTENEDOR} flex ${HERO_INNER_MIN_H} flex-col justify-between gap-6 md:grid md:min-h-0 md:grid-cols-2 md:items-center md:gap-12`}
      >
        <div data-hero-copy>
          <span className="inline-flex items-center gap-2 rounded-full border border-[#FCA5A5] bg-[#FEE2E2] px-3 py-1 text-sm font-bold text-[#991B1B]">
            <span className="size-2 animate-pulse rounded-full bg-[#EF4444] motion-reduce:animate-none" />
            2027 · Jornada de 46 horas
          </span>
          <h1 className={`mt-5 ${H1_HERO}`}>
            El control de asistencia que cumple con la{" "}
            <span className="relative inline-block">
              <span className="text-[#0C77AC]">LFT 2027</span>
              {/* Barra equivalente al subrayado: GSAP la dibuja con scaleX en móvil. */}
              <span
                data-subrayado
                aria-hidden="true"
                className="absolute inset-x-0 -bottom-1 h-1 origin-left bg-[#4DB8E6]"
              />
            </span>
            .
          </h1>
          <p className={`mt-5 ${LEAD} text-slate-600`}>
            WhatsApp puro o app con beacon: elige la ruta que cabe en tu
            operación. Mismo blindaje legal, sin filas ni relojes viejos.
          </p>
          <div className="mt-7 grid grid-cols-2 gap-3 sm:flex">
            <a
              href="#rutas"
              className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-full bg-[#4DB8E6] px-4 text-sm font-bold text-[#13222C] transition-colors hover:bg-[#4DB8E6]/90 sm:px-6"
            >
              Elige tu ruta
              <ArrowDownIcon aria-hidden="true" className="size-4 shrink-0" />
            </a>
            <a
              href="#calculadora"
              className="inline-flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-[#13222C] transition-colors hover:border-[#4DB8E6] hover:bg-[#F8FAFC] sm:px-6"
            >
              Ver precios
            </a>
          </div>
          {/* Pista de deslizamiento (solo móvil): viaja con el copy y el scrub del hero la desvanece. */}
          <p
            data-scroll-hint
            aria-hidden="true"
            className="mt-5 inline-flex items-center gap-1 text-xs font-bold uppercase tracking-widest text-[#13222C]/45 md:hidden motion-reduce:hidden"
          >
            Desliza
            <ChevronDown aria-hidden="true" className="size-4" />
          </p>
        </div>
        <div data-hero-visual aria-hidden="true" className="w-full pb-8">
          <MockupEscena1 />
        </div>
      </div>
    </section>
  )
}
