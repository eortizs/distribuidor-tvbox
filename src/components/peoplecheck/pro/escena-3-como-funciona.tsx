import { Bluetooth, Check } from "lucide-react"

import {
  CONTENEDOR,
  H2_COMPACTO,
  PINNED_PT,
  PINNED_STEP_TEXTS,
} from "@/components/peoplecheck/theme"

const LI =
  "flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 text-sm font-semibold text-[#13222C] md:min-h-0 md:flex-col md:items-start md:gap-1 md:rounded-2xl md:p-4 md:text-base"
const BADGE =
  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-[#13222C]/70"
const DESC = "hidden md:block md:text-sm md:font-normal md:text-[#13222C]/70"
const PASO = "text-sm text-[#13222C]/80"
const CANDADOS = [
  "Beacon presente",
  "GPS sin simulación",
  "Proximidad Bluetooth verificada",
  "Reloj automático",
]

export function ProEscena3ComoFunciona() {
  return (
    <section
      data-escena-3
      className={`relative flex min-h-[100svh] w-full flex-col overflow-hidden bg-white ${PINNED_PT}`}
    >
      <div
        className={`${CONTENEDOR} flex min-h-0 flex-1 flex-col items-center gap-3 pb-4 md:flex-row md:items-center md:gap-10`}
      >
        <div className="w-full md:max-w-sm">
          <h2 className={H2_COMPACTO}>
            Llega, confirma por proximidad Bluetooth… ¡y listo!
          </h2>
          <ol className="mt-3 grid grid-cols-3 gap-2 md:mt-6 md:grid-cols-1 md:gap-3">
            <li data-step-1 className={LI}>
              <span className="flex items-center gap-1.5">
                <span data-step-badge-1 className={BADGE}>
                  1
                </span>
                <span className="md:hidden">Beacon</span>
                <span className="hidden md:inline">Detecta el beacon</span>
              </span>
              <span className={DESC}>
                La app reconoce el beacon del local y toma tu ubicación con GPS
                nativo.
              </span>
            </li>
            <li data-step-2 className={LI}>
              <span className="flex items-center gap-1.5">
                <span data-step-badge-2 className={BADGE}>
                  2
                </span>
                <span className="md:hidden">Candados</span>
                <span className="hidden md:inline">Doble candado</span>
              </span>
              <span className={DESC}>
                Beacon del punto, GPS anti-simulación, proximidad Bluetooth y
                reloj automático: todo en milisegundos.
              </span>
            </li>
            <li data-step-3 className={LI}>
              <span className="flex items-center gap-1.5">
                <span data-step-badge-3 className={BADGE}>
                  3
                </span>
                <span>¡Listo!</span>
              </span>
              <span className={DESC}>
                Registro firmado con la llave del teléfono: hora exacta, folio y
                cadena íntegra.
              </span>
            </li>
          </ol>
          {/* Progreso de los 3 pasos (solo móvil): GSAP anima el scaleX del relleno. */}
          <div
            data-step-progress
            aria-hidden="true"
            className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-200/70 md:hidden"
          >
            <div
              data-step-progress-fill
              className="h-full w-full origin-left scale-x-0 rounded-full bg-[#4DB8E6]"
            />
          </div>
          {/* Solo móvil: el texto del paso activo (GSAP lo oculta/muestra; sin JS se ven apilados). */}
          <div
            data-step-texts
            className={`relative mt-2 min-h-[5.5rem] w-full md:hidden ${PINNED_STEP_TEXTS}`}
          >
            <p data-step-text-1 className={PASO}>
              La app reconoce el beacon del local y toma tu ubicación con GPS
              nativo.
            </p>
            <p data-step-text-2 className={PASO}>
              Beacon del punto, GPS anti-simulación, proximidad Bluetooth y
              reloj automático: todo en milisegundos.
            </p>
            <p data-step-text-3 className={PASO}>
              Registro firmado con la llave del teléfono: hora exacta, folio y
              cadena íntegra.
            </p>
          </div>
        </div>
        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
          <div
            data-phone
            aria-hidden="true"
            className="flex max-h-[56svh] w-[270px] flex-col overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-sm md:max-h-none md:w-full md:max-w-[320px]"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
              <span className="size-2 rounded-full bg-[#16A34A]" />
              <p className="text-sm font-bold text-[#13222C]">PeopleCheck Pro</p>
              <p className="text-sm text-[#15803D]">en línea</p>
            </div>
            <div className="flex flex-col gap-2.5 bg-[#F8FAFC] p-3">
              <div
                data-bubble-1
                className="rounded-2xl border border-slate-200 bg-white p-2.5"
              >
                <div className="flex items-center gap-2">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4DB8E6]/15 text-[#0C77AC]">
                    <Bluetooth aria-hidden="true" className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#13222C]">
                      Beacon detectado
                    </p>
                    <p className="truncate text-xs text-slate-600">
                      Sucursal Centro
                    </p>
                  </div>
                  <span className="ml-auto shrink-0 rounded-full bg-[#DCFCE7] px-2 py-0.5 text-xs font-bold text-[#166534]">
                    GPS ✓
                  </span>
                </div>
              </div>
              <div
                data-bubble-2
                className="rounded-2xl border border-slate-200 bg-white p-2.5"
              >
                <p className="text-xs font-bold text-[#13222C]">Doble candado</p>
                <ul className="mt-1.5 space-y-1">
                  {CANDADOS.map((candado) => (
                    <li
                      key={candado}
                      data-candado
                      className="flex items-center gap-1.5 text-xs text-[#13222C]/80"
                    >
                      <Check
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-[#16A34A]"
                      />
                      {candado}
                    </li>
                  ))}
                </ul>
              </div>
              <div
                data-bubble-3
                className="rounded-2xl bg-[#15803D] px-3 py-2 text-white"
              >
                <p className="text-sm font-bold">✔ Entrada registrada</p>
                <p className="text-xs">08:58 · Folio 7C9A</p>
                <p className="mt-0.5 text-xs text-white/80">
                  Firma del dispositivo ✓
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
