import { CameraIcon, MessageCircleIcon } from "lucide-react"

/**
 * Chat ilustrativo del Asistente de People Express (people-express.com) con
 * los 3 intercambios VERBATIM de `assets/website.md`: el dueño a la derecha,
 * el asistente a la izquierda. El producto no vive en este repo — los
 * mensajes son el ejemplo del doc del dueño, no textos del sistema.
 */

const INTERCAMBIOS: ReadonlyArray<
  ReadonlyArray<{ lado: "dueno" | "asistente"; texto: string; foto?: boolean }>
> = [
  [
    { lado: "dueno", texto: "Sube este menú", foto: true },
    { lado: "asistente", texto: "¡Listo! Ya subí tus 24 productos y precios." },
  ],
  [
    { lado: "dueno", texto: "Ya se acabó el pastor por hoy" },
    { lado: "asistente", texto: "Listo, lo oculté de tu menú." },
  ],
  [
    { lado: "dueno", texto: "¿Cuántos pedidos llevamos hoy?" },
    { lado: "asistente", texto: "Llevas 28 pedidos por WhatsApp." },
  ],
]

export function ChatAsistente() {
  return (
    <div
      role="img"
      aria-label="Ejemplo de conversación con el Asistente de People Express"
      className="mx-auto flex w-full max-w-md flex-col gap-2 rounded-3xl bg-white p-4 ring-1 ring-[#E3EEF5] shadow-[0_14px_30px_-18px_rgba(8,34,47,0.35)] sm:p-5"
    >
      {INTERCAMBIOS.map((intercambio, indice) => (
        <div key={indice} className="flex flex-col gap-2">
          {intercambio.map((mensaje) => {
            const dueno = mensaje.lado === "dueno"
            return (
              <div
                key={mensaje.texto}
                className={`flex w-full ${dueno ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`flex max-w-[88%] items-start gap-2 rounded-2xl px-3.5 py-2.5 text-[15px] leading-snug text-pretty ${
                    dueno
                      ? "rounded-tr-md bg-[#0B2B3C] text-white"
                      : "rounded-tl-md bg-[#F3F8FC] text-[#16242E] ring-1 ring-[#E3EEF5]"
                  }`}
                >
                  {dueno ? (
                    <MessageCircleIcon
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-[#9BDDF6]"
                    />
                  ) : null}
                  <span>
                    {mensaje.texto}
                    {mensaje.foto ? (
                      <span className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#9BDDF6]">
                        <CameraIcon aria-hidden="true" className="size-3.5" />
                        Foto del pizarrón
                      </span>
                    ) : null}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
