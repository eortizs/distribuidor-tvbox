import { PLANES_PEOPLECHECK, PROMO_ENERO_2027 } from "@/lib/peoplecheck-site"

/** Columnas de la Tabla Oficial de Precios. */
const COLUMNAS_TABLA = [
  "Plan",
  "Precio Base Mensual",
  "Empleados Incluidos",
  "Empleado Adicional",
  "Hardware (Teltonika EYE Beacon)",
] as const

/**
 * Tabla oficial de precios de 5 columnas, alimentada por PLANES_PEOPLECHECK
 * (fuente única compartida con /pricing y las pruebas). En móvil queda oculta:
 * las tarjetas por plan (pricing) o la calculadora (portada) la cubren.
 */
export function TablaPlanes() {
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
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
            <tr key={plan.id} className={i % 2 === 1 ? "bg-[#F8FAFC]" : undefined}>
              <th scope="row" className="px-4 py-4 align-top">
                <span className="block font-bold text-[#13222C]">{plan.nombre}</span>
                <span className="text-xs text-slate-500">{plan.modalidad}</span>
              </th>
              <td className="px-4 py-4 align-top font-semibold text-[#13222C]">
                {plan.id === "lite" && PROMO_ENERO_2027.activa ? (
                  <>
                    <span className="block">$0 MXN el primer mes</span>
                    <span className="mt-1 block text-xs font-medium text-[#0C77AC]">
                      {PROMO_ENERO_2027.precioLite.luego}
                    </span>
                  </>
                ) : (
                  <>${plan.precioMensualMxn} MXN/mes</>
                )}
              </td>
              <td className="px-4 py-4 align-top text-slate-600">
                {plan.empleadosIncluidos}
              </td>
              <td className="px-4 py-4 align-top text-slate-600">
                {plan.empleadoAdicional}
              </td>
              <td className="px-4 py-4 align-top text-slate-600">{plan.hardware}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
