import { MockupProEscena2 } from "@/components/peoplecheck/pro/mockups"
import { CONTENEDOR, H2, LEAD, SECCION } from "@/components/peoplecheck/theme"

export function ProEscena2Solucion() {
  return (
    <section data-escena-2 className={`${SECCION} scroll-mt-14 bg-[#F8FAFC]`}>
      <div
        className={`${CONTENEDOR} flex flex-col items-center gap-8 md:grid md:grid-cols-2 md:items-center md:gap-12`}
      >
        <div data-copy className="text-center md:text-left">
          <h2 className={H2}>
            PeopleCheck Pro: tu{" "}
            <span className="text-[#0C77AC]">reloj checador pericial</span>.
          </h2>
          <p className={`mt-5 ${LEAD} text-slate-600`}>
            App nativa, beacon físico y candados anti-fraude. Prueba de presencia
            real en cada checada.
          </p>
        </div>
        <div aria-hidden="true" className="w-full pb-10">
          <MockupProEscena2 />
        </div>
      </div>
    </section>
  )
}
