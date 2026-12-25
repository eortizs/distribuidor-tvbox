import { Clock, FileText, Zap } from "lucide-react"

import { CONTENEDOR, H2, LEAD, SECCION } from "@/components/peoplecheck/theme"

const PILDRAS = [
  {
    titulo: "Sin relojes checadores",
    texto:
      "Ahorra miles de pesos en equipo y evita las filas en la entrada.",
    Icono: Clock,
  },
  {
    titulo: "Sin papeleo",
    texto:
      "Adiós a la libreta y al Excel: tus bitácoras se generan solas.",
    Icono: FileText,
  },
  {
    titulo: "Listo en minutos",
    texto:
      "Configuras tu cuenta desde tu mostrador y tu equipo registra desde hoy.",
    Icono: Zap,
  },
]

export function HomeEscena6SinComplicaciones() {
  return (
    <section data-escena-6 className={`${SECCION} scroll-mt-14 bg-white sm:scroll-mt-16`}>
      <div className={CONTENEDOR}>
        <div data-copy>
          <h2 className={H2}>Sin complicaciones.</h2>
          <p className={`mt-5 max-w-2xl ${LEAD} text-slate-600`}>
            Elijas WhatsApp o la app con beacon: sin obras y sin cambiar la
            forma de trabajar de tu equipo.
          </p>
        </div>
        <div className="mt-10 grid grid-cols-1 gap-3 md:grid-cols-3 md:gap-4">
          {PILDRAS.map(({ titulo, texto, Icono }) => (
            <div
              key={titulo}
              data-pildora
              className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4 md:flex-col md:items-start md:gap-3 md:p-5"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#4DB8E6]/15 text-[#0C77AC]">
                <Icono aria-hidden="true" className="size-5" />
              </span>
              <div>
                <p className="text-base font-bold text-[#13222C]">{titulo}</p>
                <p className="mt-1 text-sm text-slate-600">{texto}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
