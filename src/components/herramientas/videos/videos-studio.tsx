"use client"

import * as React from "react"

import { VideosChat } from "@/components/herramientas/videos/videos-chat"
import { VideosGaleria } from "@/components/herramientas/videos/videos-galeria"
import { InfoHint } from "@/components/herramientas/videos/info-hint"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

interface VideosStudioProps {
  configurado: boolean
}

/**
 * Pestañas del módulo Videos: Conversación (chat con fal Agent) y Galería
 * (todos los medios generados). Una sola familia de contenedores (Card),
 * densidad por defecto, móvil primero, sin motion propio (solo spinners).
 */
export function VideosStudio({ configurado }: VideosStudioProps) {
  const [tab, setTab] = React.useState("conversacion")
  /** Se incrementa cuando un turno termina: la galería se recarga. */
  const [refetchToken, setRefetchToken] = React.useState(0)

  return (
    <>
      <div className="flex items-center gap-1">
        <h2 className="text-xl font-semibold">Videos</h2>
        <InfoHint label="Más información sobre Videos" titulo="Videos">
          Crea y edita video conversando con fal Agent: describe lo que
          quieres, sigue el progreso paso a paso y descarga el resultado.
        </InfoHint>
      </div>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          const next = value as string
          setTab(next)
          if (next === "galeria") setRefetchToken((token) => token + 1)
        }}
        className="min-h-0 flex-1"
      >
        <TabsList variant="line" className="mb-3.5 w-full shrink-0">
          <TabsTrigger value="conversacion">Conversación</TabsTrigger>
          <TabsTrigger value="galeria">Galería</TabsTrigger>
        </TabsList>

        <TabsContent
          value="conversacion"
          keepMounted
          className="flex min-h-0 flex-col"
        >
          <VideosChat
            configurado={configurado}
            onTurnoTerminado={() => setRefetchToken((token) => token + 1)}
          />
        </TabsContent>

        <TabsContent value="galeria" keepMounted className="min-h-0 overflow-y-auto">
          <VideosGaleria
            refetchToken={refetchToken}
            onCrear={() => setTab("conversacion")}
          />
        </TabsContent>
      </Tabs>
    </>
  )
}
