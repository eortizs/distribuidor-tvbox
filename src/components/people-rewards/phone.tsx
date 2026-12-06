import type { ReactNode } from "react"
import {
  CameraIcon,
  ChevronLeftIcon,
  PlusIcon,
  SmileIcon,
  VideoIcon,
} from "lucide-react"

import {
  textoCatalogoRecompensas,
  textoInvitacionLealtadV2,
  textoSaldoRecompensas,
  type ItemCatalogoTexto,
} from "@/lib/recompensas"

/**
 * Teléfono con la conversación de WhatsApp del sitio de People Rewards
 * (people-rewards.com). Las pantallas se renderizan con los TEXTOS REALES
 * del sistema (importados de `src/lib/recompensas.ts`, fuente única) —
 * prohibido reescribirlos a mano: el sitio nunca muestra un mensaje que el
 * sistema no manda. Solo cambia la presentación: los marcadores `*negrita*`
 * que WhatsApp pinta en negritas se renderizan como <strong>.
 *
 * Sin estado ni APIs de request: lo consumen el hero y la demo con pestañas
 * de un sitio prerenderizado.
 */

const NEGOCIO = "Miscelánea Lupita"
const MXN_POR_PUNTO = 10
/** Puntos del ejemplo: $145.00 de compra a $10.00 por punto ⇒ 14 (piso). */
export const PUNTOS_DEMO = 14
/**
 * Horas de la conversación de ejemplo, en el orden en que el sistema entrega
 * cada mensaje: primero el ticket del pago, después la invitación (cita los
 * puntos de ESA compra), luego la respuesta del cliente y sus consultas.
 */
const HORA_TICKET = "16:02"
const HORA_INVITACION = "16:03"
const HORA_RESPUESTA = "16:04"
const HORA_CONSULTA = "16:05"
const HORA_CATALOGO = "16:06"

const CATALOGO_DEMO: ItemCatalogoTexto[] = [
  { nombre: "Café de cortesía", puntos: 20, disponible: true },
  { nombre: "Refresco 600 ml", puntos: 35, disponible: true },
  { nombre: "Pan de caja", puntos: 15, disponible: true },
]

/** Conversación de ejemplo (los textos los produce el sistema). */
export const TEXTOS_DEMO = {
  invitacion: textoInvitacionLealtadV2({
    puntosGanados: PUNTOS_DEMO,
    programaActivo: true,
    mxnPorPunto: MXN_POR_PUNTO,
  }),
  saldo: textoSaldoRecompensas({
    puntos: PUNTOS_DEMO,
    mxnPorPunto: MXN_POR_PUNTO,
    negocio: NEGOCIO,
  }),
  catalogo: textoCatalogoRecompensas(CATALOGO_DEMO, { negocio: NEGOCIO }),
} as const

export type PantallaWhatsapp = "portada" | "invitacion" | "ticket" | "puntos" | "catalogo"

/** Reloj del teléfono: la hora del último mensaje de cada pantalla. */
const HORA_RELOJ: Record<PantallaWhatsapp, string> = {
  portada: HORA_INVITACION,
  ticket: HORA_TICKET,
  invitacion: HORA_RESPUESTA,
  puntos: HORA_CONSULTA,
  catalogo: HORA_CATALOGO,
}

/** Renderiza el texto del canal: `*negrita*` → <strong>. */
function textoWpp(text: string): ReactNode[] {
  const partes = text.split(/\*(.+?)\*/g)
  return partes.map((parte, index) =>
    index % 2 === 1 ? (
      <strong key={index} className="font-semibold">
        {parte}
      </strong>
    ) : (
      <span key={index}>{parte}</span>
    )
  )
}

/** Isotipo de la marca (globo de diálogo) con el color de `currentColor`. */
export function Globo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 142 133" aria-hidden="true" className={className} fill="currentColor">
      <path d="M 142.000 49.250 Q 139.729 22.732 111.988 9.404 C 74.453 -8.629 14.465 1.137 2.335 46.402 C -6.734 80.241 18.070 111.055 45.296 127.867 C 48.571 129.889 65.386 135.956 57.088 128.272 Q 36.892 109.572 88.206 98.706 C 109.950 94.102 140.458 79.388 142.000 54.000 L 142.000 49.250 Z M 16.626 43.960 Q 3.901 70.994 22.285 102.081 Q 23.764 104.581 22.838 103.776 Q 17.252 98.917 10.932 84.180 C -7.014 42.330 30.123 6.614 70.874 7.282 C 78.202 7.402 67.026 8.198 65.323 8.582 Q 29.470 16.674 16.626 43.960 Z" />
    </svg>
  )
}

const TICKET_ANCHO_PX = 176
const DIENTE_PX = 8
const ALTO_DIENTE_PX = 5
/** Borde inferior en sierra del ticket (recorte con `clip-path`). */
const TICKET_SIERRA = (() => {
  const puntos = ["0% 0%", "100% 0%", `100% calc(100% - ${ALTO_DIENTE_PX}px)`]
  const pct = (px: number) => `${((px / TICKET_ANCHO_PX) * 100).toFixed(4)}%`
  for (let i = TICKET_ANCHO_PX / DIENTE_PX - 1; i >= 0; i -= 1) {
    puntos.push(
      `${pct(i * DIENTE_PX + DIENTE_PX / 2)} 100%`,
      `${pct(i * DIENTE_PX)} calc(100% - ${ALTO_DIENTE_PX}px)`
    )
  }
  return `polygon(${puntos.join(", ")})`
})()

const RENGLONES_TICKET: ReadonlyArray<readonly [string, number]> = [
  ["2× Café grande", 110],
  ["1× Rol de canela", 35],
]
const TOTAL_TICKET = RENGLONES_TICKET.reduce((suma, [, importe]) => suma + importe, 0)

/** Cifra de dinero del ticket, con la forma que imprime el banco: $145.00. */
function dinero(monto: number): string {
  return `$${monto.toFixed(2)}`
}

/** Ticket de compra en papel (la imagen que el cliente recibe por WhatsApp). */
function TicketRecibo() {
  return (
    <div
      className="w-[176px] bg-white text-[#111B21] drop-shadow-[0_10px_18px_rgba(11,43,60,0.2)]"
      style={{ clipPath: TICKET_SIERRA }}
    >
      <div className="px-3 pt-3 pb-2.5 text-center">
        <Globo className="mx-auto size-4 text-[#4CB8E6]" />
        <p className="mt-1 text-[11px] leading-tight font-extrabold text-[#16242E]">{NEGOCIO}</p>
        <p className="mt-0.5 text-[8.5px] font-bold tracking-[0.14em] text-[#5A6B75] uppercase">
          Ticket de compra
        </p>
      </div>
      <div className="mx-3 border-t border-dashed border-[#C9D6DE]" />
      <dl className="flex flex-col gap-1.5 px-3 py-2 text-[10.5px] leading-none">
        {RENGLONES_TICKET.map(([nombre, importe]) => (
          <div key={nombre} className="flex items-center justify-between gap-2">
            <dt>{nombre}</dt>
            <dd className="tabular-nums">{dinero(importe)}</dd>
          </div>
        ))}
      </dl>
      <div className="mx-3 border-t border-dashed border-[#C9D6DE]" />
      <div className="flex flex-col gap-1.5 px-3 pt-2 pb-3.5 text-[10.5px] leading-none">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[#14618F]">Puntos ganados</span>
          <span className="rounded-md bg-[#DDF1FC] px-1.5 py-1 text-[10px] font-extrabold text-[#0C3752] tabular-nums">
            +{PUNTOS_DEMO}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[11.5px] font-extrabold text-[#16242E]">
          <span>Total</span>
          <span className="tabular-nums">{dinero(TOTAL_TICKET)} MXN</span>
        </div>
      </div>
    </div>
  )
}

function Ticks() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 11"
      className="h-[9px] w-[14px] shrink-0"
      fill="none"
      stroke="#53BDEB"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
    >
      <path d="M1 5.8 4.2 9 10.5 2.2" />
      <path d="M8.2 7.6 9.4 9 15.2 2.2" />
    </svg>
  )
}

function Burbuja({
  lado,
  hora,
  imagen,
  pie,
  children,
}: {
  lado: "cliente" | "negocio"
  hora: string
  /** Mensaje con imagen: el papel sin relleno de texto y el pie debajo. */
  imagen?: boolean
  pie?: string
  children: ReactNode
}) {
  const propia = lado === "cliente"
  return (
    <div className={`flex w-full ${propia ? "justify-end" : "justify-start"}`}>
      <div
        className={`relative max-w-[88%] rounded-xl text-xs leading-[1.4] text-[#111B21] shadow-[0_1px_0.5px_rgba(0,0,0,0.1)] ${
          propia
            ? "rounded-tr-sm bg-[#DCF8C6]"
            : "rounded-tl-sm bg-white"
        } ${imagen ? "p-1.5" : "px-2.5 py-1.5"}`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 7 10"
          className={`absolute top-0 h-[10px] w-[7px] shrink-0 ${propia ? "-right-[6px]" : "-left-[6px] -scale-x-100"} ${
            propia ? "fill-[#DCF8C6]" : "fill-white"
          }`}
        >
          <path d="M0 0h7v10C7 4.2 4 1 0 0z" />
        </svg>
        {imagen ? (
          <div>
            {children}
            {pie ? (
              <div className="mt-1 flex items-center justify-between gap-3 px-0.5 text-[11px] leading-none">
                <span>{pie}</span>
                <span className="text-[9px] text-[#5A6B75] tabular-nums">{hora}</span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="whitespace-pre-line">{children}</div>
        )}
        {imagen ? null : (
          <span className="mt-0.5 flex items-center justify-end gap-1 text-[9px] leading-none text-[#5A6B75]">
            <span className="tabular-nums">{hora}</span>
            {propia && <Ticks />}
          </span>
        )}
      </div>
    </div>
  )
}

/** Conversación de cada pantalla (texto real del sistema). */
function Conversacion({ pantalla }: { pantalla: PantallaWhatsapp }) {
  switch (pantalla) {
    case "portada":
    case "ticket":
      return (
        <>
          <Burbuja lado="negocio" hora={HORA_TICKET} imagen pie="Ticket de compra">
            <TicketRecibo />
          </Burbuja>
          {pantalla === "portada" && (
            <Burbuja lado="negocio" hora={HORA_INVITACION}>
              {textoWpp(TEXTOS_DEMO.invitacion)}
            </Burbuja>
          )}
        </>
      )
    case "invitacion":
      return (
        <>
          <Burbuja lado="negocio" hora={HORA_INVITACION}>
            {textoWpp(TEXTOS_DEMO.invitacion)}
          </Burbuja>
          <Burbuja lado="cliente" hora={HORA_RESPUESTA}>
            1
          </Burbuja>
        </>
      )
    case "puntos":
      return (
        <>
          <Burbuja lado="cliente" hora={HORA_CONSULTA}>
            PUNTOS
          </Burbuja>
          <Burbuja lado="negocio" hora={HORA_CONSULTA}>
            {textoWpp(TEXTOS_DEMO.saldo)}
          </Burbuja>
        </>
      )
    case "catalogo":
      return (
        <>
          <Burbuja lado="cliente" hora={HORA_CATALOGO}>
            RECOMPENSAS
          </Burbuja>
          <Burbuja lado="negocio" hora={HORA_CATALOGO}>
            {textoWpp(TEXTOS_DEMO.catalogo)}
          </Burbuja>
        </>
      )
  }
}

function IconoSenal() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 11" className="h-[10px] w-4" fill="currentColor">
      <rect x="0" y="7" width="3" height="4" rx="0.6" />
      <rect x="4.3" y="4.7" width="3" height="6.3" rx="0.6" />
      <rect x="8.6" y="2.3" width="3" height="8.7" rx="0.6" />
      <rect x="12.9" y="0" width="3" height="11" rx="0.6" opacity="0.35" />
    </svg>
  )
}

function IconoWifi() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 11"
      className="h-[10px] w-4"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="1.6"
    >
      <path d="M1 3.6a10.5 10.5 0 0 1 14 0" />
      <path d="M3.8 6.4a6.4 6.4 0 0 1 8.4 0" />
      <path d="M6.6 9.1a2.4 2.4 0 0 1 2.8 0" />
    </svg>
  )
}

function IconoBateria() {
  return (
    <svg aria-hidden="true" viewBox="0 0 25 12" className="h-3 w-[25px]">
      <rect x="0.5" y="0.5" width="21" height="11" rx="3" fill="none" stroke="currentColor" opacity="0.4" />
      <rect x="2" y="2" width="18" height="8" rx="1.8" fill="currentColor" />
      <path d="M23 4v4a2.2 2.2 0 0 0 0-4z" fill="currentColor" opacity="0.4" />
    </svg>
  )
}

/**
 * Teléfono con una pantalla de la conversación. `className` ajusta el ancho
 * (contenedor) y la sombra según la superficie donde viva.
 */
export function TelefonoWhatsapp({
  pantalla,
  className = "",
}: {
  pantalla: PantallaWhatsapp
  /** Clases del MARCO redondeado (la sombra debe abrazar el teléfono, no su caja). */
  className?: string
}) {
  return (
    <div className="relative mx-auto w-full max-w-[320px]">
      {/* Botones laterales */}
      <span aria-hidden="true" className="absolute top-[88px] -left-[2px] h-[22px] w-[2px] rounded-l-sm bg-[#2A353D]" />
      <span aria-hidden="true" className="absolute top-[118px] -left-[2px] h-[22px] w-[2px] rounded-l-sm bg-[#2A353D]" />
      <span aria-hidden="true" className="absolute top-[132px] -right-[2px] h-[34px] w-[2px] rounded-r-sm bg-[#2A353D]" />

      <div className={`rounded-[2.75rem] bg-[#0B141A] p-[9px] ${className}`}>
        <div className="relative flex h-[560px] flex-col overflow-hidden rounded-[2.2rem] bg-[#ECE5DD]">
          {/* Isla dinámica */}
          <span
            aria-hidden="true"
            className="absolute top-[7px] left-1/2 h-[22px] w-[74px] -translate-x-1/2 rounded-full bg-[#0B141A]"
          />

          <div
            aria-hidden="true"
            className="flex h-[34px] shrink-0 items-center justify-between bg-[#F7F8FA] pr-5 pl-6 text-[11px] font-semibold text-[#111B21]"
          >
            <span className="tabular-nums">{HORA_RELOJ[pantalla]}</span>
            <span className="flex items-center gap-1.5">
              <IconoSenal />
              <IconoWifi />
              <IconoBateria />
            </span>
          </div>

          <div
            aria-hidden="true"
            className="flex shrink-0 items-center gap-2.5 border-b border-[#E5E1DA] bg-[#F7F8FA] px-3 py-2.5"
          >
            <ChevronLeftIcon className="size-5 shrink-0 text-[#008069]" />
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
              <Globo className="size-5 text-[#4CB8E6]" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[13px] leading-tight font-semibold text-[#111B21]">
                {NEGOCIO}
              </span>
              <span className="text-[11px] leading-tight text-[#008069]">en línea</span>
            </div>
            <VideoIcon className="size-5 shrink-0 text-[#008069]" />
          </div>

          <div className="relative flex flex-1 flex-col gap-1.5 overflow-hidden px-2.5 pt-2 [background-image:radial-gradient(rgba(17,27,33,0.05)_1px,transparent_1.3px)] [background-size:12px_12px]">
            <div aria-hidden="true" className="flex justify-center">
              <span className="rounded-lg bg-white/90 px-2 py-1 text-[9.5px] leading-none font-medium text-[#5A6B75] shadow-xs">
                Hoy
              </span>
            </div>
            <Conversacion pantalla={pantalla} />
          </div>

          <div
            aria-hidden="true"
            className="shrink-0 border-t border-[#E5E1DA] bg-[#F7F8FA] px-2.5 pt-2 pb-1"
          >
            <div className="flex items-center gap-2">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#008069] text-white">
                <PlusIcon className="size-5" />
              </span>
              <span className="flex h-9 min-w-0 flex-1 items-center justify-between rounded-full bg-white px-3 text-[12px] text-[#5A6B75]">
                Mensaje
                <SmileIcon className="size-4 shrink-0 text-[#5A6B75]" />
              </span>
              <CameraIcon className="size-5 shrink-0 text-[#5A6B75]" />
            </div>
            <span className="mx-auto mt-2 mb-0.5 block h-1 w-24 rounded-full bg-[#111B21]/80" />
          </div>
        </div>
      </div>
    </div>
  )
}

