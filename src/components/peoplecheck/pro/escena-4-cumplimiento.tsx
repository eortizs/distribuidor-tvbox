import { MockupProEscena4 } from "@/components/peoplecheck/pro/mockups"
import {
  CONTENEDOR,
  H2_CUMPLIMIENTO,
  LEAD,
  SECCION,
} from "@/components/peoplecheck/theme"

export function ProEscena4Cumplimiento() {
  return (
    <section data-escena-4 className={`${SECCION} scroll-mt-14 bg-[#F8FAFC]`}>
      <div
        className={`${CONTENEDOR} flex flex-col items-center gap-8 md:grid md:grid-cols-2 md:items-center md:gap-12`}
      >
        <div data-copy className="text-center md:text-left">
          <h2 className={H2_CUMPLIMIENTO}>
            Reportes listos para cualquier inspección.
          </h2>
          <p className={`mt-5 ${LEAD} text-slate-600`}>
            Cada registro guarda firma, beacon, GPS y proximidad Bluetooth.
            Historial ordenado e inalterable directo en tu celular.
          </p>
        </div>
        <div aria-hidden="true" className="w-full py-8">
          <MockupProEscena4 />
        </div>
      </div>
    </section>
  )
}
