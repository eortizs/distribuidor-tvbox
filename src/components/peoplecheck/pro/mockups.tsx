import {
  AlertTriangle,
  Bluetooth,
  Check,
  Download,
  Lock,
  Radio,
  ShieldCheck,
} from "lucide-react"

/**
 * Mockups decorativos del sitio Pro. Todos los wrappers que los montan llevan
 * `aria-hidden="true"`: son ilustración, nunca contenido.
 */

const FILAS_PROBLEMA = [
  { nombre: "Ana R. · 08:58", nota: "Beacon", alerta: false },
  { nombre: "Luis M. · 09:01", nota: "GPS falso", alerta: true },
  { nombre: "Sofía T. · 09:04", nota: "Celular ajeno", alerta: true },
  { nombre: "Jorge P. · 09:07", nota: "Reloj manual", alerta: true },
]

export function MockupProEscena1() {
  return (
    <div className="relative mx-auto w-full max-w-[320px] pb-12 md:max-w-md">
      <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold text-[#13222C] md:text-sm">
            Checadas de hoy
          </p>
          <span className="rounded-full bg-[#FEE2E2] px-2 py-0.5 text-xs font-bold text-[#991B1B]">
            Sin candados
          </span>
        </div>
        <ul className="mt-3 space-y-2">
          {FILAS_PROBLEMA.map((fila) => (
            <li
              key={fila.nombre}
              className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2"
            >
              <span className="flex items-center gap-2 text-xs text-[#13222C] md:text-sm">
                {fila.alerta ? (
                  <AlertTriangle
                    aria-hidden="true"
                    className="size-4 shrink-0 text-[#EF4444]"
                  />
                ) : (
                  <Check
                    aria-hidden="true"
                    className="size-4 shrink-0 text-[#16A34A]"
                  />
                )}
                {fila.nombre}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                  fila.alerta
                    ? "bg-[#FEE2E2] text-[#991B1B]"
                    : "bg-[#DCFCE7] text-[#166534]"
                }`}
              >
                {fila.nota}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="absolute -bottom-5 right-2 max-w-[250px] rounded-2xl bg-[#EF4444] px-4 py-3 text-base font-bold text-white shadow-lg md:-right-4 md:text-lg">
        Cualquiera puede marcar por ti
      </div>
    </div>
  )
}

function TelefonoPro() {
  return (
    <div
      data-phone
      className="flex w-[240px] shrink-0 flex-col overflow-hidden rounded-[1.8rem] border border-slate-200 bg-white shadow-sm sm:w-[262px]"
    >
      <div className="flex items-center gap-1.5 border-b border-slate-200 px-3 py-2">
        <span className="size-2 rounded-full bg-[#16A34A]" />
        <p className="text-xs font-bold text-[#13222C]">PeopleCheck Pro</p>
      </div>
      <div className="flex flex-col gap-2.5 p-3">
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-[#F8FAFC] px-2.5 py-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4DB8E6]/15 text-[#0C77AC]">
            <Bluetooth aria-hidden="true" className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-[#13222C]">
              Beacon detectado
            </p>
            <p className="truncate text-xs text-slate-600">
              Sucursal Centro · −62 dBm
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-[#15803D] px-2 py-3 text-center text-white">
            <p className="text-sm font-bold">Entrada</p>
            <p className="mt-0.5 text-xs text-white/85">proximidad</p>
          </div>
          <div className="rounded-xl bg-[#13222C] px-2 py-3 text-center text-white">
            <p className="text-sm font-bold">Salida</p>
            <p className="mt-0.5 text-xs text-white/70">proximidad</p>
          </div>
        </div>
        <p className="text-center text-xs text-slate-600">
          Toca, confirma y listo
        </p>
      </div>
    </div>
  )
}

export function MockupProEscena2() {
  return (
    <div data-flotante className="relative mx-auto w-fit pb-12 pt-16">
      <TelefonoPro />
      <div
        data-tarjeta-flotante
        data-parallax="rapido"
        className="absolute -right-2 top-0 z-10 max-w-[190px] rounded-2xl border border-slate-200 bg-white p-3 shadow-lg sm:-right-8"
      >
        <div className="flex items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#13222C] text-[#4DB8E6]">
            <Radio aria-hidden="true" className="size-4" />
          </span>
          <div>
            <p className="text-xs font-bold text-[#13222C]">EYE Beacon</p>
            <p className="text-xs text-slate-600">Sin cables · 10 años</p>
          </div>
        </div>
      </div>
      <div
        data-tarjeta-flotante
        data-parallax="lento"
        className="absolute -bottom-0 -left-2 z-10 max-w-[195px] rounded-2xl bg-[#13222C] p-3 text-white shadow-lg sm:-left-8"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck
            aria-hidden="true"
            className="size-5 shrink-0 text-[#F59E0B]"
          />
          <div>
            <p className="text-xs font-bold">Doble candado activo</p>
            <p className="text-xs text-white/75">Beacon · GPS · Bluetooth</p>
          </div>
        </div>
      </div>
      <span
        data-particula
        className="absolute left-0 top-16 size-1.5 rounded-full bg-[#4DB8E6]"
      />
      <span
        data-particula
        className="absolute -left-2 top-32 size-1.5 rounded-full bg-[#25D366]"
      />
      <span
        data-particula
        className="absolute bottom-12 left-0 size-1.5 rounded-full bg-[#4DB8E6]"
      />
      <span
        data-particula
        className="absolute -right-1 top-24 size-1.5 rounded-full bg-[#25D366]"
      />
      <span
        data-particula
        className="absolute bottom-20 right-0 size-1.5 rounded-full bg-[#4DB8E6]"
      />
      <span
        data-particula
        className="absolute -bottom-2 right-10 size-1.5 rounded-full bg-[#25D366]"
      />
    </div>
  )
}

const FILAS_CUMPLIMIENTO = [
  {
    nombre: "Ana R.",
    hora: "08:58",
    evidencia: "Beacon · Proximidad",
    estado: "ok" as const,
  },
  {
    nombre: "Luis M.",
    hora: "09:01",
    evidencia: "Beacon · Proximidad",
    estado: "ok" as const,
  },
  {
    nombre: "Sofía T.",
    hora: "09:04",
    evidencia: "Sin conexión · evidencia",
    estado: "revisar" as const,
  },
  {
    nombre: "Jorge P.",
    hora: "09:07",
    evidencia: "Beacon · Proximidad",
    estado: "ok" as const,
  },
]

export function MockupProEscena4() {
  return (
    <div className="relative mx-auto w-full max-w-[290px] md:max-w-sm">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col items-start gap-1.5">
          <p className="text-sm font-bold text-[#13222C]">
            Asistencias de hoy
          </p>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2 py-0.5 text-xs font-bold text-[#166534]">
            <ShieldCheck aria-hidden="true" className="size-3.5" />
            Cadena íntegra
          </span>
        </div>
        <ul className="mt-3 space-y-2">
          {FILAS_CUMPLIMIENTO.map((fila) => {
            const revisar = fila.estado === "revisar"
            return (
              <li
                key={fila.nombre}
                data-fila
                className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 ${
                  revisar ? "bg-[#FEF3C7]" : "bg-[#F8FAFC]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2 text-sm text-[#13222C]">
                  {revisar ? (
                    <AlertTriangle
                      aria-hidden="true"
                      className="size-4 shrink-0 text-[#B45309]"
                    />
                  ) : (
                    <Check
                      aria-hidden="true"
                      className="size-4 shrink-0 text-[#16A34A]"
                    />
                  )}
                  <span className="min-w-0">
                    <span className="block font-medium">{fila.nombre}</span>
                    <span
                      className={`block text-xs ${
                        revisar ? "text-[#92400E]" : "text-slate-600"
                      }`}
                    >
                      {fila.evidencia}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span
                    className={`block text-xs ${
                      revisar ? "text-[#92400E]" : "text-slate-600"
                    }`}
                  >
                    {fila.hora}
                  </span>
                  {revisar ? (
                    <span className="mt-0.5 inline-flex rounded-full bg-[#13222C] px-2 py-0.5 text-xs font-bold text-white">
                      Acreditar
                    </span>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
        <div className="mt-4 flex justify-center">
          <span
            data-reporte
            className="inline-flex h-12 w-full max-w-[290px] items-center justify-center gap-2 rounded-full bg-[#13222C] px-4 text-sm font-bold text-white md:h-11 md:w-auto md:max-w-none"
          >
            <Download aria-hidden="true" className="size-4" />
            Descargar reporte oficial
          </span>
        </div>
      </div>
      <div
        data-sello
        className="absolute right-0 -top-6 flex size-14 items-center justify-center rounded-full bg-[#13222C] shadow-lg md:-right-3"
      >
        <Lock aria-hidden="true" className="size-6 text-[#F59E0B]" />
      </div>
    </div>
  )
}
