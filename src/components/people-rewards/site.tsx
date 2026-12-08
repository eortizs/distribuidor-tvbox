import Link from "next/link"
import type { ReactNode } from "react"
import {
  CheckIcon,
  CoinsIcon,
  CoffeeIcon,
  CreditCardIcon,
  InfoIcon,
  LandmarkIcon,
  LinkIcon,
  MessageCircleIcon,
  PillIcon,
  PlusIcon,
  QrCodeIcon,
  ReceiptTextIcon,
  ScissorsIcon,
  ShirtIcon,
  ShoppingBasketIcon,
  SmartphoneIcon,
  StarIcon,
  StoreIcon,
  UsersIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react"

import { FloatingCta } from "@/components/people-rewards/floating-cta"
import { VideoExplicativo } from "@/components/people-rewards/explainer-video"
import { Globo, PUNTOS_DEMO, TelefonoWhatsapp } from "@/components/people-rewards/phone"
import { WhatsappDemoRecompensas } from "@/components/people-rewards/whatsapp-demo"
import { MICROTEXTO_CIERRE, salesWaUrl } from "@/lib/people-rewards-site"

/**
 * Cuerpo del sitio de ventas de People Rewards (people-rewards.com): copy
 * VERBATIM del plan (§1.1–1.11), colores explícitos de marca (azul
 * `#4CB8E6` solo como acento/fondo — jamás texto sobre blanco; tinta
 * `#16242E`/`#4B4B4B`; enlaces `#14618F`, ≥4.5:1), mobile-first con UN solo
 * CTA: el chat de ventas por WhatsApp. Prerender estático: sin APIs de
 * request ni BD; el número de ventas viaja horneado desde el build.
 *
 * Registro visual (rediseño mobile): hero naval con el teléfono del
 * programa, paneles claros de esquinas redondeadas, tarjetas de paso con
 * numeración fantasma y tarjeta de precio oscura. El único movimiento son
 * dos animaciones CSS con vía sin movimiento para `prefers-reduced-motion`.
 */

const CTA_LABEL = "Escríbenos por WhatsApp"

/** Animaciones propias (CSS primero): respetan `prefers-reduced-motion`. */
const ESTILOS_MOVIMIENTO = `
@keyframes pr-flotar{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
.pr-flotar{animation:pr-flotar 6s cubic-bezier(.45,0,.55,1) infinite}
@keyframes pr-aparecer{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.pr-aparecer{animation:pr-aparecer .2s cubic-bezier(.22,1,.36,1) both}
@media (prefers-reduced-motion:reduce){.pr-flotar,.pr-aparecer{animation:none}}
`

const DOLORES = [
  "No sabes quién te compró.",
  "Para volver a venderle dependes de que pase otra vez por tu calle.",
  "Cada promoción la pagas en anuncios para desconocidos.",
]

const PASOS: ReadonlyArray<{ icon: typeof QrCodeIcon; titulo: string; cuerpo: string }> = [
  {
    icon: QrCodeIcon,
    titulo: "Tu cliente escanea tu QR",
    cuerpo:
      "El QR de tu link de pago cuando le cobras un pedido, o el QR de afiliación que pones en tu mostrador.",
  },
  {
    icon: MessageCircleIcon,
    titulo: "Nos escribe por WhatsApp y queda afiliado",
    cuerpo:
      "Su número de WhatsApp es su folio de afiliación. No llena formularios, no descarga nada, no crea contraseña.",
  },
  {
    icon: CoinsIcon,
    titulo: "Cada compra suma puntos",
    cuerpo:
      "Al pagar recibe su ticket de compra por WhatsApp con los puntos ganados. Consulta su saldo escribiendo PUNTOS y las recompensas con RECOMPENSAS; canjea en tu mostrador.",
  },
]

/**
 * Video explicativo (48 s, vertical 1080×1920, live-action de una tendurera
 * con subtítulos incrustados): va después de los tres pasos, donde el lector
 * ya entiende el mecanismo y quiere verlo funcionando. La sección es la ceja
 * «VIDEO» y el reproductor —sin título ni párrafo— en una tarjeta naval
 * compacta: el póster ya dice de qué trata y el único trabajo de la sección
 * es lograr el toque.
 */

const ASISTENTE_CUERPO =
  "People Rewards incluye un asistente al que le hablas con tus palabras, como le hablarías a una persona. Le pides lo que necesitas —«ponme un punto por cada $10 de compra», «pon el 2x1 en los refrescos», «¿cómo va mi programa esta semana?»— y él lo deja listo en tu panel. Sin manuales, sin menús y sin aprender a usar nada: el asistente se encarga."

const ASISTENTE_PUNTOS = [
  "Le hablas en lenguaje natural: escribes lo que quieres y él lo hace.",
  "Te ayuda a configurar tu programa: regla de puntos, catálogo de recompensas, promociones y combos.",
  "Y a darle seguimiento: te dice cómo va tu programa y quién está acumulando puntos.",
]

const ASISTENTE_NOTA =
  "No tienes que aprender a usar nada: el asistente se encarga de todo y te confirma cada cambio."

const CAPACIDADES: ReadonlyArray<{
  icon: typeof StarIcon
  titulo: string
  cuerpo: string
}> = [
  {
    icon: StarIcon,
    titulo: "Programa de puntos",
    cuerpo:
      "Regla de acumulación, catálogo de recompensas y excepciones. Tú decides qué artículos suman.",
  },
  {
    icon: QrCodeIcon,
    titulo: "QR de afiliación",
    cuerpo:
      "Un QR propio de tu negocio (negocio.recompensas.club) para el mostrador, el empaque o la mesa.",
  },
  {
    icon: SmartphoneIcon,
    titulo: "Punto de venta digital",
    cuerpo:
      "Arma la comanda desde tu celular y genera la nota digital de tu cliente.",
  },
  {
    icon: LinkIcon,
    titulo: "Links de pago",
    cuerpo:
      "Cada pedido tiene su link con QR: tu cliente lo abre y paga desde su celular.",
  },
  {
    icon: ReceiptTextIcon,
    titulo: "Ticket de compra por WhatsApp",
    cuerpo:
      "Al confirmarse el pago, tu cliente recibe su ticket con el desglose y los puntos ganados.",
  },
  {
    icon: LandmarkIcon,
    titulo: "Transferencias sin comisión",
    cuerpo:
      "Cobra por transferencia bancaria directo a tu cuenta, sin porcentaje ni cargo por cobro.",
  },
  {
    icon: CreditCardIcon,
    titulo: "Pago con tarjeta",
    cuerpo: "También aceptas tarjeta bancaria desde el mismo link.",
  },
]

const CLIENTE_CUERPO =
  "Así se ve el programa desde el lado de tu cliente: la invitación después de su compra, su ticket con los puntos ganados y sus consultas de saldo y recompensas."

const CLIENTE_PIE =
  "Y si cambia de idea, escribe BAJA y lo damos de baja al instante."

const GIROS: ReadonlyArray<{ icon: typeof StoreIcon; nombre: string }> = [
  { icon: ShoppingBasketIcon, nombre: "Misceláneas y abarrotes" },
  { icon: CoffeeIcon, nombre: "Cafés y fondas" },
  { icon: ScissorsIcon, nombre: "Barberías y estética" },
  { icon: WrenchIcon, nombre: "Talleres y refaccionarias" },
  { icon: StoreIcon, nombre: "Puestos y tianguis" },
  { icon: ShirtIcon, nombre: "Tiendas de ropa" },
  { icon: PillIcon, nombre: "Farmacias" },
  { icon: UsersIcon, nombre: "Cualquier negocio con clientes de a pie" },
]

/** Lo que cubre la renta: la lista de «Todo incluido», renglón por renglón. */
const INCLUIDOS = [
  "Programa de recompensas",
  "QR de afiliación",
  "Punto de venta digital",
  "Links de pago",
  "Tickets por WhatsApp",
  "Transferencias",
  "Asistente",
]

const PRECIO_CUERPO =
  "Tu mensualidad lo cubre todo: no sumamos porcentaje por venta ni cargo por cobro."

const PRECIO_NOTA =
  "Los pagos con tarjeta están sujetos a las tarifas de Mercado Pago, el procesador de pagos. Las transferencias bancarias no tienen costo."

const FAQ: ReadonlyArray<{ pregunta: string; respuesta: string }> = [
  {
    pregunta:
      "¿Ya tengo un programa de recompensas con otro proveedor. Tengo que cancelarlo?",
    respuesta:
      "No. People Rewards convive con él. Cada programa lleva su propio registro de puntos; lo que aportamos es el canal de WhatsApp y el contacto de tus clientes.",
  },
  {
    pregunta: "¿Mis clientes necesitan descargar una app o crear una cuenta?",
    respuesta:
      "No. Todo ocurre en el WhatsApp que ya tienen. Su número es su folio de afiliación.",
  },
  {
    pregunta: "¿Cómo se afilia un cliente?",
    respuesta:
      "Escanea el QR de tu link de pago al pagar su pedido, o el QR de afiliación de tu mostrador. Nos escribe por WhatsApp y queda dentro.",
  },
  {
    pregunta: "¿Qué pasa si un cliente no quiere recibir mensajes?",
    respuesta:
      "No se afilia y su compra queda igual. Si ya se afilió y cambia de idea, escribe BAJA y lo damos de baja al instante; no le volvemos a escribir.",
  },
  {
    pregunta: "¿Cómo se canjean las recompensas?",
    respuesta:
      "Tu cliente consulta su saldo y el catálogo por WhatsApp, y canjea en tu mostrador. Tú registras el canje desde tu panel.",
  },
  {
    pregunta: "¿Cuánto cuesta y qué incluye?",
    respuesta:
      "$249 MXN al mes. Todo incluido: programa de recompensas, QR de afiliación, punto de venta digital, links de pago, tickets por WhatsApp, transferencias y tarjeta.",
  },
  {
    pregunta: "¿Necesito comprar una terminal o algún equipo?",
    respuesta: "No. Necesitas un celular y el WhatsApp de tu negocio.",
  },
  {
    pregunta: "¿Cómo recibo el dinero de mis ventas?",
    respuesta:
      "Directo a tu cuenta: por transferencia bancaria a tu CLABE o a tu cuenta de Mercado Pago cuando te pagan con tarjeta. El dinero nunca pasa por nosotros.",
  },
]

const PIE_ENLACES: ReadonlyArray<{ etiqueta: string; href: string }> = [
  { etiqueta: "Aviso de privacidad", href: "/privacidad" },
  { etiqueta: "Términos de uso", href: "/terminos" },
  { etiqueta: "Ya tengo cuenta", href: "https://spei.link/acceder" },
]

const CLASE_ENLACE_PIE =
  "inline-flex min-h-11 items-center rounded-full bg-[#F3F8FC] px-4 text-sm font-semibold text-[#14618F] ring-1 ring-[#E3EEF5] transition-colors duration-150 hover:bg-[#E9F5FC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14618F]"

/** CTA único del sitio. `marca` para fondos oscuros, `tinta` para claros. */
function CtaPrincipal({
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
  // La variante compacta (cabecera) va sin sombra: dentro de la píldora del
  // encabezado, una sombra propia la lee como botón dentro de otro botón.
  const sombra = compacto
    ? ""
    : marca
      ? "shadow-[0_18px_40px_-14px_rgba(76,184,230,0.7)]"
      : "shadow-[0_14px_30px_-12px_rgba(8,34,47,0.5)]"
  return (
    <a
      href={waUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center justify-center gap-2.5 rounded-full font-bold transition-[background-color,scale] duration-150 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
        marca
          ? "bg-[#4CB8E6] text-[#08222F] hover:bg-[#6CC6EE] focus-visible:ring-white focus-visible:ring-offset-[#08222F]"
          : "bg-[#14232C] text-white hover:bg-[#22343E] focus-visible:ring-[#14618F] focus-visible:ring-offset-white"
      } ${sombra} ${compacto ? "min-h-11 px-5 text-sm" : "min-h-14 px-7 text-base"} ${
        bloque ? "w-full sm:w-auto" : ""
      } ${className}`}
    >
      <MessageCircleIcon
        aria-hidden="true"
        className={marca ? "size-5" : "size-5 text-[#4CB8E6]"}
      />
      {CTA_LABEL}
    </a>
  )
}

/** Antetítulo de sección con el isotipo. `oscuro` para fondos navales. */
function Ceja({
  children,
  tono = "claro",
  className = "",
}: {
  children: ReactNode
  tono?: "claro" | "oscuro"
  className?: string
}) {
  return (
    <p
      className={`inline-flex items-center gap-2 text-xs font-bold tracking-[0.14em] uppercase ${
        tono === "oscuro" ? "text-[#9BDDF6]" : "text-[#14618F]"
      } ${className}`}
    >
      <Globo className="size-3.5 text-[#4CB8E6]" />
      {children}
    </p>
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
      className={`text-[1.75rem] leading-[1.15] font-extrabold tracking-[-0.025em] text-pretty sm:text-4xl sm:leading-[1.1] lg:text-[2.75rem] ${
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
}: {
  children: ReactNode
  tono?: "blanco" | "suave"
}) {
  return (
    <section className={tono === "suave" ? "rounded-[2.5rem] bg-[#F3F8FC]" : undefined}>
      <div className="mx-auto w-full max-w-5xl px-5 py-14 sm:px-8 sm:py-20">{children}</div>
    </section>
  )
}

export function PeopleRewardsSite() {
  const waUrl = salesWaUrl()

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: ESTILOS_MOVIMIENTO }} />

      {/* ============================ Cabecera ============================ */}
      <header className="px-3 pt-3 pb-3">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-2 rounded-full bg-white/95 py-2 pr-1.5 pl-5 shadow-[0_10px_30px_-14px_rgba(8,34,47,0.45)] ring-1 ring-[#08222F]/5 backdrop-blur-md">
          <Link
            href="/"
            aria-label="People Rewards, inicio"
            className="flex min-h-11 shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14618F]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/people-rewards-logo.svg"
              alt="People Rewards"
              className="h-9 w-auto sm:h-10"
            />
          </Link>
          <div className="hidden sm:block">
            <CtaPrincipal waUrl={waUrl} compacto />
          </div>
        </div>
      </header>

      <main>
        {/* ============ Píldora pegajosa: único elemento fijo ============ */}
        <div className="pointer-events-none sticky top-3 z-40 flex justify-center px-3 pt-3">
          <span className="pointer-events-auto inline-flex min-h-8 items-center gap-2 rounded-full bg-[#08222F]/95 pr-3.5 pl-2.5 text-xs font-semibold text-[#C9ECFB] shadow-[0_10px_24px_-14px_rgba(8,34,47,0.65)] ring-1 ring-[#4CB8E6]/25 ring-inset backdrop-blur-md">
            <Globo className="size-3.5 text-[#4CB8E6]" />
            Programa de recompensas por WhatsApp
          </span>
        </div>

        {/* ============================== Hero ============================= */}
        <section className="relative isolate -mt-11 overflow-hidden rounded-b-[2.5rem] bg-[#08222F] text-white">
          <div aria-hidden="true" className="absolute inset-0 -z-10">
            <div className="absolute inset-0 bg-[linear-gradient(180deg,#08222F_0%,#0B2E42_58%,#0F3D57_100%)]" />
            <div className="absolute -top-[300px] left-1/2 h-[620px] w-[860px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(76,184,230,0.32),transparent)]" />
            <Globo className="absolute -top-14 -right-20 h-[300px] w-[321px] text-[#4CB8E6]/[0.07]" />
            <Globo className="absolute -bottom-10 -left-16 h-[260px] w-[278px] text-[#4CB8E6]/[0.05]" />
          </div>

          <div className="mx-auto w-full max-w-5xl px-5 pt-24 text-center sm:px-8 lg:grid lg:grid-cols-[1.05fr_0.95fr] lg:items-end lg:gap-10 lg:pt-32 lg:text-left">
            <div className="lg:pb-16">
              <h1 className="text-[2.25rem] leading-[1.1] font-extrabold tracking-[-0.03em] text-balance sm:text-5xl sm:leading-[1.06]">
                Que tu próximo cliente{" "}
                <span className="bg-[linear-gradient(100deg,#8FD9F7_0%,#4CB8E6_100%)] bg-clip-text text-transparent">
                  no se vaya
                </span>{" "}
                sin dejarte su WhatsApp.
              </h1>
              <p className="mt-5 text-base leading-relaxed text-pretty text-white/85 sm:text-lg">
                People Rewards es el programa de recompensas que vive en el
                WhatsApp de tu cliente, porque al escanear tu QR se afilia en
                automático y gana puntos con cada compra. Sin app, sin
                tarjetas, sin plástico.
              </p>
              <div className="mt-7 flex flex-col items-center lg:items-start">
                <CtaPrincipal waUrl={waUrl} variante="marca" bloque />
              </div>
            </div>

            <div className="relative mt-10 lg:mt-0">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-1/2 h-[120%] w-[200%] -translate-x-1/2 -translate-y-1/2 bg-[radial-gradient(closest-side,rgba(76,184,230,0.26),transparent)]"
              />
              <div className="relative mx-auto h-[440px] w-full max-w-[338px] overflow-hidden px-1">
                <TelefonoWhatsapp
                  pantalla="portada"
                  className="max-w-[330px] shadow-[0_0_0_1.5px_rgba(255,255,255,0.14)]"
                />
                <div
                  aria-hidden="true"
                  className="absolute top-[14px] right-[5px]"
                >
                  <div className="pr-flotar flex items-center gap-1.5 rounded-full bg-white px-3 py-2 shadow-[0_16px_30px_-10px_rgba(4,24,36,0.55)] ring-1 ring-[#08222F]/5">
                    <CoinsIcon className="size-4 text-[#14618F]" />
                    <span className="text-xs font-bold whitespace-nowrap text-[#16242E]">
                      +{PUNTOS_DEMO} puntos
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* =========================== El problema ========================= */}
        <Seccion>
          <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-center lg:gap-14">
            <div>
              <Ceja>El problema</Ceja>
              <Titulo className="mt-3">Hoy cobras, y no sabes quiénes son tus clientes.</Titulo>
              <p className={`mt-4 ${CLASE_CUERPO}`}>
                Con efectivo o con punto de venta digital tu cliente paga y
                desaparece: no te deja su nombre, no te deja su teléfono y no
                hay forma de volver a contactarle.
              </p>
            </div>
            <ul className="flex flex-col gap-3">
              {DOLORES.map((dolor) => (
                <li
                  key={dolor}
                  className="flex items-start gap-3.5 rounded-2xl bg-white p-4 ring-1 ring-[#E3EEF5] shadow-[0_10px_24px_-16px_rgba(8,34,47,0.28)]"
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
        </Seccion>

        {/* ======================== Cómo funciona ========================= */}
        <Seccion tono="suave">
          <div className="mx-auto max-w-2xl text-center">
            <Ceja>Cómo funciona</Ceja>
            <Titulo className="mt-3">Así funciona, en tres pasos</Titulo>
          </div>
          <ol className="mt-10 grid gap-4 sm:gap-6 lg:grid-cols-3">
            {PASOS.map((paso, index) => {
              const Icono = paso.icon
              return (
                <li
                  key={paso.titulo}
                  className="rounded-3xl bg-white p-5 ring-1 ring-[#E3EEF5] shadow-[0_14px_30px_-18px_rgba(8,34,47,0.35)] sm:p-6"
                >
                  <div className="flex items-start gap-4">
                    <div className="relative shrink-0">
                      <span
                        aria-hidden="true"
                        className="flex size-12 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#8FD9F7,#4CB8E6)] text-[#08222F] shadow-[0_10px_20px_-8px_rgba(76,184,230,0.7)] ring-1 ring-white/40 ring-inset"
                      >
                        <Icono className="size-6" />
                      </span>
                      <span
                        aria-hidden="true"
                        className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-[#16242E] text-xs leading-none font-bold text-white ring-2 ring-white tabular-nums"
                      >
                        {index + 1}
                      </span>
                    </div>
                    <h3 className="pt-1.5 text-lg leading-snug font-bold text-pretty text-[#16242E]">
                      {paso.titulo}
                    </h3>
                  </div>
                  <p className="mt-3 text-[15px] leading-relaxed text-pretty text-[#4B4B4B]">
                    {paso.cuerpo}
                  </p>
                </li>
              )
            })}
          </ol>
          <p className="mx-auto mt-8 max-w-2xl text-center text-sm leading-relaxed text-pretty text-[#5A6B75]">
            El cliente decide: si no quiere unirse, su compra queda igual y
            nunca le escribimos.
          </p>
        </Seccion>

        {/* ====================== Video explicativo ====================== */}
        <Seccion>
          <div className="relative isolate mx-auto w-full max-w-[380px] overflow-hidden rounded-[2.5rem] bg-[#08222F] p-4 text-white shadow-[0_30px_60px_-30px_rgba(8,34,47,0.6)] ring-1 ring-white/10 sm:p-5">
            <div aria-hidden="true" className="absolute inset-0 -z-10">
              <div className="absolute -top-32 -left-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(76,184,230,0.28),transparent)]" />
              <Globo className="absolute -right-10 -bottom-8 h-56 w-60 text-white/[0.04]" />
            </div>

            <h2 className="sr-only">Video explicativo de People Rewards</h2>

            <div className="mb-3 flex justify-center">
              <Ceja tono="oscuro">Video</Ceja>
            </div>

            <div className="mx-auto w-full max-w-[320px] overflow-hidden rounded-[2rem] bg-[#0B141A] p-2 shadow-[0_40px_70px_-28px_rgba(8,34,47,0.6)] ring-1 ring-white/10">
              <VideoExplicativo />
            </div>
          </div>
        </Seccion>

        {/* =========================== Asistente ========================== */}
        <Seccion>
          <div className="grid gap-8 lg:grid-cols-2 lg:items-start lg:gap-14">
            <div>
              <Ceja>Tu asistente</Ceja>
              <Titulo className="mt-3">
                No aprendes a usar nada: habla con tu asistente y él se encarga.
              </Titulo>
              <p className={`mt-4 ${CLASE_CUERPO}`}>{ASISTENTE_CUERPO}</p>
            </div>
            <div className="rounded-3xl bg-[#F3F8FC] p-5 ring-1 ring-[#E3EEF5] sm:p-6">
              <ul className="flex flex-col gap-4">
                {ASISTENTE_PUNTOS.map((punto) => (
                  <li key={punto} className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-[#4CB8E6] text-[#08222F]"
                    >
                      <CheckIcon className="size-3.5" strokeWidth={3} />
                    </span>
                    <span className="text-base leading-relaxed text-pretty text-[#16242E]">
                      {punto}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-5 flex gap-2.5 rounded-2xl bg-white p-4 text-sm leading-relaxed text-pretty text-[#4B4B4B] ring-1 ring-[#E3EEF5]">
                <InfoIcon
                  className="mt-0.5 size-4 shrink-0 text-[#14618F]"
                  aria-hidden="true"
                />
                <span>{ASISTENTE_NOTA}</span>
              </p>
            </div>
          </div>
        </Seccion>

        {/* ======================= Lo que incluye ========================= */}
        <Seccion tono="suave">
          <div className="mx-auto max-w-2xl text-center">
            <Ceja>Lo que incluye</Ceja>
            <Titulo className="mt-3">
              Todo lo que necesitas para cobrar y fidelizar
            </Titulo>
          </div>
          <ul className="mt-10 overflow-hidden rounded-3xl bg-white ring-1 ring-[#E3EEF5] sm:grid sm:grid-cols-2 sm:gap-3 sm:overflow-visible sm:rounded-none sm:bg-transparent sm:ring-0 lg:grid-cols-3">
            {CAPACIDADES.map((capacidad) => {
              const Icono = capacidad.icon
              return (
                <li
                  key={capacidad.titulo}
                  className="flex items-start gap-4 border-b border-[#EEF4F8] p-4 last:border-b-0 sm:rounded-2xl sm:border-b-0 sm:bg-white sm:p-5 sm:ring-1 sm:ring-[#E3EEF5] sm:last:col-span-2 lg:last:col-span-3"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#E9F5FC] text-[#14618F]"
                  >
                    <Icono className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-base leading-snug font-bold text-[#16242E]">
                      {capacidad.titulo}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-pretty text-[#4B4B4B]">
                      {capacidad.cuerpo}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        </Seccion>

        {/* ==================== Lo que ve tu cliente ====================== */}
        <Seccion>
          <WhatsappDemoRecompensas>
            <div>
              <Ceja>Lo que ve tu cliente</Ceja>
              <Titulo className="mt-3">Lo que tu cliente ve en su WhatsApp</Titulo>
              <p className={`mt-4 ${CLASE_CUERPO}`}>{CLIENTE_CUERPO}</p>
              <p className="mt-4 text-sm leading-relaxed text-pretty text-[#5A6B75]">
                {CLIENTE_PIE}
              </p>
            </div>
          </WhatsappDemoRecompensas>
        </Seccion>

        {/* ======================= Para quién es ========================== */}
        <Seccion tono="suave">
          <div className="mx-auto max-w-2xl text-center">
            <Ceja>Para quién es</Ceja>
            <Titulo className="mt-3">
              Hecho para negocios que adoran las ventas recurrentes
            </Titulo>
          </div>
          <ul className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {GIROS.map((giro, indice) => {
              const Icono = giro.icon
              const ultimo = indice === GIROS.length - 1
              return (
                <li
                  key={giro.nombre}
                  className={`flex items-center gap-3 rounded-2xl bg-white px-3.5 py-3.5 ring-1 ring-[#E3EEF5] ${
                    ultimo ? "col-span-2 lg:col-span-1" : ""
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#E9F5FC] text-[#14618F]"
                  >
                    <Icono className="size-5" />
                  </span>
                  <span className="text-sm leading-snug font-semibold text-pretty text-[#16242E]">
                    {giro.nombre}
                  </span>
                </li>
              )
            })}
          </ul>
        </Seccion>

        {/* ============================= Precio =========================== */}
        <Seccion>
          <div className="relative isolate mx-auto max-w-2xl overflow-hidden rounded-[2rem] bg-[#0B2B3C] bg-[linear-gradient(165deg,#0B2B3C_0%,#0F3D57_100%)] px-5 py-8 text-white shadow-[0_30px_60px_-30px_rgba(8,34,47,0.6)] ring-1 ring-white/10 sm:px-10 sm:py-12">
            <div aria-hidden="true" className="absolute inset-0 -z-10">
              <div className="absolute -top-32 -right-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(76,184,230,0.28),transparent)]" />
              <Globo className="absolute -bottom-8 -left-10 h-56 w-60 text-white/[0.04]" />
            </div>

            <div className="text-center">
              <Ceja tono="oscuro">Precio</Ceja>
              <Titulo tono="oscuro" className="mt-3">
                Mensualidad
              </Titulo>
              <p className="mt-7 flex flex-wrap items-end justify-center gap-x-2.5 gap-y-1">
                <span className="text-6xl leading-none font-extrabold tracking-[-0.04em] tabular-nums sm:text-7xl">
                  $249
                </span>
                <span className="pb-1.5 text-base font-semibold text-white/85">
                  MXN
                </span>
              </p>
            </div>

            <div className="mt-8 border-t border-white/10 pt-7">
              <p className="text-xs font-bold tracking-[0.14em] text-[#9BDDF6] uppercase">
                Todo incluido
              </p>
              <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
                {INCLUIDOS.map((incluido) => (
                  <li
                    key={incluido}
                    className="flex items-center gap-2.5 text-[15px] font-medium text-white"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#4CB8E6] text-[#08222F]"
                    >
                      <CheckIcon className="size-3.5" strokeWidth={3} />
                    </span>
                    {incluido}
                  </li>
                ))}
              </ul>
              <p className="mt-6 text-[15px] leading-relaxed text-pretty text-white/85">
                {PRECIO_CUERPO}
              </p>
            </div>

            <div className="mt-7 flex flex-col items-center gap-3">
              <CtaPrincipal
                waUrl={waUrl}
                variante="marca"
                bloque
                className="sm:min-w-72"
              />
              <p className="text-center text-xs leading-relaxed text-white/80">
                {MICROTEXTO_CIERRE}
              </p>
            </div>

            <p className="mt-7 border-t border-white/10 pt-5 text-center text-xs leading-relaxed text-pretty text-white/75">
              {PRECIO_NOTA}
            </p>
          </div>
        </Seccion>

        {/* =============================== FAQ ============================ */}
        <Seccion tono="suave">
          <div className="mx-auto max-w-2xl text-center">
            <Titulo>Preguntas frecuentes</Titulo>
          </div>
          <div className="mx-auto mt-8 flex max-w-3xl flex-col gap-2.5">
            {FAQ.map((item) => (
              <details
                key={item.pregunta}
                name="people-rewards-faq"
                className="group rounded-2xl bg-white ring-1 ring-[#E3EEF5] transition-colors duration-150 hover:ring-[#BFE3F6] open:ring-[#BFE3F6] open:shadow-[0_14px_30px_-20px_rgba(8,34,47,0.4)]"
              >
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3.5 text-[15px] font-semibold text-[#16242E] [&::-webkit-details-marker]:hidden">
                  <span className="text-pretty">{item.pregunta}</span>
                  <span
                    aria-hidden="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#E9F5FC] text-[#14618F] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-45 motion-reduce:transition-none"
                  >
                    <PlusIcon className="size-4" />
                  </span>
                </summary>
                <p className="px-5 pb-5 text-[15px] leading-relaxed text-pretty text-[#4B4B4B]">
                  {item.respuesta}
                </p>
              </details>
            ))}
          </div>
        </Seccion>

        {/* ============================= Cierre =========================== */}
        <section className="relative isolate overflow-hidden rounded-t-[2.5rem] bg-[#0B2E42] bg-[linear-gradient(180deg,#0F3D57_0%,#0B2E42_45%,#08222F_100%)] text-center text-white">
          <div aria-hidden="true" className="absolute inset-0 -z-10">
            <Globo className="absolute -top-10 left-1/2 h-[240px] w-[257px] -translate-x-1/2 text-[#4CB8E6]/[0.07]" />
            <div className="absolute -bottom-40 left-1/2 h-[420px] w-[680px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(76,184,230,0.3),transparent)]" />
          </div>
          <div className="mx-auto w-full max-w-5xl px-5 py-16 sm:px-8 sm:py-24">
            <Titulo tono="oscuro" className="mx-auto max-w-2xl">
              Dale a tu negocio un programa de recompensas en WhatsApp.
            </Titulo>
            <div className="mt-7 flex flex-col items-center gap-3">
              <CtaPrincipal waUrl={waUrl} variante="marca" bloque />
              <p className="text-xs leading-relaxed text-white/80">{MICROTEXTO_CIERRE}</p>
            </div>
          </div>
        </section>
      </main>

      {/* =============================== Pie ============================== */}
      <footer id="people-rewards-footer" className="bg-white">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-5 py-12 sm:px-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-col gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/people-rewards-logo.svg"
                alt="People Rewards"
                className="h-10 w-auto self-start sm:self-auto"
              />
              <p className="text-sm font-medium text-[#4B4B4B]">
                People Rewards · con tecnología de{" "}
                <a
                  href="https://spei.link"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative font-semibold text-[#14618F] underline underline-offset-2 after:absolute after:-inset-x-1 after:-inset-y-3.5 focus-visible:outline-none"
                >
                  SPEILink
                </a>
              </p>
            </div>
            <nav aria-label="Legal" className="flex flex-wrap gap-2">
              {PIE_ENLACES.map((enlace) =>
                enlace.href.startsWith("http") ? (
                  <a
                    key={enlace.etiqueta}
                    href={enlace.href}
                    className={CLASE_ENLACE_PIE}
                  >
                    {enlace.etiqueta}
                  </a>
                ) : (
                  <Link
                    key={enlace.etiqueta}
                    href={enlace.href}
                    className={CLASE_ENLACE_PIE}
                  >
                    {enlace.etiqueta}
                  </Link>
                )
              )}
            </nav>
          </div>
          <p className="border-t border-[#E9F1F6] pt-5 text-xs leading-relaxed text-[#5A6B75]">
            No estamos afiliados ni patrocinados por WhatsApp, Meta ni Mercado
            Pago.
          </p>
        </div>
      </footer>

      <FloatingCta waUrl={waUrl} label={CTA_LABEL} />
    </>
  )
}
