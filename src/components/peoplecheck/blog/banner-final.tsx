import Link from "next/link"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import { PROMO_ENERO_2027 } from "@/lib/peoplecheck-site"

/**
 * Cierre de conversión del artículo: banner oscuro de marca con la oferta Lite
 * y el enlace secundario a Pro. Con número de ventas configurado el botón
 * primario abre WhatsApp; sin él (fail-closed) lleva a la landing de activación.
 */
export function BannerFinal({ waUrl }: { waUrl: string | null }) {
  const promo = PROMO_ENERO_2027
  return (
    <section className="bg-[#13222C] px-5 py-12 sm:py-16">
      <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-5 text-center">
        <PeopleCheckLogo variante="lite" tono="claro" tamano="grande" />
        <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-balance text-white sm:text-3xl">
          Activa tu reloj checador por
        </h2>
        {promo.activa ? (
          <>
            <p className="inline-flex items-baseline gap-2 rounded-2xl bg-[#4DB8E6] px-5 py-2 text-[#13222C] sm:px-6">
              <span className="text-3xl font-black sm:text-5xl">$0</span>
              <span className="text-base font-bold sm:text-xl">
                el primer mes
              </span>
            </p>
            <p className="text-sm font-bold text-[#4DB8E6] first-letter:uppercase sm:text-base">
              {promo.precioLite.luego}
            </p>
          </>
        ) : (
          <p className="inline-flex items-center rounded-2xl bg-[#4DB8E6] px-6 py-2 text-3xl font-black text-[#13222C] sm:text-5xl">
            $249 MXN/mes
          </p>
        )}
        <p className="max-w-md text-base leading-relaxed text-white/85">
          {promo.activa ? (
            <>
              Opera todo enero sin costo: {promo.quincenas} quincenas completas
              ({promo.dias} días) hasta {promo.empleadosMax} empleados, sin
              plazos forzosos. Tu equipo registra entrada y salida desde
              WhatsApp, con bitácoras listas para exhibir.
            </>
          ) : (
            <>
              Hasta 10 empleados, sin plazos forzosos. Tu equipo registra entrada
              y salida desde WhatsApp, con bitácoras listas para exhibir.
            </>
          )}
        </p>
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] w-full max-w-sm items-center justify-center rounded-full bg-[#25D366] px-6 text-base font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90"
          >
            {promo.activa ? promo.lite.cta : "Activar PeopleCheck Lite ahora"}
          </a>
        ) : (
          <Link
            href={`/lite${promo.activa ? `#${promo.ancla}` : ""}`}
            className="inline-flex min-h-[44px] w-full max-w-sm items-center justify-center rounded-full bg-[#25D366] px-6 text-base font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90"
          >
            {promo.activa ? promo.lite.cta : "Activa tu reloj checador"}
          </Link>
        )}
        <Link
          href="/pro"
          className="inline-flex min-h-[44px] items-center text-sm font-semibold text-white/80 underline underline-offset-4 transition-colors hover:text-white"
        >
          ¿Más de 10 empleados? Conoce PeopleCheck Pro →
        </Link>
      </div>
    </section>
  )
}
