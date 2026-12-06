import type { Metadata } from "next"

import { RecompensasView } from "@/components/herramientas/recompensas/recompensas-view"
import { isOwnerRole } from "@/server/auth/types"
import { requireUser } from "@/server/auth/guards"
import { renderAfiliacionQr, type AfiliacionQr } from "@/server/lealtad/qr-afiliacion"
import {
  listarCatalogo,
  listarClientes,
  listarExclusiones,
  obtenerConfig,
  type ClienteRecompensas,
  type ExclusionLista,
} from "@/server/recompensas/repository"
import {
  listarCombos,
  listarPromociones,
} from "@/server/recompensas/promociones"
import type { RecompensaCatalogo, RecompensasConfig } from "@/lib/recompensas"
import type { Combo, PromocionArticulo } from "@/lib/promociones"

export const metadata: Metadata = {
  title: "Recompensas",
}

export default async function RecompensasPage() {
  const user = await requireUser("core")
  const esPropietario = isOwnerRole(user.role)

  // Primer pintado servido por la RSC. Un fallo de BD no tumba la página:
  // la vista muestra su estado de error con reintentar (mismo contrato que
  // Inventario / Notas).
  let config: RecompensasConfig | null = null
  let items: RecompensaCatalogo[] = []
  let hoyIso: string | null = null
  let exclusiones: ExclusionLista[] = []
  let clientes: ClienteRecompensas[] = []
  let afiliacion: AfiliacionQr | null = null
  let promociones: PromocionArticulo[] = []
  let combos: Combo[] = []
  let cargaFallida = false
  try {
    const [
      configInicial,
      catalogo,
      excl,
      clientesInicial,
      qrAfiliacion,
      promocionesIniciales,
      combosIniciales,
    ] = await Promise.all([
      obtenerConfig(),
      listarCatalogo(),
      listarExclusiones(),
      listarClientes({ pageSize: 30 }),
      // QR de afiliación: solo lo consume el propietario (tarjeta propia
      // del negocio); best-effort — null y la tarjeta no se pinta.
      esPropietario ? renderAfiliacionQr() : Promise.resolve(null),
      listarPromociones(),
      listarCombos(),
    ])
    config = configInicial
    items = catalogo.items
    hoyIso = catalogo.hoyIso
    exclusiones = excl
    clientes = clientesInicial.clientes
    afiliacion = qrAfiliacion
    promociones = promocionesIniciales.items
    combos = combosIniciales.items
  } catch {
    cargaFallida = true
  }

  return (
    <div className="flex flex-1 flex-col p-4 md:p-6">
      <h1 className="sr-only">Recompensas</h1>
      <RecompensasView
        inicial={{
          config,
          items,
          hoyIso,
          exclusiones,
          clientes,
          afiliacion,
          promociones,
          combos,
        }}
        cargaFallida={cargaFallida}
        esPropietario={esPropietario}
      />
    </div>
  )
}
