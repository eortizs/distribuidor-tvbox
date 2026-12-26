import Link from "next/link"
import {
  ArrowRightIcon,
  BluetoothIcon,
  CheckIcon,
  MessageCircleIcon,
} from "lucide-react"

import {
  CONTENEDOR,
  H2,
  LEAD,
  SCROLL_MT_CHROME,
} from "@/components/peoplecheck/theme"
import { RUTAS_HOME } from "@/lib/peoplecheck-home"
import { PROMO_ENERO_2027 } from "@/lib/peoplecheck-site"

const ESTILO_RUTA = {
  lite: {
    chip: "bg-[#25D366]/15 text-[#15803D]",
    icono: "bg-[#25D366]/15 text-[#15803D]",
    cta: "bg-[#25D366] text-[#13222C] hover:bg-[#25D366]/90",
  },
  pro: {
    chip: "bg-[#4DB8E6]/20 text-[#0C77AC]",
    icono: "bg-[#4DB8E6]/15 text-[#0C77AC]",
    cta: "bg-[#4DB8E6] text-[#13222C] hover:bg-[#4DB8E6]/90",
  },
} as const

const ICONO_RUTA = {
  lite: MessageCircleIcon,
  pro: BluetoothIcon,
} as const

export function HomeEscena4Rutas() {
  return (
    <section
      id="rutas"
      data-escena-4
      aria-labelledby="titulo-rutas"
      className={`relative flex w-full flex-col justify-center overflow-hidden bg-[#13222C] py-16 md:min-h-[100svh] md:py-24 ${SCROLL_MT_CHROME}`}
    >
      <div className={`${CONTENEDOR} flex flex-col gap-10 md:gap-12`}>
        <div data-copy className="flex flex-col items-center gap-4 text-center">
          <span className="rounded-full bg-[#4DB8E6]/15 px-3 py-1 text-xs font-bold uppercase tracking-widest text-[#4DB8E6]">
            Elige tu ruta
          </span>
          <h2 id="titulo-rutas" className={`${H2} text-white`}>
            Dos rutas, el mismo blindaje.
          </h2>
          <p className={`max-w-2xl ${LEAD} text-white/75`}>
            ¿Equipo de 1 a 10 o varias sucursales? Elige la que cabe en tu
            operación: las dos comparten reportes inalterables y defensa legal.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6">
          {RUTAS_HOME.map((ruta) => {
            const estilo = ESTILO_RUTA[ruta.id]
            const Icono = ICONO_RUTA[ruta.id]
            const esPromoLite =
              ruta.id === "lite" && PROMO_ENERO_2027.activa
            return (
              <Link
                key={ruta.id}
                href={ruta.href}
                data-ruta
                data-ruta-tipo={ruta.id}
                className="group flex min-w-0 flex-col gap-4 rounded-3xl bg-white p-5 text-left text-[#13222C] shadow-xl transition-colors hover:bg-[#F8FAFC] sm:p-8"
              >
                <div className="flex items-center gap-3">
                  <span
                    data-ruta-icono
                    className={`flex size-11 shrink-0 items-center justify-center rounded-full ${estilo.icono}`}
                  >
                    <Icono aria-hidden="true" className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${estilo.chip}`}
                    >
                      {ruta.modalidad}
                    </span>
                    <h3 className="mt-1 text-xl font-extrabold tracking-tight sm:text-2xl">
                      {ruta.nombre}
                    </h3>
                  </div>
                </div>
                {esPromoLite ? (
                  <>
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <span data-ruta-precio className="inline-flex items-baseline gap-1">
                        <span className="text-4xl font-black tracking-tight sm:text-5xl">
                          $0
                        </span>
                        <span className="text-sm font-semibold text-slate-500">
                          MXN el primer mes
                        </span>
                      </span>
                    </p>
                    <p className="-mt-2 text-xs font-bold text-[#0C77AC] sm:text-sm">
                      {PROMO_ENERO_2027.precioLite.luego}
                    </p>
                  </>
                ) : (
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm font-semibold text-slate-500">Desde</span>
                    <span data-ruta-precio className="inline-flex items-baseline gap-1">
                      <span className="text-4xl font-black tracking-tight sm:text-5xl">
                        ${ruta.precioDesdeMxn}
                      </span>
                      <span className="text-sm font-semibold text-slate-500">MXN/mes</span>
                    </span>
                  </p>
                )}
                <p className="text-sm font-semibold text-[#13222C]">{ruta.encabezado}</p>
                <p className="text-sm leading-relaxed text-slate-600">{ruta.ideal}</p>
                <ul className="flex flex-col gap-2">
                  {ruta.beneficios.map((beneficio) => (
                    <li
                      key={beneficio}
                      className="flex items-start gap-2 text-sm leading-snug text-[#13222C]/85"
                    >
                      <CheckIcon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-[#15803D]"
                      />
                      {beneficio}
                    </li>
                  ))}
                </ul>
                <span
                  className={`mt-auto inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-bold transition-colors ${estilo.cta}`}
                >
                  {ruta.cta}
                  <ArrowRightIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
                  />
                </span>
              </Link>
            )
          })}
        </div>
        <p data-copy-pie className="text-center text-sm text-white/70">
          ¿No sabes cuál te conviene?{" "}
          <a
            href="#calculadora"
            className="font-bold text-[#4DB8E6] underline underline-offset-4 transition-colors hover:text-white"
          >
            Mueve el número de empleados en la calculadora
          </a>
          .
        </p>
      </div>
    </section>
  )
}
