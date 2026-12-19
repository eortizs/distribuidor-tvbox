import { PantallaChat, PantallaComanda, PantallaPedido, TelefonoMockup } from "@/components/people-express/phone"

/**
 * "Cómo funciona en 3 pasos" del sitio de People Express (copy verbatim de
 * `assets/website.md`). En móvil la fila es deslizable con scroll-snap
 * (tarjeta al 82 %, sangrada al borde, contenedor focusable, cero JS); en
 * `lg` se despliega como tres columnas. Cada paso lleva su mockup ligero de
 * celular (estático e ilustrativo: el producto no vive en este repo).
 */

const PASOS: ReadonlyArray<{
  titulo: string
  cuerpo: string
  pantalla: () => React.ReactNode
}> = [
  {
    titulo: "Tu cliente te escribe por WhatsApp:",
    cuerpo:
      "Manda un \"Hola\" o escanea el QR de tu negocio y recibe tu menú interactivo al instante.",
    pantalla: PantallaChat,
  },
  {
    titulo: "Arma su pedido para recoger:",
    cuerpo:
      "Elige lo que quiere, agrega notas (\"sin cebolla\", \"para llevar\") y confirma su orden sin hacer fila.",
    pantalla: PantallaPedido,
  },
  {
    titulo: "Llega a tu celular y a tu cocina:",
    cuerpo:
      "Tú recibes la notificación en tu teléfono y, si tienes impresora térmica, la comanda sale lista para preparar.",
    pantalla: PantallaComanda,
  },
]

export function PasosExpress() {
  return (
    <div
      /* Contenedor focusable: la fila se desliza con teclado (←/→) sin JS. */
      tabIndex={0}
      aria-label="Cómo funciona, en 3 pasos. Desliza para ver todos los pasos."
      className="-mx-5 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:-mx-8 sm:px-8 lg:mx-0 lg:grid lg:grid-cols-3 lg:overflow-visible lg:px-0 lg:pb-0 [&:focus-visible]:outline-none [&:focus-visible]:ring-2 [&:focus-visible]:ring-[#14618F] [&:focus-visible]:ring-offset-4 [&:focus-visible]:ring-offset-[#F3F8FC] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {PASOS.map((paso, indice) => {
        const Pantalla = paso.pantalla
        return (
          <article
            key={paso.titulo}
            className="w-[82%] shrink-0 snap-center rounded-3xl bg-white p-5 ring-1 ring-[#E3EEF5] shadow-[0_14px_30px_-18px_rgba(8,34,47,0.35)] sm:p-6 lg:w-auto lg:shrink"
          >
            <div className="flex items-start gap-3.5">
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,#8FD9F7,#4CB8E6)] text-base font-extrabold text-[#08222F] shadow-[0_10px_20px_-8px_rgba(76,184,230,0.7)] ring-1 ring-white/40 ring-inset tabular-nums"
              >
                {indice + 1}
              </span>
              <div className="min-w-0 pt-1">
                <h3 className="text-lg leading-snug font-bold text-pretty text-[#16242E]">
                  {paso.titulo}
                </h3>
                <p className="mt-2 text-[15px] leading-relaxed text-pretty text-[#4B4B4B]">
                  {paso.cuerpo}
                </p>
              </div>
            </div>
            <div className="mt-5">
              <TelefonoMockup>
                <Pantalla />
              </TelefonoMockup>
            </div>
          </article>
        )
      })}
    </div>
  )
}
