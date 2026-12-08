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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-lg font-semibold tracking-tight">Videos</h1>
          <p className="text-muted-foreground text-sm">
            Crea y edita video conversando con fal Agent: describe lo que
            quieres, sigue el progreso paso a paso y descarga el resultado.
          </p>
        </div>
      </div>
      <VideosStudio configurado={videosConfigurado()} />
    </div>
  )
}
