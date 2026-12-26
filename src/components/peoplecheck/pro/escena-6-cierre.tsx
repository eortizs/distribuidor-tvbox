import Link from "next/link"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import {
  CIERRE_PT,
  CONTENEDOR,
  H2,
  LEAD,
  SCROLL_MT_CHROME,
} from "@/components/peoplecheck/theme"

export function ProEscena6Cierre({ waUrl }: { waUrl: string | null }) {
  return (
    <section
      data-escena-6
      className={`relative flex min-h-[100svh] w-full items-center bg-[#13222C] pb-[max(4rem,env(safe-area-inset-bottom))] ${SCROLL_MT_CHROME} ${CIERRE_PT}`}
    >
      <div
        data-copy
        className={`${CONTENEDOR} flex flex-col items-center gap-6 text-center`}
      >
        <PeopleCheckLogo variante="pro" tono="claro" tamano="grande" />
        <span className="rounded-full border border-[#4DB8E6]/40 bg-[#4DB8E6]/10 px-3 py-1 text-xs font-bold uppercase tracking-widest text-[#4DB8E6]">
          Acceso anticipado en Android
        </span>
        <h2 className={`${H2} text-white`}>Blinda tu checador con</h2>
        <span data-precio-wrap className="relative isolate inline-flex">
          {/* Brillo decorativo tras la píldora: GSAP pulsa su escala/opacidad. */}
          <span
            data-glow
            aria-hidden="true"
            className="absolute -inset-3 -z-10 rounded-[2.5rem] bg-[#4DB8E6]/40 blur-2xl"
          />
          <p
            data-precio
            className="inline-flex items-center rounded-2xl bg-[#4DB8E6] px-6 py-2 font-black text-2xl text-[#13222C] sm:text-4xl"
          >
            PeopleCheck Pro
          </p>
        </span>
        <p className={`${LEAD} max-w-xl text-white/85`}>
          App Android, beacon físico y candados anti-fraude. Escríbenos para una
          demo y una propuesta para tu equipo.
        </p>
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-14 w-full max-w-sm items-center justify-center rounded-full bg-[#25D366] px-6 text-base font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90 md:h-12 md:w-auto"
          >
            Quiero información de PeopleCheck Pro
          </a>
        ) : null}
        <Link
          href="/lite"
          className="text-sm font-semibold text-white/80 underline underline-offset-4 transition-colors hover:text-white"
        >
          ¿Equipo de hasta 10? Conoce PeopleCheck Lite →
        </Link>
      </div>
    </section>
  )
}
