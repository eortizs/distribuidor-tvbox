import Link from "next/link"
import { CheckIcon, RadioIcon, UserPlusIcon, UsersIcon } from "lucide-react"

import { PeopleCheckLogo } from "@/components/peoplecheck/logo"
import { SiteFooter } from "@/components/peoplecheck/site-footer"
import { SiteHeader } from "@/components/peoplecheck/site-header"
import { CONTENEDOR } from "@/components/peoplecheck/theme"
import {
  PLANES_PEOPLECHECK,
  type PlanPeopleCheck,
} from "@/lib/peoplecheck-site"

/**
 * Vista de /pricing (tabla oficial de precios): tarjetas por plan en móvil y
 * la tabla oficial de 5 columnas desde md. Prerender server-side, sin JS de
 * cliente; los enlaces de WhatsApp llegan horneados del build (fail-closed:
 * sin número de ventas el botón lleva a la landing del plan).
 */

const COLUMNAS_TABLA = [
  "Plan",
  "Precio Base Mensual",
  "Empleados Incluidos",
  "Empleado Adicional",
  "Hardware (Teltonika EYE Beacon)",
] as const

const NOTAS = [
  "Precios en pesos mexicanos (MXN), facturados por mes.",
  "Ambos planes incluyen hasta 10 empleados; el empleado adicional se suma al precio base del plan.",
  "Lite no requiere hardware: tu equipo registra entrada y salida desde WhatsApp.",
  "El Teltonika EYE Beacon va incluido sin costo en planes anuales o equipos de 20+ empleados; en planes menores se adquiere con pago único.",
] as const

function ChipModalidad({ plan }: { plan: PlanPeopleCheck }) {
  const esPro = plan.id === "pro"
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${
        esPro
          ? "bg-[#4DB8E6]/15 text-[#0C77AC]"
          : "bg-[#25D366]/15 text-[#15803D]"
      }`}
    >
      {plan.modalidad}
    </span>
  )
}

function Dato({
  icono,
  etiqueta,
  valor,
}: {
  icono: React.ReactNode
  etiqueta: string
  valor: string
}) {
  return (
    <li className="flex items-start gap-3 py-3">
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[#4DB8E6]/15 ring-1 ring-[#4DB8E6]/40"
      >
        {icono}
      </span>
      <span className="min-w-0">
        <span className="block text-xs font-bold uppercase tracking-wide text-slate-500">
          {etiqueta}
        </span>
        <span className="mt-0.5 block text-sm font-semibold leading-snug text-[#13222C]">
          {valor}
        </span>
      </span>
    </li>
  )
}

function TarjetaPlan({
  plan,
  waUrl,
}: {
  plan: PlanPeopleCheck
  waUrl: string | null
}) {
  const esPro = plan.id === "pro"
  const etiquetaCta = esPro ? "Quiero información de Pro" : "Activar PeopleCheck Lite"
  const destinoCta = waUrl ?? (esPro ? "/pro" : "/")
  return (
    <article
      className={`flex flex-col rounded-3xl border bg-white p-6 shadow-sm sm:p-8 ${
        esPro ? "border-[#4DB8E6] ring-2 ring-[#4DB8E6]" : "border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-xl font-extrabold tracking-tight text-[#13222C]">
          {plan.nombre}
        </h2>
        <ChipModalidad plan={plan} />
      </div>
      <p className="mt-4">
        <span className="text-4xl font-black tracking-tight text-[#13222C] sm:text-5xl">
          ${plan.precioMensualMxn}
        </span>
        <span className="ml-1.5 text-sm font-semibold text-slate-500">MXN/mes</span>
      </p>
      <ul className="mt-5 flex flex-col divide-y divide-slate-100 border-t border-slate-100">
        <Dato
          icono={<UsersIcon className="size-4 text-[#0C77AC]" />}
          etiqueta="Empleados incluidos"
          valor={plan.empleadosIncluidos}
        />
        <Dato
          icono={<UserPlusIcon className="size-4 text-[#0C77AC]" />}
          etiqueta="Empleado adicional"
          valor={plan.empleadoAdicional}
        />
        <Dato
          icono={<RadioIcon className="size-4 text-[#0C77AC]" />}
          etiqueta="Hardware (Teltonika EYE Beacon)"
          valor={plan.hardware}
        />
      </ul>
      <div className="mt-auto pt-6">
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[#25D366] px-6 text-sm font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90"
          >
            {etiquetaCta}
          </a>
        ) : (
          <Link
            href={destinoCta}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[#25D366] px-6 text-sm font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90"
          >
            {esPro ? "Conocer PeopleCheck Pro" : "Ver PeopleCheck Lite"}
          </Link>
        )}
      </div>
    </article>
  )
}

export function PricingView({
  waLite,
  waPro,
}: {
  waLite: string | null
  waPro: string | null
}) {
  const [lite, pro] = PLANES_PEOPLECHECK
  return (
    <>
      <SiteHeader variante="lite" waUrl={waLite} />
      <main className="flex-1 pt-14 sm:pt-16">
        {/* Hero */}
        <section className={`${CONTENEDOR} pb-12 pt-10 sm:pb-16 sm:pt-14`}>
          <p className="text-sm font-bold uppercase tracking-wide text-[#0C77AC]">
            Precios
          </p>
          <h1 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight text-balance text-[#13222C] sm:text-5xl">
            Tabla oficial de precios
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
            Dos planes para registrar entradas y salidas con ubicación en tiempo
            real: Lite funciona 100 % por WhatsApp y Pro añade app Android con
            proximidad BLE y candados anti-fraude.
          </p>
        </section>

        {/* Tarjetas por plan (siempre visibles: son la versión móvil de la tabla) */}
        <section
          aria-label="Planes y precios"
          className="border-y border-slate-200/70 bg-[#F8FAFC] py-12 sm:py-16"
        >
          <div className={CONTENEDOR}>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-6">
              <TarjetaPlan plan={lite} waUrl={waLite} />
              <TarjetaPlan plan={pro} waUrl={waPro} />
            </div>
            <ul className="mt-8 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              {NOTAS.map((nota) => (
                <li
                  key={nota}
                  className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-600"
                >
                  <CheckIcon
                    className="mt-0.5 size-4 shrink-0 text-[#0C77AC]"
                    aria-hidden="true"
                  />
                  {nota}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Tabla oficial de 5 columnas (md+; en móvil las tarjetas la cubren) */}
        <section aria-labelledby="titulo-tabla" className="hidden py-14 md:block sm:py-16">
          <div className={CONTENEDOR}>
            <h2
              id="titulo-tabla"
              className="text-2xl font-extrabold tracking-tight text-[#13222C] sm:text-3xl"
            >
              Tabla oficial de precios
            </h2>
            <div className="mt-6 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
              <table className="w-full min-w-[860px] border-collapse text-left text-sm">
                <thead>
                  <tr className="bg-[#13222C] text-white">
                    {COLUMNAS_TABLA.map((columna) => (
                      <th
                        key={columna}
                        scope="col"
                        className="px-4 py-3 text-xs font-bold uppercase tracking-wide"
                      >
                        {columna}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {PLANES_PEOPLECHECK.map((plan, i) => (
                    <tr
                      key={plan.id}
                      className={i % 2 === 1 ? "bg-[#F8FAFC]" : undefined}
                    >
                      <th scope="row" className="px-4 py-4 align-top">
                        <span className="block font-bold text-[#13222C]">
                          {plan.nombre}
                        </span>
                        <span className="text-xs text-slate-500">
                          {plan.modalidad}
                        </span>
                      </th>
                      <td className="px-4 py-4 align-top font-semibold text-[#13222C]">
                        ${plan.precioMensualMxn} MXN/mes
                      </td>
                      <td className="px-4 py-4 align-top text-slate-600">
                        {plan.empleadosIncluidos}
                      </td>
                      <td className="px-4 py-4 align-top text-slate-600">
                        {plan.empleadoAdicional}
                      </td>
                      <td className="px-4 py-4 align-top text-slate-600">
                        {plan.hardware}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Cierre de conversión */}
        <section className="bg-[#13222C] py-14 sm:py-16">
          <div
            className={`${CONTENEDOR} flex flex-col items-center gap-5 text-center`}
          >
            <PeopleCheckLogo variante="lite" tono="claro" tamano="grande" />
            <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-balance text-white sm:text-3xl">
              ¿Listo para activar tu reloj checador?
            </h2>
            <p className="max-w-md text-base leading-relaxed text-white/85">
              Lite por ${lite.precioMensualMxn} MXN/mes · Pro por $
              {pro.precioMensualMxn} MXN/mes. Hasta 10 empleados incluidos en
              ambos planes.
            </p>
            <div className="flex w-full max-w-md flex-col gap-3 sm:flex-row sm:justify-center">
              {waLite ? (
                <a
                  href={waLite}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#25D366] px-6 text-sm font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90"
                >
                  Activar PeopleCheck Lite
                </a>
              ) : (
                <Link
                  href="/"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#25D366] px-6 text-sm font-bold text-[#13222C] transition-colors hover:bg-[#25D366]/90"
                >
                  Activar PeopleCheck Lite
                </Link>
              )}
              <Link
                href="/pro"
                className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-white/30 px-6 text-sm font-semibold text-white transition-colors hover:bg-white/10"
              >
                Conocer PeopleCheck Pro
              </Link>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  )
}
