import { Clock, Download, Zap } from "lucide-react"

import { CONTENEDOR, H2, LEAD, SECCION } from "@/components/peoplecheck/theme"

const PILDRAS = [
  {
    titulo: "Sin descargas",
    texto: "Funciona en el WhatsApp que ya tienen",
    Icono: Download,
  },
  {
    titulo: "Sin relojes checadores",
    texto: "Ahorra miles de pesos en equipo",
    Icono: Clock,
  },
  {
    titulo: "Listo en 2 minutos",
    texto: "Configuración inmediata desde tu mostrador",
    Icono: Zap,
  },
]

export function Escena5SinComplicaciones() {
  return (
    <section data-escena-5 className={`${SECCION} scroll-mt-14 bg-white`}>
      <div className={CONTENEDOR}>
        <div data-copy>
          <h2 className={H2}>Sin apps, sin equipos.</h2>
          <p className={`mt-5 ${LEAD} text-slate-600`}>
            No tienes que instalar nada en los teléfonos de tu personal ni comprar
            hardware costoso.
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
