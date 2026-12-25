import Link from "next/link"

/** CTA de conversión intermedia dentro del artículo (borde izquierdo de marca). */
export function CtaLite() {
  return (
    <aside className="rounded-2xl border border-slate-200 border-l-4 border-l-[#4DB8E6] bg-[#F8FAFC] p-5">
      <h3 className="text-lg font-extrabold tracking-tight text-[#13222C]">
        ¿Tu negocio aún depende de libretas o mensajes sueltos?
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-slate-600 sm:text-base">
        Evita multas y reclamos injustificados. Con PeopleCheck Lite, tu equipo
        registra su entrada y salida con ubicación en tiempo real desde WhatsApp.
      </p>
      <Link
        href="/lite"
        className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[#4DB8E6] px-5 text-sm font-bold text-[#13222C] transition-colors hover:bg-[#4DB8E6]/90 sm:w-auto"
      >
        Activa tu reloj checador por $249/mes →
      </Link>
    </aside>
  )
}
