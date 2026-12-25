import { PLANES_PEOPLECHECK, type PlanPeopleCheck } from "./peoplecheck-site"

/**
 * Datos puros de la bifurcación Lite / Pro de la portada scrollytelling:
 * nombre, modalidad, precio y cupo base se derivan de PLANES_PEOPLECHECK
 * (fuente única) para que la portada no pueda contradecir la Tabla Oficial de
 * /pricing. La prosa de cada ruta (ideal para quién + beneficios) vive aquí
 * para poder probarla sin JSX.
 */
export type RutaHome = {
  id: PlanPeopleCheck["id"]
  etiqueta: "LITE" | "PRO"
  nombre: string
  modalidad: string
  href: "/lite" | "/pro"
  precioDesdeMxn: number
  cupoBase: number
  precioEmpleadoAdicionalMxn: number
  encabezado: string
  ideal: string
  beneficios: readonly string[]
  cta: string
}

const [planLite, planPro] = PLANES_PEOPLECHECK

export const RUTAS_HOME: readonly RutaHome[] = [
  {
    id: planLite.id,
    etiqueta: "LITE",
    nombre: planLite.nombre,
    modalidad: planLite.modalidad,
    href: "/lite",
    precioDesdeMxn: planLite.precioMensualMxn,
    cupoBase: planLite.empleadosMaxBase,
    precioEmpleadoAdicionalMxn: planLite.precioEmpleadoAdicionalMxn,
    encabezado: `1 a ${planLite.empleadosMaxBase} empleados`,
    ideal:
      "Ideal si buscas cero apps: tu equipo registra entrada y salida con ubicación desde el chat, sin instalar nada.",
    beneficios: [
      "100 % WhatsApp: sin instalar apps",
      "Ubicación en tiempo real en cada registro",
      `Hasta ${planLite.empleadosMaxBase} empleados incluidos · +$${planLite.precioEmpleadoAdicionalMxn}/mes c/u`,
      "No requiere hardware",
    ],
    cta: "Ver PeopleCheck Lite",
  },
  {
    id: planPro.id,
    etiqueta: "PRO",
    nombre: planPro.nombre,
    modalidad: planPro.modalidad,
    href: "/pro",
    precioDesdeMxn: planPro.precioMensualMxn,
    cupoBase: planPro.empleadosMaxBase,
    precioEmpleadoAdicionalMxn: planPro.precioEmpleadoAdicionalMxn,
    encabezado: `+${planPro.empleadosMaxBase} empleados o sucursales`,
    ideal:
      "Ideal si tienes zonas sin internet o varias sucursales: app Android con beacon BLE, modo offline y candados anti-fraude.",
    beneficios: [
      "App Android + beacon físico (BLE)",
      "Doble candado: GPS, proximidad, reloj y firma",
      "Respaldo sin señal: evidencia para acreditar",
      `Hasta ${planPro.empleadosMaxBase} empleados incluidos · +$${planPro.precioEmpleadoAdicionalMxn}/mes c/u`,
    ],
    cta: "Conocer PeopleCheck Pro",
  },
]
