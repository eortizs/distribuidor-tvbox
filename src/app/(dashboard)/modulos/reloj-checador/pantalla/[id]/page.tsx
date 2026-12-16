import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { PantallaQrPunto } from "@/components/herramientas/reloj-checador/pantalla-qr"
import { requireUser } from "@/server/auth/guards"
import { obtenerPunto } from "@/server/reloj-checador/repository"

export const metadata: Metadata = {
  title: "Pantalla QR · Reloj checador",
}

type RouteContext = { params: Promise<{ id: string }> }

/**
 * Pantalla del QR a tamaño completo para tablet/monitor. RLS acota por
 * tenant: un id ajeno responde 404 (sin oráculo). Un punto inactivo sí
 * abre la pantalla para que el estado se vea explícito (el QR no se emite).
 */
export default async function PantallaQrPage({ params }: RouteContext) {
  await requireUser("core")
  const { id } = await params
  const punto = await obtenerPunto(id).catch(() => null)
  if (!punto) notFound()

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 p-4 md:p-6">
      <h1 className="sr-only">Pantalla QR del punto {punto.nombre}</h1>
      <PantallaQrPunto puntoId={punto.id} nombre={punto.nombre} />
    </div>
  )
}
