import { BatteryCharging, Bluetooth, WifiOff } from "lucide-react"

import { CONTENEDOR, H2, LEAD, SECCION } from "@/components/peoplecheck/theme"

const PILDRAS = [
  {
    titulo: "Hardware autónomo",
    texto:
      "Beacon Bluetooth con batería de hasta 10 años. Sin cables ni enchufes.",
    Icono: BatteryCharging,
  },
  {
    titulo: "Un solo toque",
    texto: "Sin cámara, sin PIN, sin selfie: proximidad Bluetooth y listo.",
    Icono: Bluetooth,
  },
  {
    titulo: "Respaldo sin señal",
    texto:
      "Si se cae el internet, el registro queda como evidencia para que tú lo acredites.",
    Icono: WifiOff,
  },
]

export function ProEscena5SinComplicaciones() {
  return (
    <section data-escena-5 className={`${SECCION} scroll-mt-14 bg-white`}>
      <div className={CONTENEDOR}>
        <div data-copy>
          <h2 className={H2}>Sin cables, sin obras.</h2>
          <p className={`mt-5 ${LEAD} text-slate-600`}>
            El beacon se pega en la pared y dura años. Tu equipo solo usa su
            teléfono.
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
