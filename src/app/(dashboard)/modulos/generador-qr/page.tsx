import type { Metadata } from "next"

import { GeneradorQr } from "@/components/herramientas/generador-qr/generador-qr"
import { LecturasQr } from "@/components/herramientas/generador-qr/lecturas-qr"
import { requireUser } from "@/server/auth/guards"
import { isOwnerRole } from "@/server/auth/types"
import type { LecturaQr } from "@/lib/lector-qr"
import { listarLecturasRecientes } from "@/server/generador-qr/repository"

export const metadata: Metadata = {
  title: "Generador QR",
}

export default async function GeneradorQrPage() {
  const user = await requireUser("core")
  const esPropietario = isOwnerRole(user.role)

  // Solo el propietario consulta la tabla y ve la lista de lecturas; un
  // sucursal no gasta la consulta ni recibe el componente.
  let lecturas: LecturaQr[] | null = null
  let cargaFallida = false
  if (esPropietario) {
    lecturas = await listarLecturasRecientes().catch(() => null)
    cargaFallida = lecturas === null
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 p-4 md:p-6">
      <h1 className="sr-only">Generador QR</h1>
      <GeneradorQr />
      {esPropietario ? (
        <LecturasQr inicial={lecturas} cargaFallida={cargaFallida} />
      ) : null}
    </div>
  )
}
