import { ChevronDown } from "lucide-react"

import { MockupProEscena1 } from "@/components/peoplecheck/pro/mockups"
import {
  CONTENEDOR,
  H1_HERO,
  HERO_INNER_MIN_H,
  LEAD,
  SECCION_HERO,
} from "@/components/peoplecheck/theme"

export function ProEscena1Problema() {
  return (
    <section data-escena-1 className={`${SECCION_HERO} scroll-mt-14 bg-white`}>
      <div
        className={`${CONTENEDOR} flex ${HERO_INNER_MIN_H} flex-col justify-between gap-6 md:min-h-0 md:grid md:grid-cols-2 md:items-center md:gap-12`}
      >
        <div data-hero-copy>
          <span className="inline-flex items-center gap-2 rounded-full border border-[#FCA5A5] bg-[#FEE2E2] px-3 py-1 text-sm font-bold text-[#991B1B]">
            <span className="size-2 animate-pulse rounded-full bg-[#EF4444] motion-reduce:animate-none" />
            Tolerancia cero a trampas
          </span>
          <h1 className={`mt-5 ${H1_HERO}`}>
            ¿Y si tu checador se puede{" "}
            <span className="relative inline-block">
              engañar
              {/* Barra equivalente al subrayado: GSAP la dibuja con scaleX en móvil. */}
              <span
                data-subrayado
                aria-hidden="true"
                className="absolute inset-x-0 -bottom-1 h-1 origin-left bg-[#EF4444]"
              />
            </span>
            ?
          </h1>
          <p className={`mt-5 ${LEAD} text-slate-600`}>
            Un GPS falso, un celular prestado o un reloj alterado bastan para
            falsificar una jornada.
          </p>
        </div>
        <div data-hero-visual aria-hidden="true" className="w-full pb-8">
          <MockupProEscena1 />
        </div>
      </div>
      {/* Pista de deslizamiento (solo móvil): GSAP la hace rebotar y la desvanece al primer scroll. */}
      <div
        data-scroll-hint
        aria-hidden="true"
        className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1 text-[#13222C]/45 md:hidden motion-reduce:hidden"
      >
        <span className="text-xs font-bold uppercase tracking-widest">
          Desliza
        </span>
        <ChevronDown aria-hidden="true" className="size-4" />
      </div>
    </section>
  )
}
