"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowRightIcon, CheckIcon, RadioIcon } from "lucide-react"

import {
  BEACON_INCLUIDO_DESDE,
  CALCULADORA_EMPLEADOS_MAX,
  PLANES_PEOPLECHECK,
  PROMO_ENERO_2027,
  beaconIncluido,
  calcularMensualidadMxn,
  promoAplicaLite,
  salesWaTextEquipo,
  salesWaUrlConNumero,
  type PlanPeopleCheck,
} from "@/lib/peoplecheck-site"

/**
 * Calculadora interactiva de la portada: el usuario mueve el número de
 * empleados (1–100) y ve el costo mensual de Lite vs. Pro según la Tabla
 * Oficial, con aviso cuando desbloquea el Teltonika EYE Beacon gratis (20+).
 * Isla cliente única de la portada (el resto es estático): el número de
 * ventas llega horneado del build (la env no existe en el bundle cliente) y
 * cada CTA arma su `wa.me` con el tamaño de equipo y el total vigentes.
 */

function LineaHardware({ plan, empleados }: { plan: PlanPeopleCheck; empleados: number }) {
  if (plan.id !== "pro") {
    return (
      <p className="flex items-start gap-2 text-sm leading-relaxed text-slate-600">
        <CheckIcon className="mt-0.5 size-4 shrink-0 text-[#15803D]" aria-hidden="true" />
        Sin hardware: todo por WhatsApp
      </p>
    )
  }
  if (beaconIncluido(empleados)) {
    return (
      <p className="inline-flex flex-wrap items-center gap-1.5 rounded-full bg-[#25D366]/15 px-3 py-1.5 text-xs font-bold text-[#15803D]">
        <RadioIcon className="size-4 shrink-0" aria-hidden="true" />
        Teltonika EYE Beacon incluido sin costo ({BEACON_INCLUIDO_DESDE}+ empleados)
      </p>
    )
  }
  const faltan = BEACON_INCLUIDO_DESDE - empleados
  // «(te faltan N)» solo entre la base y el umbral (11–19): en 1–10 la línea
  // simple menciona el plan anual y a 20+ ya gana el chip de incluido.
  const detalle =
    empleados > plan.empleadosMaxBase && faltan > 0
      ? ` (te faltan ${faltan})`
      : " o en planes anuales"
  return (
    <p className="flex items-start gap-2 text-sm leading-relaxed text-slate-600">
      <RadioIcon className="mt-0.5 size-4 shrink-0 text-[#0C77AC]" aria-hidden="true" />
      Beacon con pago único en planes menores · gratis desde{" "}
      {BEACON_INCLUIDO_DESDE} empleados{detalle}
    </p>
  )
}

function TarjetaResultado({
  plan,
  empleados,
  waNumber,
}: {
  plan: PlanPeopleCheck
  empleados: number
  waNumber: string
}) {
  const esPro = plan.id === "pro"
  const total = calcularMensualidadMxn(plan.id, empleados)
  const extra = Math.max(0, empleados - plan.empleadosMaxBase)
  const promo = PROMO_ENERO_2027
  const promoAplica = !esPro && promoAplicaLite(empleados)
  const promoEnLite = promo.activa && !esPro
  const waUrl = salesWaUrlConNumero(
    waNumber,
    salesWaTextEquipo(plan.id, empleados)
  )
  const etiquetaCta = esPro
    ? "Quiero información de Pro"
    : promoAplica
      ? "Activar mis 30 días gratis"
      : "Empezar con Lite"
  const claseCta = esPro
    ? "border border-[#4DB8E6] bg-white text-[#0C77AC] hover:bg-[#4DB8E6]/10"
    : "bg-[#25D366] text-[#13222C] hover:bg-[#25D366]/90"
  return (
    <article
      className={`flex min-w-0 flex-col gap-3 rounded-2xl border bg-white p-5 ${
        esPro ? "border-[#4DB8E6]" : "border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-extrabold tracking-tight text-[#13222C]">
          {plan.nombre}
        </h3>
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${
            esPro ? "bg-[#4DB8E6]/15 text-[#0C77AC]" : "bg-[#25D366]/15 text-[#15803D]"
          }`}
        >
          {plan.modalidad}
        </span>
      </div>
      {promoAplica ? (
        <>
          <p>
            <span className="text-3xl font-black tracking-tight text-[#13222C]">
              $0
            </span>
            <span className="ml-1.5 text-sm font-semibold text-slate-500">
              MXN el primer mes
            </span>
          </p>
          <p className="text-sm text-slate-600">
            Hasta {plan.empleadosMaxBase} empleados incluidos en la base
          </p>
          <p className="text-xs font-bold text-[#0C77AC] first-letter:uppercase">
            {promo.precioLite.luego}
          </p>
        </>
      ) : (
        <>
          <p>
            <span className="text-3xl font-black tracking-tight text-[#13222C]">
              ${total}
            </span>
            <span className="ml-1.5 text-sm font-semibold text-slate-500">
              MXN/mes
            </span>
          </p>
          <p className="text-sm text-slate-600">
            {extra === 0
              ? `Hasta ${plan.empleadosMaxBase} empleados incluidos en la base`
              : `Base $${plan.precioMensualMxn} + ${extra} extra × $${plan.precioEmpleadoAdicionalMxn}/mes`}
          </p>
          {promoEnLite ? (
            <p className="text-xs font-semibold text-[#0C77AC]">
              Promo enero 2027: $0 el primer mes hasta {plan.empleadosMaxBase}{" "}
              empleados
            </p>
          ) : null}
        </>
      )}
      <LineaHardware plan={plan} empleados={empleados} />
      <div className="mt-auto pt-2">
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-[44px] w-full items-center justify-center rounded-full px-5 text-sm font-bold transition-colors ${claseCta}`}
          >
            {etiquetaCta}
          </a>
        ) : (
          <Link
            href={
              esPro
                ? "/pro"
                : promoAplica
                  ? `/lite#${promo.ancla}`
                  : "/lite"
            }
            className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1 rounded-full px-5 text-sm font-bold transition-colors ${claseCta}`}
          >
            {etiquetaCta}
            <ArrowRightIcon className="size-4 shrink-0" aria-hidden="true" />
          </Link>
        )}
      </div>
    </article>
  )
}

export function CalculadoraPlanes({ waNumber }: { waNumber: string }) {
  const [empleados, setEmpleados] = useState(10)
  const [lite, pro] = PLANES_PEOPLECHECK
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label
          htmlFor="calculadora-empleados"
          className="text-sm font-bold uppercase tracking-wide text-slate-500"
        >
          Número de empleados
        </label>
        <output
          htmlFor="calculadora-empleados"
          className="inline-flex min-h-[44px] items-center rounded-full bg-[#4DB8E6]/15 px-4 text-sm font-extrabold text-[#0C77AC]"
        >
          {empleados} {empleados === 1 ? "empleado" : "empleados"}
        </output>
      </div>
      <input
        id="calculadora-empleados"
        type="range"
        min={1}
        max={CALCULADORA_EMPLEADOS_MAX}
        step={1}
        value={empleados}
        onChange={(evento) => setEmpleados(Number(evento.target.value))}
        aria-valuetext={`${empleados} empleados`}
        className="mt-3 h-11 w-full cursor-pointer accent-[#4DB8E6]"
      />
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TarjetaResultado plan={lite} empleados={empleados} waNumber={waNumber} />
        <TarjetaResultado plan={pro} empleados={empleados} waNumber={waNumber} />
      </div>
    </div>
  )
}
