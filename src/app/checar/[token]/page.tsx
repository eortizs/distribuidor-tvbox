import type { Metadata } from "next"

import { CapturaBlindada } from "@/components/reloj-checador/captura-blindada"

/**
 * Página PÚBLICA de captura blindada del reloj checador (`/checar/<token>`):
 * el enlace efímero de un solo uso que llega por WhatsApp. Sin shell del
 * panel; `noindex`; la forma del token la valida el proxy (404 real).
 */
export const metadata: Metadata = {
  title: "Registro de acceso",
  robots: { index: false, follow: false },
}

export default async function ChecarPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 py-8">
      <CapturaBlindada token={token} />
    </main>
  )
}
