import Link from "next/link"
import { ArrowRightIcon } from "lucide-react"

import { CalculadoraPlanes } from "@/components/peoplecheck/home/calculadora-planes"
import { TablaPlanes } from "@/components/peoplecheck/tabla-planes"
import {
  CONTENEDOR,
  H2,
  LEAD,
  SCROLL_MT_CHROME,
} from "@/components/peoplecheck/theme"

export function HomeEscena7Precios({ waNumber }: { waNumber: string }) {
  return (
    <section
      id="calculadora"
      data-escena-7
      aria-labelledby="titulo-calculadora"
      className={`relative w-full bg-[#F8FAFC] py-16 md:py-24 ${SCROLL_MT_CHROME}`}
    >
      <div className={`${CONTENEDOR} flex flex-col gap-10`}>
        <div data-copy className="flex flex-col gap-3">
          <p className="text-sm font-bold uppercase tracking-wide text-[#0C77AC]">
            Calculadora
          </p>
          <h2 id="titulo-calculadora" className={H2}>
            ¿Cuánto pagarías con tu equipo?
          </h2>
          <p className={`max-w-2xl ${LEAD} text-slate-600`}>
            Mueve el número de empleados y compara el costo mensual de Lite y
            Pro según la Tabla Oficial de Precios.
          </p>
        </div>
        <div data-calc>
          <CalculadoraPlanes waNumber={waNumber} />
        </div>
        <div data-tabla className="hidden md:block">
          <h3 className="text-xl font-extrabold tracking-tight text-[#13222C] sm:text-2xl">
            Tabla oficial de precios
          </h3>
          <div className="mt-4">
            <TablaPlanes />
          </div>
        </div>
        <div data-pricing-link className="flex justify-center">
          <Link
            href="/pricing"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold text-[#13222C] transition-colors hover:border-[#4DB8E6] hover:text-[#0C77AC]"
          >
            Ver la página de precios
            <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0" />
          </Link>
        </div>
      </div>
    </section>
  )
}
