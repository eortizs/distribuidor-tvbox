import { Check, Clock, Lock, MapPin, MessageCircle } from "lucide-react"

/**
 * Mockups decorativos del sitio Lite. Todos los wrappers que los monta
 * llevan `aria-hidden="true"`: son ilustración, nunca contenido.
 */

const LIBRETA_FILAS = [
  { texto: "Ana R. · 08:58", falta: false },
  { texto: "Luis M. · 09:01", falta: false },
  { texto: "Sofía T. · —", falta: true },
  { texto: "Jorge P. · —", falta: true },
  { texto: "Elena V. · 09:10", falta: false },
  { texto: "Marco D. · —", falta: true },
]

export function MockupEscena1() {
  return (
    <div className="relative mx-auto w-full max-w-[320px] pb-12 md:max-w-md">
      <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4 shadow-sm">
        <p className="text-xs font-bold text-[#13222C] md:text-sm">
          Libreta de asistencia
        </p>
        <ul className="mt-3 space-y-2">
          {LIBRETA_FILAS.map((fila, indice) => (
            <li
              key={fila.texto}
              className={`text-xs text-slate-500 md:text-sm ${indice >= 4 ? "hidden md:list-item" : ""} ${fila.falta ? "line-through decoration-slate-400" : ""}`}
            >
              {fila.texto}
            </li>
          ))}
        </ul>
      </div>
      <div className="mx-auto mt-4 flex w-fit items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 opacity-70 shadow-sm">
        <Clock aria-hidden="true" className="size-5 text-slate-500" />
        <p className="text-sm font-semibold text-slate-500">Reloj checador</p>
      </div>
      <div className="absolute -bottom-5 right-2 max-w-[240px] rounded-2xl bg-[#EF4444] px-4 py-3 text-lg font-bold text-white shadow-lg md:-right-4">
        2027 · 46 horas — Riesgo de demanda
      </div>
    </div>
  )
}

function CelularSolucion({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-phone
      className="flex w-[150px] shrink-0 flex-col overflow-hidden rounded-[1.6rem] border border-slate-200 bg-white shadow-sm sm:w-[190px]"
    >
      <div className="flex items-center gap-1.5 border-b border-slate-200 px-3 py-2">
        <span className="size-2 rounded-full bg-[#16A34A]" />
        <p className="text-xs font-bold text-[#13222C]">PeopleCheck</p>
      </div>
      <div className="flex min-h-[96px] flex-col gap-2 p-3">{children}</div>
    </div>
  )
}

function CelularProtagonista() {
  return (
    <div
      data-phone
      className="flex w-full flex-col overflow-hidden rounded-[1.6rem] border border-slate-200 bg-white shadow-sm"
    >
      <div className="flex items-center gap-1.5 border-b border-slate-200 px-3 py-2">
        <span className="size-2 rounded-full bg-[#16A34A]" />
        <p className="text-xs font-bold text-[#13222C]">PeopleCheck</p>
      </div>
      <div className="flex min-h-[96px] flex-col gap-2 p-3">
        <p className="self-end rounded-2xl bg-[#25D366] px-3 py-2 text-sm font-semibold text-[#13222C]">
          Entrada
        </p>
      </div>
    </div>
  )
}

function IconoWhatsApp({ className }: { className: string }) {
  return (
    <div className={className}>
      <span className="flex size-12 animate-pulse items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg motion-reduce:animate-none">
        <MessageCircle aria-hidden="true" className="size-6" />
      </span>
    </div>
  )
}

function TarjetaConfirmacion({ className }: { className: string }) {
  return (
    <div
      className={`rounded-2xl bg-[#15803D] px-3 py-2 text-white shadow-lg ${className}`}
    >
      <p className="text-sm font-bold">✔ ¡Entrada Exitosa!</p>
      <p className="text-sm">08:58 · Folio 4F2A</p>
    </div>
  )
}

export function MockupEscena2() {
  return (
    <div data-flotante className="relative mx-auto w-fit">
      {/* Móvil: un solo celular protagonista con ícono arriba y confirmación abajo.
          Las partículas viven dentro de los límites del grupo (cero desborde).
          `data-parallax` marca las piezas flotantes para el parallax móvil. */}
      <div data-movil className="relative w-[260px] md:hidden">
        <CelularProtagonista />
        <div data-parallax="rapido" className="absolute -right-2 -top-3 z-10">
          <IconoWhatsApp className="" />
        </div>
        <div data-parallax="lento" className="absolute -bottom-4 -left-3 z-10 max-w-[200px]">
          <TarjetaConfirmacion className="" />
        </div>
        <span data-particula className="absolute left-2 top-2 size-1.5 rounded-full bg-[#4DB8E6]" />
        <span data-particula className="absolute right-6 top-4 size-1.5 rounded-full bg-[#25D366]" />
        <span data-particula className="absolute left-5 bottom-3 size-1.5 rounded-full bg-[#4DB8E6]" />
        <span data-particula className="absolute right-3 bottom-8 size-1.5 rounded-full bg-[#25D366]" />
        <span data-particula className="absolute left-10 top-1 size-1.5 rounded-full bg-[#25D366]" />
        <span data-particula className="absolute right-12 top-1 size-1.5 rounded-full bg-[#4DB8E6]" />
      </div>
      {/* Escritorio: los dos celulares paralelos, tal como hoy. */}
      <div
        data-escritorio
        className="relative hidden items-center justify-center gap-3 md:flex"
      >
        <CelularSolucion>
          <p className="self-end rounded-2xl bg-[#25D366] px-3 py-2 text-sm font-semibold text-[#13222C]">
            Entrada
          </p>
        </CelularSolucion>
        <CelularSolucion>
          <div className="rounded-2xl bg-[#15803D] px-3 py-2 text-white">
            <p className="text-sm font-bold">✔ ¡Entrada Exitosa!</p>
            <p className="text-sm">08:58 · Folio 4F2A</p>
          </div>
        </CelularSolucion>
        <IconoWhatsApp className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2" />
        <span data-particula className="absolute -left-3 top-2 size-1.5 rounded-full bg-[#4DB8E6]" />
        <span data-particula className="absolute left-6 -top-2 size-1.5 rounded-full bg-[#25D366]" />
        <span data-particula className="absolute -right-3 top-6 size-1.5 rounded-full bg-[#4DB8E6]" />
        <span data-particula className="absolute -bottom-2 left-10 size-1.5 rounded-full bg-[#25D366]" />
        <span data-particula className="absolute -bottom-3 right-12 size-1.5 rounded-full bg-[#4DB8E6]" />
        <span data-particula className="absolute -right-2 bottom-6 size-1.5 rounded-full bg-[#25D366]" />
      </div>
    </div>
  )
}

const REPORTES_FILAS = [
  { nombre: "Ana R.", hora: "08:58" },
  { nombre: "Luis M.", hora: "09:01" },
  { nombre: "Sofía T.", hora: "09:04" },
  { nombre: "Jorge P.", hora: "09:07" },
  { nombre: "Elena V.", hora: "09:10" },
]

export function MockupEscena4() {
  return (
    <div className="relative mx-auto w-full max-w-[290px] md:max-w-sm">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-sm font-bold text-[#13222C]">Asistencias de hoy</p>
        <ul className="mt-3 space-y-2">
          {REPORTES_FILAS.map((fila) => (
            <li
              key={fila.nombre}
              data-fila
              className="flex items-center justify-between rounded-xl bg-[#F8FAFC] px-3 py-2"
            >
              <span className="flex items-center gap-2 text-sm text-[#13222C]">
                <Check aria-hidden="true" className="size-4 text-[#16A34A]" />
                {fila.nombre}
              </span>
              <span className="text-sm text-slate-500">{fila.hora}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-center">
          <span
            data-reporte
            className="inline-flex h-12 w-full max-w-[290px] items-center justify-center rounded-full bg-[#13222C] px-4 text-sm font-bold text-white md:h-11 md:w-auto md:max-w-none"
          >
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

export function BurbujaUbicacion() {
  return (
    <div className="w-full rounded-2xl border border-slate-200 bg-white p-3">
      <p className="text-sm font-bold text-[#13222C]">Ubicación en tiempo real</p>
      <div className="relative mt-2 h-14 w-full overflow-hidden rounded-lg border border-slate-200 bg-[#F8FAFC]">
        <div
          className="absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              "linear-gradient(#cbd5e1 1px, transparent 1px), linear-gradient(90deg, #cbd5e1 1px, transparent 1px)",
            backgroundSize: "14px 14px",
          }}
        />
        <MapPin
          aria-hidden="true"
          className="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-[#25D366]"
        />
      </div>
      <p className="mt-2 text-xs text-slate-500">Actualizado hace instantes</p>
    </div>
  )
}
