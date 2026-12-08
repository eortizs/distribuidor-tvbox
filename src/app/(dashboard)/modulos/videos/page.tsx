import type { Metadata } from "next"

import { requireUser } from "@/server/auth/guards"
import { VideosStudio } from "@/components/herramientas/videos/videos-studio"
import { videosConfigurado } from "@/lib/videos"

export const metadata: Metadata = {
  title: "Videos",
}

export default async function VideosPage() {
  await requireUser("general")

  return (
    <div className="flex h-[calc(var(--shell-viewport-height)-var(--shell-header-height)-var(--shell-bottom-nav-space))] flex-col gap-4 p-4 md:p-6">
      {/* El título visible vive en la vista, junto a su burbuja de
          información (mismo patrón que Artículos/Servicios y Pedidos). */}
      <h1 className="sr-only">Videos</h1>
      <VideosStudio configurado={videosConfigurado()} />
    </div>
  )
}
