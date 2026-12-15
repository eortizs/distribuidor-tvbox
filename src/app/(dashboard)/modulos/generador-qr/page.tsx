import type { Metadata } from "next"

import { GeneradorQr } from "@/components/herramientas/generador-qr/generador-qr"
import { requireUser } from "@/server/auth/guards"

export const metadata: Metadata = {
  title: "Generador QR",
}

export default async function GeneradorQrPage() {
  await requireUser("core")

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col p-4 md:p-6">
      <h1 className="sr-only">Generador QR</h1>
      <GeneradorQr />
    </div>
  )
}
