import type { Metadata } from "next"

import { KioscoCaptura } from "@/components/reloj-checador/kiosco-captura"

/**
 * Página PÚBLICA del kiosco del reloj checador (`/kiosco/<token>`): la
 * tableta del punto NO lleva sesión del dueño — el trabajador elige su
 * nombre, valida su PIN y se registra con selfie + GPS. `noindex`; la
 * forma del token la valida el proxy (404 real).
 */
export const metadata: Metadata = {
  title: "Kiosco de registro",
  robots: { index: false, follow: false },
}

export default async function KioscoPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 py-8">
      <KioscoCaptura token={token} />
    </main>
  )
}
