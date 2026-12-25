import { MockupEscena2 } from "@/components/peoplecheck/mockups"
import { CONTENEDOR, H2, LEAD, SECCION } from "@/components/peoplecheck/theme"
import { RUTAS_HOME } from "@/lib/peoplecheck-home"

export function HomeEscena2Solucion() {
  const [rutaLite, rutaPro] = RUTAS_HOME
  return (
    <section data-escena-2 className={`${SECCION} scroll-mt-14 bg-[#F8FAFC] sm:scroll-mt-16`}>
      <div
        className={`${CONTENEDOR} flex flex-col items-center gap-8 md:grid md:grid-cols-2 md:items-center md:gap-12`}
      >
        <div data-copy className="text-center md:text-left">
          <h2 className={H2}>
            Tu reloj checador vive{" "}
            <span className="text-[#0C77AC]">en el celular de tu equipo</span>.
          </h2>
          <p className={`mt-5 ${LEAD} text-slate-600`}>
            Cero cables. Cero aparatos. En Lite registran por WhatsApp; en Pro,
            con la app y un beacon de bolsillo. Tú eliges la ruta.
          </p>
          <ul className="mt-6 flex flex-wrap justify-center gap-2 md:justify-start">
            <li className="inline-flex items-center rounded-full bg-[#25D366]/15 px-3 py-1.5 text-xs font-bold text-[#15803D]">
              Lite · {rutaLite.modalidad}
            </li>
            <li className="inline-flex items-center rounded-full bg-[#4DB8E6]/15 px-3 py-1.5 text-xs font-bold text-[#0C77AC]">
              Pro · {rutaPro.modalidad}
            </li>
          </ul>
        </div>
        <div aria-hidden="true" className="w-full pb-10">
          <MockupEscena2 />
        </div>
      </div>
    </section>
  )
}
