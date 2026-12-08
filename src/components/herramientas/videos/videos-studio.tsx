"use client"

import * as React from "react"

import { VideosChat } from "@/components/herramientas/videos/videos-chat"
import { VideosStoryboard } from "@/components/herramientas/videos/videos-storyboard"
import { VideosGaleria } from "@/components/herramientas/videos/videos-galeria"
import { InfoHint } from "@/components/herramientas/videos/info-hint"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

interface VideosStudioProps {
  configurado: boolean
}

/**
 * Pestañas del módulo Videos: Conversación (chat con fal Agent), Storyboard
 * (formulario del guion, que crea una conversación nueva) y Galería (todos
 * los medios generados). Una sola familia de contenedores (Card), densidad
 * por defecto, móvil primero, sin motion propio (solo spinners).
 *
 * El switch «Pedir confirmación antes de generar» vive aquí: lo comparten el
 * chat y el storyboard (en el brief le dice al agente si pausa a revisar).
 */
export function VideosStudio({ configurado }: VideosStudioProps) {
  const [tab, setTab] = React.useState("conversacion")
  /** Se incrementa cuando un turno termina: la galería se recarga. */
  const [refetchToken, setRefetchToken] = React.useState(0)
  const [confirmarAntes, setConfirmarAntes] = React.useState(true)
  /** Conversación que el storyboard acaba de crear: el chat la abre. */
  const [conversacionPedida, setConversacionPedida] = React.useState<{
    id: string
    seq: number
  } | null>(null)

  const abrirConversacion = React.useCallback((conversationId: string) => {
    setConversacionPedida({ id: conversationId, seq: Date.now() })
    setTab("conversacion")
  }, [])

  return (
    <>
      <div className="flex items-center gap-1">
        <h2 className="text-xl font-semibold">Videos</h2>
        <InfoHint label="Más información sobre Videos" titulo="Videos">
          Crea y edita video conversando con fal Agent: describe lo que
          quieres, sigue el progreso paso a paso y descarga el resultado.
          Con el Storyboard armas el guion de tu historia con un formulario.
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
          <TabsTrigger value="storyboard">Storyboard</TabsTrigger>
          <TabsTrigger value="galeria">Galería</TabsTrigger>
        </TabsList>

        <TabsContent
          value="conversacion"
          keepMounted
          className="flex min-h-0 flex-col"
        >
          <VideosChat
            configurado={configurado}
            confirmarAntes={confirmarAntes}
            onConfirmarChange={setConfirmarAntes}
            conversacionPedida={conversacionPedida}
            onTurnoTerminado={() => setRefetchToken((token) => token + 1)}
          />
        </TabsContent>

        <TabsContent
          value="storyboard"
          keepMounted
          className="flex min-h-0 flex-col"
        >
          <VideosStoryboard
            configurado={configurado}
            confirmarAntes={confirmarAntes}
            onConfirmarChange={setConfirmarAntes}
            onTurnoCreado={abrirConversacion}
            onVerConversacion={() => setTab("conversacion")}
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
