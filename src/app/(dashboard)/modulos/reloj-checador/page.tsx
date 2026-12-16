import type { Metadata } from "next"

import {
  RelojChecadorView,
  type PuntoView,
  type TrabajadorPadronView,
} from "@/components/herramientas/reloj-checador/reloj-checador-view"
import { requireUser } from "@/server/auth/guards"
import { isOwnerRole } from "@/server/auth/types"
import type { FilaBitacora } from "@/lib/reloj-checador"
import {
  contarRegistrosTenant,
  listarBitacora,
  listarPuntos,
} from "@/server/reloj-checador/repository"
import { listarPadron } from "@/server/reloj-checador/trabajadores"

export const metadata: Metadata = {
  title: "Reloj checador",
}

const SIN_FILTROS = {
  nombre: null,
  desdeIso: null,
  hastaIso: null,
  puntoId: null,
  metodo: null,
  soloAnomalias: false,
}

export default async function RelojChecadorPage() {
  const user = await requireUser("core")
  const esPropietario = isOwnerRole(user.role)

  const [puntos, bitacora, totalTenant, padron] = await Promise.all([
    listarPuntos().catch(() => null as PuntoView[] | null),
    listarBitacora(SIN_FILTROS, esPropietario ? {} : { soloUserId: user.id }).catch(
      () => null as FilaBitacora[] | null
    ),
    contarRegistrosTenant().catch(() => null),
    esPropietario
      ? listarPadron().catch(() => null as TrabajadorPadronView[] | null)
      : Promise.resolve(null),
  ])

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 p-4 md:p-6">
      <h1 className="sr-only">Reloj checador</h1>
      <RelojChecadorView
        esPropietario={esPropietario}
        puntosIniciales={puntos}
        bitacoraInicial={bitacora}
        totalTenant={totalTenant}
        padronInicial={padron}
      />
    </div>
  )
}
