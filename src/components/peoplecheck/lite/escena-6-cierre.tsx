import Link from "next/link"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import {
  CIERRE_PT,
  CONTENEDOR,
  H2,
  LEAD,
  SCROLL_MT_CHROME,
} from "@/components/peoplecheck/theme"
import { PROMO_ENERO_2027 } from "@/lib/peoplecheck-site"

export function Escena6Cierre({ waUrl }: { waUrl: string | null }) {
  const promo = PROMO_ENERO_2027
  const promoActiva = promo.activa
  return (
    <section
      data-escena-6
      className={`relative flex min-h-[100svh] w-full items-center bg-[#13222C] pb-[max(4rem,env(safe-area-inset-bottom))] ${SCROLL_MT_CHROME} ${CIERRE_PT}`}
    >
      <div
        data-copy
        className={`${CONTENEDOR} flex flex-col items-center gap-6 text-center`}
      >
        <PeopleCheckLogo variante="lite" tono="claro" tamano="grande" />
        <h2 className={`${H2} text-white`}>Activa tu reloj checador por</h2>
        <span data-precio-wrap className="relative isolate inline-flex">
          {/* Brillo decorativo tras la píldora: GSAP pulsa su escala/opacidad. */}
          <span
            data-glow
            aria-hidden="true"
            className="absolute -inset-3 -z-10 rounded-[2.5rem] bg-[#4DB8E6]/40 blur-2xl"
          />
          {promoActiva ? (
            <p
              data-precio
              className="inline-flex items-baseline gap-2 rounded-2xl bg-[#4DB8E6] px-5 py-2 text-[#13222C] sm:px-6"
            >
              <span className="text-4xl font-black sm:text-6xl">$0</span>
              <span className="text-base font-bold sm:text-xl">
                el primer mes
              </span>
            </p>
          ) : (
            <p
              data-precio
              className="inline-flex items-center rounded-2xl bg-[#4DB8E6] px-6 py-2 font-black text-4xl text-[#13222C] sm:text-6xl"
            >
              $249/mes
            </p>
          )}
        </span>
        {promoActiva ? (
          <p className="text-sm font-bold text-[#4DB8E6] first-letter:uppercase sm:text-base">
            {promo.precioLite.luego}
          </p>
        ) : null}
        <p className={`${LEAD} max-w-xl text-white/85`}>
          {promoActiva ? (
            <>
              Opera todo enero sin costo: {promo.quincenas} quincenas completas
              ({promo.dias} días) hasta {promo.empleadosMax} empleados, sin
              plazos forzosos.
            </>
          ) : (
            <>
              Actívalo hoy por solo $249 pesos al mes. Hasta 10 empleados, sin
              plazos forzosos.
            </>
          )}
        </p>
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-14 w-full max-w-sm items-center justify-center rounded-full bg-[#25D366] px-6 text-base font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90 md:h-12 md:w-auto"
          >
            {promoActiva
              ? promo.lite.cta
              : "Activar PeopleCheck Lite ahora"}
          </a>
        ) : null}
        <Link
          href="/pro"
          className="text-sm font-semibold text-white/80 underline underline-offset-4 transition-colors hover:text-white"
        >
          ¿Más de 10 empleados? Ver versión Pro →
        </Link>
      </div>
    </section>
  )
}
