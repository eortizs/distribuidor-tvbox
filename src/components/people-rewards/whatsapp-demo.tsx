"use client"

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"

import {
  TelefonoWhatsapp,
  type PantallaWhatsapp,
} from "@/components/people-rewards/phone"

/**
 * «Lo que tu cliente ve en su WhatsApp»: las cuatro pantallas del programa
 * (invitación, ticket, PUNTOS y RECOMPENSAS) en un teléfono, una a la vez y
 * con los TEXTOS REALES del sistema (los trae `phone.tsx`, fuente única —
 * prohibido reescribirlos a mano). Pestañas con navegación por teclado
 * (flechas, Inicio y Fin); es el único estado de la sección.
 *
 * `children` es el texto explicativo de la sección (lo renderiza el servidor
 * y viaja como prop): en móvil va primero —título, pestañas, teléfono— y en
 * escritorio las pestañas ocupan un renglón propio arriba y el texto queda a
 * la izquierda del teléfono.
 */

const PESTANAS: ReadonlyArray<{
  id: PantallaWhatsapp
  etiqueta: string
  pie: string
}> = [
  { id: "invitacion", etiqueta: "Invitación", pie: "La invitación después de su compra" },
  { id: "ticket", etiqueta: "Ticket", pie: "Su ticket con los puntos ganados" },
  { id: "puntos", etiqueta: "PUNTOS", pie: "Su consulta de saldo" },
  { id: "catalogo", etiqueta: "Recompensas", pie: "Su consulta de recompensas" },
]

export function WhatsappDemoRecompensas({ children }: { children: ReactNode }) {
  const idBase = useId()
  const [activa, setActiva] = useState<PantallaWhatsapp>("invitacion")
  const botones = useRef<Array<HTMLButtonElement | null>>([])

  const onTecla = (evento: KeyboardEvent<HTMLDivElement>) => {
    const actual = PESTANAS.findIndex((pestana) => pestana.id === activa)
    let siguiente = actual
    if (evento.key === "ArrowRight") siguiente = (actual + 1) % PESTANAS.length
    else if (evento.key === "ArrowLeft")
      siguiente = (actual - 1 + PESTANAS.length) % PESTANAS.length
    else if (evento.key === "Home") siguiente = 0
    else if (evento.key === "End") siguiente = PESTANAS.length - 1
    else return
    evento.preventDefault()
    setActiva(PESTANAS[siguiente].id)
    botones.current[siguiente]?.focus()
  }

  const actual = PESTANAS.find((pestana) => pestana.id === activa) ?? PESTANAS[0]

  return (
    <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-x-14">
      <div className="lg:col-start-1 lg:row-start-2">{children}</div>

      <div
        role="tablist"
        aria-label="Pantallas del programa en el WhatsApp de tu cliente"
        onKeyDown={onTecla}
        className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:col-span-2 lg:row-start-1 lg:mx-auto lg:w-full lg:max-w-2xl"
      >
        {PESTANAS.map((pestana, indice) => {
          const seleccionada = pestana.id === activa
          return (
            <button
              key={pestana.id}
              ref={(nodo) => {
                botones.current[indice] = nodo
              }}
              type="button"
              role="tab"
              id={`${idBase}-tab-${pestana.id}`}
              aria-selected={seleccionada}
              aria-controls={`${idBase}-panel`}
              tabIndex={seleccionada ? 0 : -1}
              onClick={() => setActiva(pestana.id)}
              className={`flex min-h-12 items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold transition-[background-color,scale] duration-150 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                seleccionada
                  ? "bg-[#16242E] text-white shadow-[0_12px_24px_-12px_rgba(8,34,47,0.6)] focus-visible:ring-offset-[#16242E]"
                  : "bg-[#E9F1F6] text-[#16242E] hover:bg-[#DDE8EF] focus-visible:ring-offset-white"
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold leading-none tabular-nums ${
                  seleccionada ? "bg-[#4CB8E6] text-[#08222F]" : "bg-white text-[#14618F]"
                }`}
              >
                {indice + 1}
              </span>
              {pestana.etiqueta}
            </button>
          )
        })}
      </div>

      <div
        key={activa}
        role="tabpanel"
        id={`${idBase}-panel`}
        aria-labelledby={`${idBase}-tab-${activa}`}
        className="pr-aparecer lg:col-start-2 lg:row-start-2"
      >
        <p className="text-center text-sm leading-relaxed font-medium text-pretty text-[#5A6B75]">
          {actual.pie}
        </p>
        <div className="mx-auto mt-4 w-full max-w-[320px]">
          <TelefonoWhatsapp
            pantalla={activa}
            className="shadow-[0_40px_70px_-28px_rgba(8,34,47,0.5)]"
          />
        </div>
      </div>
    </div>
  )
}
