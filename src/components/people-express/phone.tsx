import type { ReactNode } from "react"

/**
 * Mockups ligeros de celular para el sitio de People Express
 * (people-express.com). Son ILUSTRATIVOS: el producto (menú por WhatsApp,
 * comanda impresa, comprobante) NO vive en este repositorio, así que los
 * textos de las pantallas NO son textos reales del sistema. Si el producto
 * se implementa después, sustituirlos por los reales.
 *
 * Sin estado ni APIs de request: lo consume un sitio prerenderizado.
 */

/** Nombre de ejemplo del negocio en los mockups. */
const NEGOCIO = "Taquería El Güero"

/** Marco minimalista de teléfono: píldora superior y contenido. */
export function TelefonoMockup({
  children,
  className = "",
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`relative mx-auto w-full max-w-[240px] ${className}`}>
      <div className="rounded-[1.9rem] bg-[#0B141A] p-[7px] shadow-[0_18px_36px_-18px_rgba(8,34,47,0.55)]">
        <div className="relative flex h-[400px] flex-col overflow-hidden rounded-[1.55rem] bg-[#F3F4F6]">
          {/* Píldora superior (isla) */}
          <span
            aria-hidden="true"
            className="absolute top-1.5 left-1/2 z-10 h-[14px] w-[52px] -translate-x-1/2 rounded-full bg-[#0B141A]"
          />
          {children}
        </div>
      </div>
    </div>
  )
}

/** Cabecera de chat dentro del mockup (barra tipo WhatsApp). */
function CabeceraChat() {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-black/5 bg-white px-3 pt-6 pb-2.5">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#DDF1FC] text-[11px] font-bold text-[#0C3752]">
        G
      </span>
      <div className="min-w-0">
        <p className="truncate text-[11px] leading-tight font-semibold text-[#111B21]">
          {NEGOCIO}
        </p>
        <p className="text-[9px] leading-tight text-[#008069]">en línea</p>
      </div>
    </div>
  )
}

function Burbuja({
  lado,
  children,
}: {
  lado: "cliente" | "negocio"
  children: ReactNode
}) {
  const propia = lado === "cliente"
  return (
    <div className={`flex w-full ${propia ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[86%] rounded-xl px-2 py-1.5 text-[10px] leading-snug text-[#111B21] shadow-[0_1px_0.5px_rgba(0,0,0,0.08)] ${
          propia ? "rounded-tr-sm bg-[#DCF8C6]" : "rounded-tl-sm bg-white"
        }`}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * Paso 1 — el cliente escribe "Hola" y recibe el menú interactivo.
 */
export function PantallaChat() {
  return (
    <div className="flex h-full flex-col">
      <CabeceraChat />
      <div className="flex flex-1 flex-col gap-1.5 bg-[#ECE5DD] px-2.5 py-2.5">
        <Burbuja lado="cliente">Hola 👋</Burbuja>
        <Burbuja lado="negocio">
          ¡Hola! Bienvenido. Este es tu menú para recoger:
        </Burbuja>
        <div className="w-full rounded-xl bg-white p-2 shadow-[0_1px_0.5px_rgba(0,0,0,0.08)]">
          <p className="text-[9px] font-bold tracking-wide text-[#5A6B75] uppercase">
            Menú interactivo
          </p>
          <ul className="mt-1.5 flex flex-col gap-1 text-[10px] text-[#111B21]">
            <li className="flex items-center justify-between gap-2">
              <span>Taco de pastor</span>
              <span className="font-semibold tabular-nums">$18</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>Torta cubana</span>
              <span className="font-semibold tabular-nums">$55</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>Refresco 600 ml</span>
              <span className="font-semibold tabular-nums">$20</span>
            </li>
          </ul>
          <span className="mt-2 flex h-7 items-center justify-center rounded-full bg-[#4CB8E6] text-[10px] font-bold text-[#08222F]">
            Armar mi pedido
          </span>
        </div>
      </div>
    </div>
  )
}

const PEDIDO_DEMO: ReadonlyArray<{
  nombre: string
  cantidad: number
  nota?: string
  importe: number
}> = [
  { nombre: "Taco de pastor", cantidad: 2, nota: "sin cebolla", importe: 36 },
  { nombre: "Torta cubana", cantidad: 1, nota: "para llevar", importe: 55 },
]

/**
 * Paso 2 — el cliente arma su pedido con notas y confirma, sin fila.
 */
export function PantallaPedido() {
  const total = PEDIDO_DEMO.reduce((suma, renglon) => suma + renglon.importe, 0)
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between bg-white px-3 pt-6 pb-2.5">
        <p className="text-[11px] font-bold text-[#111B21]">Tu pedido</p>
        <span className="rounded-full bg-[#DDF1FC] px-2 py-0.5 text-[9px] font-bold text-[#0C3752]">
          Para recoger
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 bg-[#F3F4F6] px-3 py-3">
        {PEDIDO_DEMO.map((renglon) => (
          <div
            key={renglon.nombre}
            className="rounded-xl bg-white p-2.5 shadow-[0_1px_2px_rgba(8,34,47,0.08)]"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10.5px] font-semibold text-[#111B21]">
                {renglon.cantidad}× {renglon.nombre}
              </p>
              <p className="text-[10.5px] font-semibold text-[#111B21] tabular-nums">
                ${renglon.importe}
              </p>
            </div>
            {renglon.nota ? (
              <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-[#F3F8FC] px-1.5 py-0.5 text-[9px] font-semibold text-[#14618F]">
                {renglon.nota}
              </span>
            ) : null}
          </div>
        ))}
        <div className="mt-auto rounded-xl bg-white p-2.5 shadow-[0_1px_2px_rgba(8,34,47,0.08)]">
          <div className="flex items-center justify-between gap-2 text-[11px] font-extrabold text-[#111B21]">
            <span>Total</span>
            <span className="tabular-nums">${total}.00 MXN</span>
          </div>
          <span className="mt-2 flex h-8 items-center justify-center rounded-full bg-[#4CB8E6] text-[10.5px] font-bold text-[#08222F]">
            Confirmar pedido
          </span>
        </div>
      </div>
    </div>
  )
}

/**
 * Paso 3 — la orden llega al celular del dueño y sale impresa en cocina.
 */
export function PantallaComanda() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between bg-white px-3 pt-6 pb-2.5">
        <p className="text-[11px] font-bold text-[#111B21]">{NEGOCIO}</p>
        <span className="relative flex size-4 items-center justify-center rounded-full bg-[#B72730] text-[8px] font-bold text-white">
          1
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2.5 bg-[#ECE5DD] px-3 py-3">
        {/* Notificación en el celular del dueño */}
        <div className="rounded-xl bg-white p-2.5 shadow-[0_6px_14px_-6px_rgba(8,34,47,0.35)]">
          <p className="text-[9px] font-bold tracking-wide text-[#B72730] uppercase">
            Nuevo pedido · ahora
          </p>
          <p className="mt-1 text-[10.5px] leading-snug font-semibold text-[#111B21]">
            Pedido #23 · 2 tacos de pastor y 1 torta cubana. Cliente llega en 15
            min.
          </p>
        </div>
        {/* Comanda impresa en cocina (papel térmico) */}
        <div className="mt-auto bg-white px-2.5 pt-2 pb-1.5 shadow-[0_8px_16px_-8px_rgba(8,34,47,0.4)]">
          <p className="text-center text-[9px] font-bold tracking-[0.12em] text-[#111B21] uppercase">
            Comanda #23
          </p>
          <div className="my-1.5 border-t border-dashed border-[#C9D6DE]" />
          <ul className="flex flex-col gap-1 text-[9.5px] leading-none text-[#111B21]">
            <li className="flex items-start justify-between gap-2">
              <span>2× Taco de pastor</span>
              <span className="font-bold text-[#B72730]">SIN CEBOLLA</span>
            </li>
            <li className="flex items-start justify-between gap-2">
              <span>1× Torta cubana</span>
              <span className="font-bold text-[#B72730]">PARA LLEVAR</span>
            </li>
          </ul>
          <div className="my-1.5 border-t border-dashed border-[#C9D6DE]" />
          <p className="text-center text-[9px] font-semibold text-[#5A6B75]">
            Recoger en mostrador
          </p>
        </div>
      </div>
    </div>
  )
}
