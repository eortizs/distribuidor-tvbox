import Link from "next/link"
import type { ReactNode } from "react"
import {
  BookOpenTextIcon,
  CheckIcon,
  CoffeeIcon,
  PrinterIcon,
  ReceiptTextIcon,
  ScissorsIcon,
  ShoppingBasketIcon,
  SoupIcon,
  StoreIcon,
  MessageCircleIcon,
  UtensilsCrossedIcon,
  XIcon,
} from "lucide-react"

import { ChatAsistente } from "@/components/people-express/assistant-chat"
import { PasosExpress } from "@/components/people-express/steps"
import { FloatingCta } from "@/components/people-rewards/floating-cta"
import { VideoExplicativo } from "@/components/people-rewards/explainer-video"
import {
  PRECIO_MXN,
  demoWaUrl,
  salesWaUrl,
} from "@/lib/people-express-site"

/**
 * Cuerpo del sitio de ventas de People Express (people-express.com): copy
 * VERBATIM de `assets/website.md` (11 secciones, $249 MXN/mes), colores
 * explícitos de marca fuera del sistema ReUI del panel (aislamiento de
 * tema, como spei.link y people-rewards.com): azul `#4CB8E6` solo como
 * acento/fondo — jamás texto sobre blanco; tinta `#4B4B4B`; enlaces
 * `#14618F`; navy `#08222F`/`#0B2B3C`; cierre `#13222C`. Mobile-first con
 * DOS CTA por WhatsApp: ventas (activar) y demo (probar, barra flotante
 * móvil). Sin número configurado, ningún CTA se monta (fail-closed).
 *
 * Prerender estático: sin APIs de request ni BD; los números viajan
 * horneados desde el build. El video va DENTRO del hero (mismo bloque DOM
 * en todos los breakpoints): en `lg` ocupa la columna derecha y en móvil
 * asoma bajo el CTA. Los mockups de celular son ILUSTRATIVOS: el producto
 * no vive en este repo (ver phone.tsx).
 */

/** Elementos que ocultan la barra flotante (video y cierre con su CTA). */
const BARRA_OCULTA_IDS = ["people-express-footer", "people-express-video"]

const VIDEO_SRC = "/people-express-explainer.mp4?v=1"
const VIDEO_POSTER = "/people-express-explainer-poster.png?v=1"
const VIDEO_LABEL = "People Express, 45 segundos"

const CTA_VENTAS_HERO = "Activar pedidos en mi WhatsApp"
const MICRO_PRUEBA = "Sin apps · Sin comisiones por venta · Listo en 5 minutos."

const SIN_EXPRESS: ReadonlyArray<string> = [
  "Pierdes pedidos en hora pico porque nadie puede contestar el WhatsApp a tiempo.",
  "Se te juntan las filas en tu negocio y los clientes desesperados se van.",
  "Anotar pedidos a mano provoca errores en la cocina (\"era sin cebolla\").",
]

const CON_EXPRESS: ReadonlyArray<string> = [
  "Tus clientes arman su pedido solos desde tu WhatsApp en segundos.",
  "La orden llega ordenada a tu celular y sale impresa en tu cocina.",
  "El cliente recibe su comprobante digital y pasa directo por su orden lista.",
]

const INCLUYE: ReadonlyArray<{
  icon: typeof StoreIcon
  titulo: string
  cuerpo: string
}> = [
  {
    icon: BookOpenTextIcon,
    titulo: "Menú digital conectado a tu WhatsApp",
    cuerpo: "Fácil de abrir desde cualquier celular, sin descargar aplicaciones.",
  },
  {
    icon: PrinterIcon,
    titulo: "Recepción en tu celular + Impresión en cocina",
    cuerpo:
      "Compatible con impresoras térmicas Bluetooth/Wi-Fi para que cocina no se detenga.",
  },
  {
    icon: ReceiptTextIcon,
    titulo: "Comprobante digital automático",
    cuerpo: "Tu cliente recibe su nota de pedido en WhatsApp para recoger rápido.",
  },
  {
    icon: MessageCircleIcon,
    titulo: "Asistente IA 24/7",
    cuerpo: "Sube productos, cambia precios y pausa artículos agotados con un mensaje.",
  },
  {
    icon: StoreIcon,
    titulo: "Hecho para pedidos locales",
    cuerpo:
      "Ideal para recoger en negocio o pedir desde la mesa, sin complicarte con logística de repartidores.",
  },
]

const NEGOCIOS: ReadonlyArray<{ icon: typeof StoreIcon; nombre: string }> = [
  { icon: UtensilsCrossedIcon, nombre: "Taquerías y torterías" },
  { icon: CoffeeIcon, nombre: "Cafeterías y panaderías" },
  { icon: SoupIcon, nombre: "Fondas y comida corrida" },
  { icon: ShoppingBasketIcon, nombre: "Misceláneas y abarrotes" },
  { icon: ScissorsIcon, nombre: "Barberías y estéticas" },
  {
    icon: StoreIcon,
    nombre: "Cualquier negocio local con fila o pedidos por WhatsApp",
  },
]

const FAQ: ReadonlyArray<{ pregunta: string; respuesta: string }> = [
  {
    pregunta: "¿Mis clientes tienen que descargar alguna app?",
    respuesta: "No. Todo ocurre dentro del WhatsApp que ya usan todos los días.",
  },
  {
    pregunta: "¿Necesito comprar computadora o equipo especial?",
    respuesta:
      "No. Funciona directo en tu celular. Si quieres imprimir comandas en cocina, puedes conectar cualquier impresora térmica económica.",
  },
  {
    pregunta: "¿Ustedes hacen envíos a domicilio?",
    respuesta:
      "No. El sistema está diseñado para pedidos locales (para recoger en tu negocio o consumo en local), así no te complicas con repartidores ni comisiones.",
  },
  {
    pregunta: "¿Qué pasa si no sé usar tecnología para subir mi menú?",
    respuesta:
      "No te preocupes: le mandas una foto de tu menú o una nota de voz a tu Asistente por WhatsApp y él lo deja listo en minutos.",
  },
]

/** CTA de ventas. `marca` para fondos oscuros, `tinta` para claros. */
function CtaVentas({
  waUrl,
  variante = "tinta",
  compacto = false,
  bloque = false,
  className = "",
}: {
  waUrl: string | null
  variante?: "tinta" | "marca"
  compacto?: boolean
  /** A todo el ancho en móvil. */
  bloque?: boolean
  className?: string
}) {
  if (!waUrl) return null
  const marca = variante === "marca"
  return (
    <a
      href={waUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center justify-center gap-2.5 rounded-full font-bold transition-[background-color,scale] duration-150 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
        marca
          ? "bg-[#4CB8E6] text-[#08222F] hover:bg-[#6CC6EE] focus-visible:ring-white focus-visible:ring-offset-[#08222F]"
          : "bg-[#13222C] text-white hover:bg-[#22343E] focus-visible:ring-[#14618F] focus-visible:ring-offset-white"
      } ${compacto ? "min-h-11 px-5 text-sm" : "min-h-14 px-7 text-base shadow-[0_14px_30px_-12px_rgba(8,34,47,0.5)]"} ${
        bloque ? "w-full sm:w-auto" : ""
      } ${className}`}
    >
      <MessageCircleIcon
        aria-hidden="true"
        className={marca ? "size-5" : "size-5 text-[#4CB8E6]"}
      />
      {CTA_VENTAS_HERO}
    </a>
  )
}

function Titulo({
  children,
  tono = "claro",
  className = "",
}: {
  children: ReactNode
  tono?: "claro" | "oscuro"
  className?: string
}) {
  return (
    <h2
      className={`text-[1.75rem] leading-[1.15] font-extrabold tracking-[-0.025em] text-pretty sm:text-4xl sm:leading-[1.1] ${
        tono === "oscuro" ? "text-white" : "text-[#16242E]"
      } ${className}`}
    >
      {children}
    </h2>
  )
}

const CLASE_CUERPO = "text-base leading-relaxed text-pretty text-[#4B4B4B]"

/** Sección de página: `suave` pinta un panel claro de esquinas redondeadas. */
function Seccion({
  children,
  tono = "blanco",
  id,
}: {
  children: ReactNode
  tono?: "blanco" | "suave"
  id?: string
}) {
  return (
    <section
      id={id}
      className={tono === "suave" ? "rounded-[2.5rem] bg-[#F3F8FC]" : undefined}
    >
      <div className="mx-auto w-full max-w-5xl px-5 py-14 sm:px-8 sm:py-20">{children}</div>
    </section>
  )
}

export function PeopleExpressSite() {
  const ventas = salesWaUrl()
  const demo = demoWaUrl()

  return (
    <>
      {/* ================= 1. Barra superior fija (sticky) ================= */}
      <header className="sticky top-0 z-40 border-b border-[#08222F]/5 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-2 px-5 sm:px-8">
          <Link
            href="/"
            aria-label="People Express, inicio"
            className="flex min-h-11 shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14618F]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/people-express-logo.svg" alt="People Express" className="h-9 w-auto" />
          </Link>
          {ventas ? (
            <a
              href={ventas}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[#13222C] px-5 text-sm font-bold text-white transition-[background-color,scale] duration-150 hover:bg-[#22343E] active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14618F] focus-visible:ring-offset-2"
            >
              <MessageCircleIcon aria-hidden="true" className="size-4 text-[#4CB8E6]" />
              Empezar ahora
            </a>
          ) : null}
        </div>
      </header>

      <main>
        {/* ============ 2-3. Hero + video (mismo bloque DOM) ============ */}
        <section className="relative isolate overflow-hidden rounded-b-[2.5rem] bg-[#08222F] text-white">
          <div aria-hidden="true" className="absolute inset-0 -z-10">
            <div className="absolute inset-0 bg-[linear-gradient(180deg,#08222F_0%,#0B2E42_58%,#0F3D57_100%)]" />
            <div className="absolute -top-[300px] left-1/2 h-[620px] w-[860px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(76,184,230,0.30),transparent)]" />
          </div>

          <div className="mx-auto grid w-full max-w-5xl gap-10 px-5 pt-12 pb-14 sm:px-8 sm:pt-16 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-12 lg:pt-20 lg:pb-20">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full bg-[#4CB8E6]/15 px-3.5 py-2 text-xs font-bold tracking-[0.12em] text-[#9BDDF6] uppercase ring-1 ring-[#4CB8E6]/30 ring-inset">
                <MessageCircleIcon aria-hidden="true" className="size-3.5 text-[#4CB8E6]" />
                Tus pedidos por WhatsApp
              </p>
              <h1 className="mt-5 text-[2.25rem] leading-[1.1] font-extrabold tracking-[-0.03em] text-balance sm:text-5xl sm:leading-[1.06]">
                Recibe pedidos por WhatsApp y{" "}
                <span className="bg-[linear-gradient(100deg,#8FD9F7_0%,#4CB8E6_100%)] bg-clip-text text-transparent">
                  acaba con las filas
                </span>{" "}
                en tu negocio.
              </h1>
              <p className="mt-5 text-base leading-relaxed text-pretty text-white/85 sm:text-lg">
                Tus clientes piden desde tu WhatsApp para recoger en tu local,
                la orden llega directo a tu celular y se imprime en tu cocina
                al instante.
              </p>
              <div className="mt-7 flex flex-col items-center gap-3 lg:items-start">
                <CtaVentas waUrl={ventas} variante="marca" bloque />
                <p className="text-center text-sm leading-relaxed text-white/80 lg:text-left">
                  {MICRO_PRUEBA}
                </p>
              </div>
            </div>

            {/* 3. Video explicativo — dentro del hero; su encabezado asoma
                bajo el CTA en móvil y ocupa la columna derecha en lg. */}
            <div id="people-express-video" className="scroll-mt-20">
              <h2 className="text-center text-lg font-bold text-white sm:text-xl lg:text-left">
                Mira cómo funciona en 45 segundos
              </h2>
              <div className="relative mx-auto mt-4 w-full max-w-[340px] overflow-hidden rounded-[2rem] bg-[#0B141A] p-2 shadow-[0_40px_70px_-28px_rgba(8,34,47,0.7)] ring-1 ring-white/10">
                <VideoExplicativo
                  src={VIDEO_SRC}
                  posterSrc={VIDEO_POSTER}
                  label={VIDEO_LABEL}
                  playTop="27%"
                />
              </div>
            </div>
          </div>
        </section>

        {/* ================= 4. Problema vs. solución ================= */}
        <Seccion>
          <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
            <div className="rounded-3xl bg-[#FCEBEC] p-5 ring-1 ring-[#F5D8DA] sm:p-6">
              <h3 className="text-xl font-extrabold text-[#16242E]">
                Sin People Express
              </h3>
              <p className="mt-1 text-sm font-semibold text-[#B72730]">
                (Lo que hoy te frena)
              </p>
              <ul className="mt-5 flex flex-col gap-3">
                {SIN_EXPRESS.map((dolor) => (
                  <li
                    key={dolor}
                    className="flex items-start gap-3 rounded-2xl bg-white p-4 ring-1 ring-[#F5D8DA] shadow-[0_10px_24px_-16px_rgba(8,34,47,0.28)]"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#FCEBEC] text-[#B72730]"
                    >
                      <XIcon className="size-3.5" strokeWidth={2.75} />
                    </span>
                    <span className="text-base leading-relaxed text-pretty text-[#16242E]">
                      {dolor}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-3xl bg-[#E9F5FC] p-5 ring-1 ring-[#C7E8F8] sm:p-6">
              <h3 className="text-xl font-extrabold text-[#16242E]">
                Con People Express
              </h3>
              <p className="mt-1 text-sm font-semibold text-[#14618F]">
                (Tu negocio en piloto automático)
              </p>
              <ul className="mt-5 flex flex-col gap-3">
                {CON_EXPRESS.map((logro) => (
                  <li
                    key={logro}
                    className="flex items-start gap-3 rounded-2xl bg-white p-4 ring-1 ring-[#C7E8F8] shadow-[0_10px_24px_-16px_rgba(8,34,47,0.28)]"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#E9F5FC] text-[#14618F]"
                    >
                      <CheckIcon className="size-3.5" strokeWidth={2.75} />
                    </span>
                    <span className="text-base leading-relaxed text-pretty text-[#16242E]">
                      {logro}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Seccion>

        {/* ================== 5. Cómo funciona (3 pasos) ================== */}
        <Seccion tono="suave">
          <div className="mx-auto max-w-2xl text-center">
            <Titulo>Cómo funciona en 3 pasos</Titulo>
          </div>
          <div className="mt-10">
            <PasosExpress />
          </div>
        </Seccion>

        {/* ====================== 6. El Asistente IA ====================== */}
        <Seccion>
          <div className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-14">
            <div>
              <Titulo>
                No tienes que aprender a usar ningún sistema. Solo pídeselo a
                tu Asistente.
              </Titulo>
              <p className={`mt-4 ${CLASE_CUERPO}`}>
                Olvídate de paneles complicados. Le escribes o le mandas una
                nota de voz por WhatsApp como a una persona y él hace el
                trabajo.
              </p>
            </div>
            <ChatAsistente />
          </div>
        </Seccion>

        {/* ==================== 7. Todo lo que incluye ==================== */}
        <Seccion tono="suave">
          <div className="mx-auto max-w-2xl text-center">
            <Titulo>Todo lo que incluye</Titulo>
          </div>
          <ul className="mt-10 flex flex-col gap-3 lg:grid lg:grid-cols-2">
            {INCLUYE.map((item) => {
              const Icono = item.icon
              return (
                <li
                  key={item.titulo}
                  className="flex items-start gap-4 rounded-3xl bg-white p-5 ring-1 ring-[#E3EEF5] shadow-[0_14px_30px_-18px_rgba(8,34,47,0.35)] sm:p-6"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#E9F5FC] text-[#14618F]"
                  >
                    <Icono className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-base leading-snug font-bold text-[#16242E]">
                      {item.titulo}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-pretty text-[#4B4B4B]">
                      {item.cuerpo}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        </Seccion>

        {/* =================== 8. Para qué negocios =================== */}
        <Seccion>
          <div className="mx-auto max-w-2xl text-center">
            <Titulo>Para qué negocios funciona mejor</Titulo>
          </div>
          <ul className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {NEGOCIOS.map((negocio) => {
              const Icono = negocio.icon
              const ultimo = negocio.nombre.startsWith("Cualquier")
              return (
                <li
                  key={negocio.nombre}
                  className={`flex items-center gap-3 rounded-2xl bg-[#F3F8FC] px-4 py-3.5 ring-1 ring-[#E3EEF5] ${
                    ultimo ? "sm:col-span-2" : ""
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#14618F] ring-1 ring-[#E3EEF5]"
                  >
                    <Icono className="size-5" />
                  </span>
                  <span className="text-sm leading-snug font-semibold text-pretty text-[#16242E] sm:text-[15px]">
                    {negocio.nombre}
                  </span>
                </li>
              )
            })}
          </ul>
        </Seccion>

        {/* ======================= 9. Precio ======================= */}
        <Seccion tono="suave">
          <div className="relative isolate mx-auto max-w-2xl overflow-hidden rounded-[2rem] bg-[#0B2B3C] bg-[linear-gradient(165deg,#0B2B3C_0%,#0F3D57_100%)] px-5 py-8 text-white shadow-[0_30px_60px_-30px_rgba(8,34,47,0.6)] ring-1 ring-white/10 sm:px-10 sm:py-12">
            <div aria-hidden="true" className="absolute inset-0 -z-10">
              <div className="absolute -top-32 -right-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(76,184,230,0.28),transparent)]" />
            </div>

            <div className="text-center">
              <p className="inline-flex items-center rounded-full bg-[#4CB8E6]/15 px-3.5 py-1.5 text-xs font-bold tracking-[0.12em] text-[#9BDDF6] uppercase ring-1 ring-[#4CB8E6]/30 ring-inset">
                Todo incluido · Sin contratos forzosos
              </p>
              <p className="mt-7 flex flex-wrap items-end justify-center gap-x-2.5 gap-y-1">
                <span className="text-6xl leading-none font-extrabold tracking-[-0.04em] tabular-nums sm:text-7xl">
                  ${PRECIO_MXN}
                </span>
                <span className="pb-1.5 text-base font-semibold text-white/85">
                  MXN / mes
                </span>
              </p>
              <p className="mx-auto mt-6 max-w-md text-[15px] leading-relaxed text-pretty text-white/85">
                Con un solo pedido extra que no pierdas en hora pico, ya se
                pagó tu mensualidad.
              </p>
            </div>

            <div className="mt-8 flex flex-col items-center gap-3">
              {ventas ? (
                <a
                  href={ventas}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-full bg-[#4CB8E6] px-7 text-base font-bold text-[#08222F] shadow-[0_18px_40px_-14px_rgba(76,184,230,0.7)] transition-[background-color,scale] duration-150 hover:bg-[#6CC6EE] active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B2B3C] sm:w-auto sm:min-w-72"
                >
                  <MessageCircleIcon aria-hidden="true" className="size-5" />
                  Quiero activar mi negocio hoy
                </a>
              ) : null}
            </div>
          </div>
        </Seccion>

        {/* ======================== 10. FAQ ======================== */}
        <Seccion>
          <div className="mx-auto max-w-2xl text-center">
            <Titulo>Preguntas frecuentes</Titulo>
          </div>
          <div className="mx-auto mt-8 flex max-w-3xl flex-col gap-2.5">
            {FAQ.map((item) => (
              <details
                key={item.pregunta}
                name="people-express-faq"
                className="group rounded-2xl bg-white ring-1 ring-[#E3EEF5] transition-colors duration-150 hover:ring-[#BFE3F6] open:ring-[#BFE3F6] open:shadow-[0_14px_30px_-20px_rgba(8,34,47,0.4)]"
              >
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3.5 text-[15px] font-semibold text-[#16242E] [&::-webkit-details-marker]:hidden">
                  <span className="text-pretty">{item.pregunta}</span>
                  <span
                    aria-hidden="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#E9F5FC] text-[#14618F] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-45 motion-reduce:transition-none"
                  >
                    <CheckIcon className="size-4 rotate-90" strokeWidth={2.5} />
                  </span>
                </summary>
                <p className="px-5 pb-5 text-[15px] leading-relaxed text-pretty text-[#4B4B4B]">
                  {item.respuesta}
                </p>
              </details>
            ))}
          </div>
        </Seccion>

        {/* ================ 11. Cierre + pie (bloque oscuro) ================ */}
        <section
          id="people-express-footer"
          className="relative isolate overflow-hidden rounded-t-[2.5rem] bg-[#13222C] text-center text-white"
        >
          <div aria-hidden="true" className="absolute inset-0 -z-10">
            <div className="absolute -bottom-40 left-1/2 h-[420px] w-[680px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(76,184,230,0.25),transparent)]" />
          </div>
          <div className="mx-auto w-full max-w-5xl px-5 py-16 sm:px-8 sm:py-24">
            <span className="inline-flex items-center rounded-2xl bg-white px-4 py-2.5 shadow-[0_14px_30px_-14px_rgba(8,34,47,0.6)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/people-express-logo.svg" alt="People Express" className="h-8 w-auto" />
            </span>
            <Titulo tono="oscuro" className="mx-auto mt-7 max-w-2xl">
              Empieza hoy a recibir pedidos ordenados por WhatsApp
            </Titulo>
            <div className="mt-8 flex flex-col items-center">
              {ventas ? (
                <a
                  href={ventas}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-full bg-[#4CB8E6] px-7 text-base font-bold text-[#08222F] shadow-[0_18px_40px_-14px_rgba(76,184,230,0.7)] transition-[background-color,scale] duration-150 hover:bg-[#6CC6EE] active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#13222C] sm:w-auto sm:min-w-72"
                >
                  <MessageCircleIcon aria-hidden="true" className="size-5" />
                  Activar por ${PRECIO_MXN}/mes
                </a>
              ) : null}
            </div>
            <p className="mt-12 border-t border-white/10 pt-6 text-xs leading-relaxed text-pretty text-white/70">
              No estamos afiliados ni patrocinados por WhatsApp ni Meta.
            </p>
          </div>
        </section>
      </main>

      {/* Barra flotante móvil (demo): oculta cuando el video o el pie entran
          al viewport para no tapar los controles del reproductor. */}
      <FloatingCta
        waUrl={demo}
        label="Probar demo en WhatsApp →"
        hideWhenVisibleIds={BARRA_OCULTA_IDS}
      />
    </>
  )
}
