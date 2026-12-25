import Link from "next/link"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import { CONTENEDOR, H2, LEAD } from "@/components/peoplecheck/theme"
import { RUTAS_HOME } from "@/lib/peoplecheck-home"

export function HomeEscena9Cierre({ waLite }: { waLite: string | null }) {
  const [lite, pro] = RUTAS_HOME
  return (
    <section
      data-escena-9
      className="relative flex min-h-[100svh] w-full scroll-mt-14 items-center bg-[#13222C] pb-[max(4rem,env(safe-area-inset-bottom))] pt-16 sm:scroll-mt-16"
    >
      <div
        data-copy
        className={`${CONTENEDOR} flex flex-col items-center gap-6 text-center`}
      >
        <PeopleCheckLogo variante="lite" tono="claro" tamano="grande" pill={false} />
        <h2 className={`${H2} text-white`}>Elige tu ruta y empieza hoy.</h2>
        <div
          data-precio-wrap
          className="relative isolate flex flex-wrap items-center justify-center gap-3"
        >
          {/* Brillo decorativo tras las píldoras: GSAP pulsa su escala/opacidad. */}
          <span
            data-glow
            aria-hidden="true"
            className="absolute -inset-3 -z-10 rounded-[2.5rem] bg-[#4DB8E6]/40 blur-2xl"
          />
          <p
            data-precio
            className="inline-flex items-baseline gap-1.5 rounded-2xl bg-[#4DB8E6] px-5 py-2 text-[#13222C]"
          >
            <span className="text-xs font-bold uppercase tracking-wide sm:text-sm">
              Lite
            </span>
            <span className="text-2xl font-black sm:text-4xl">
              ${lite.precioDesdeMxn}/mes
            </span>
          </p>
          <p
            data-precio
            className="inline-flex items-baseline gap-1.5 rounded-2xl bg-white/10 px-5 py-2 text-white ring-1 ring-[#4DB8E6]/60"
          >
            <span className="text-xs font-bold uppercase tracking-wide text-[#4DB8E6] sm:text-sm">
              Pro
            </span>
            <span className="text-2xl font-black sm:text-4xl">
              ${pro.precioDesdeMxn}/mes
            </span>
          </p>
        </div>
        <p className={`max-w-xl ${LEAD} text-white/85`}>
          Lite por ${lite.precioDesdeMxn} MXN/mes · Pro por $
          {pro.precioDesdeMxn} MXN/mes. Hasta {lite.cupoBase} empleados
          incluidos en ambos planes y sin plazos forzosos.
        </p>
        <div className="flex w-full max-w-sm flex-col gap-3">
          {waLite ? (
            <a
              href={waLite}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-14 w-full items-center justify-center rounded-full bg-[#25D366] px-6 text-base font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90 md:h-12"
            >
              Empezar con PeopleCheck Lite
            </a>
          ) : (
            <Link
              href="/lite"
              className="inline-flex h-14 w-full items-center justify-center rounded-full bg-[#25D366] px-6 text-base font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90 md:h-12"
            >
              Empezar con PeopleCheck Lite
            </Link>
          )}
          <Link
            href="/pro"
            className="inline-flex h-12 w-full items-center justify-center rounded-full border border-white/30 px-6 text-sm font-semibold text-white transition-colors hover:bg-white/10"
          >
            Conocer PeopleCheck Pro
          </Link>
        </div>
        <Link
          href="/pricing"
          className="text-sm font-semibold text-white/80 underline underline-offset-4 transition-colors hover:text-white"
        >
          Ver la tabla oficial de precios →
        </Link>
      </div>
    </section>
  )
}
