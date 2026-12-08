"use client"

import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
} from "lucide-react"

import { AttachmentChips, type AttachmentItem } from "@/components/herramientas/attachment-chips"
import { Badge } from "@/components/reui/badge"
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import {
  Timeline,
  TimelineItem,
  TimelineTitle,
} from "@/components/reui/timeline"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { TarjetaMedio } from "@/components/herramientas/videos/tarjeta-medio"
import { TarjetaPendiente } from "@/components/herramientas/videos/tarjeta-pendiente"
import type { TurnoUi } from "@/server/videos/ui"
import type { PendienteResumen } from "@/lib/videos"
import type { AgentAnswer } from "@fal-ai/client"

interface TurnoBurbujaProps {
  turno: TurnoUi
  onResponder: (
    inputRequestId: string,
    answer: AgentAnswer
  ) => Promise<string | null>
  onCancelar: () => void
  onRefrescar: () => void
  ocupado: boolean
}

const ESTADO_ETIQUETA: Record<string, { texto: string; variante: "default" | "secondary" | "success-light" | "destructive-light" | "warning-light" }> = {
  queued: { texto: "En cola…", variante: "secondary" },
  running: { texto: "Trabajando…", variante: "default" },
  waiting_for_input: { texto: "Esperando tu respuesta", variante: "warning-light" },
  completed: { texto: "Listo", variante: "success-light" },
  incomplete: { texto: "Se detuvo sin terminar", variante: "warning-light" },
  failed: { texto: "Falló", variante: "destructive-light" },
  cancelled: { texto: "Cancelado", variante: "secondary" },
}

function costoLabel(turno: TurnoUi): string | null {
  if (turno.costMxn !== null) return `${turno.costMxn.toFixed(2)} MXN`
  if (turno.costUsd !== null) return `US$${turno.costUsd.toFixed(4)}`
  return null
}

/**
 * Turno completo del agente: pedido del usuario, estado, progreso
 * (actividades), texto, pregunta/aprobación pendiente, medios producidos y
 * costo. El turno activo muestra spinner; `needs_refresh` ofrece Actualizar.
 */
export function TurnoBurbuja({
  turno,
  onResponder,
  onCancelar,
  onRefrescar,
  ocupado,
}: TurnoBurbujaProps) {
  const estado = ESTADO_ETIQUETA[turno.status] ?? ESTADO_ETIQUETA.running
  const activo = ["queued", "running", "waiting_for_input"].includes(
    turno.status
  )
  const pendientes = (turno.pendingInputs as PendienteResumen[]).filter(
    (p) => p.status === "pending"
  )
  const actividades = turno.activities as Array<{
    id: string
    label: string
    status: string
  }>
  const visibles = activo ? actividades.slice(-6) : actividades.slice(-12)
  const error = turno.error as { code?: string; message?: string } | null
  const adjuntos: AttachmentItem[] = turno.attachments.map((a) => ({
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    status: "ready" as const,
  }))

  return (
    <article
      aria-label={`Turno del ${new Date(turno.createdAt).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" })}`}
      className="flex flex-col gap-3"
    >
      {/* Pedido del usuario */}
      <div className="flex flex-col items-end gap-1">
        {adjuntos.length > 0 ? (
          <AttachmentChips attachments={adjuntos} />
        ) : null}
        {turno.inputText ? (
          <div className="bg-muted max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2.5">
            {turno.storyboard ? (
              // El guion completo son miles de caracteres: se muestra el
              // resumen y el brief queda plegado.
              <div className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="primary-light" size="sm">
                    Storyboard
                  </Badge>
                  <span className="text-sm font-semibold">
                    {turno.storyboard.titulo}
                  </span>
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {turno.storyboard.escenas}{" "}
                  {turno.storyboard.escenas === 1 ? "escena" : "escenas"} ·{" "}
                  {turno.storyboard.duracion} s · {turno.storyboard.formato}
                </span>
                <details className="text-xs">
                  <summary className="text-foreground/80 relative cursor-pointer rounded-sm leading-6 transition-colors after:absolute after:inset-x-0 after:-inset-y-3 after:content-[''] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                    Ver guion enviado
                  </summary>
                  <p className="text-muted-foreground mt-2 text-sm whitespace-pre-wrap">
                    {turno.inputText}
                  </p>
                </details>
              </div>
            ) : (
              <p className="text-sm whitespace-pre-wrap">{turno.inputText}</p>
            )}
          </div>
        ) : null}
      </div>

      {/* Respuesta del agente */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={estado.variante} size="sm">
            {activo ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="size-3 animate-spin motion-reduce:animate-none"
              />
            ) : null}
            {estado.texto}
          </Badge>
          {costoLabel(turno) ? (
            <Badge
              variant="secondary"
              size="sm"
              className="tabular-nums"
              title="Costo del turno en fal, convertido al TC FIX del día"
            >
              {costoLabel(turno)}
            </Badge>
          ) : null}
          {turno.needsRefresh ? (
            <Button size="sm" variant="outline" onClick={onRefrescar}>
              <RefreshCwIcon
                data-icon="inline-start"
                aria-hidden="true"
                className="size-3.5"
              />
              Actualizar
            </Button>
          ) : null}
        </div>

        {turno.needsRefresh ? (
          <Alert>
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>No pudimos seguir el progreso</AlertTitle>
            <AlertDescription>
              El agente sigue trabajando en fal; usa «Actualizar» para volver
              a leer su estado.
            </AlertDescription>
          </Alert>
        ) : null}

        {/* Progreso: actividades del agente */}
        {visibles.length > 0 ? (
          <Timeline
            value={visibles.filter((a) => a.status === "completed").length}
          >
            {visibles.map((actividad, index) => (
              <TimelineItem key={actividad.id} step={index + 1}>
                <TimelineTitle className="flex items-center gap-1.5 text-xs">
                  {actividad.status === "completed" ? (
                    <CircleCheckIcon
                      aria-hidden="true"
                      className="text-success size-3.5 shrink-0"
                    />
                  ) : (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="text-muted-foreground size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                    />
                  )}
                  {actividad.label}
                </TimelineTitle>
              </TimelineItem>
            ))}
          </Timeline>
        ) : activo && turno.status === "queued" ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Spinner className="size-3.5" aria-hidden="true" />
            Enviando al agente…
          </p>
        ) : null}

        {/* Texto del agente */}
        {turno.outputText ? (
          <div className="prose prose-sm dark:prose-invert max-w-none text-foreground [--tw-prose-body:var(--foreground)] [--tw-prose-bold:var(--foreground)] [--tw-prose-headings:var(--foreground)] [--tw-prose-quotes:var(--foreground)]">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                // Imágenes remotas jamás se cargan: el enlace basta.
                img: (props) => (
                  <a
                    href={typeof props.src === "string" ? props.src : "#"}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {props.alt ?? "Ver imagen"}
                  </a>
                ),
              }}
            >
              {turno.outputText}
            </ReactMarkdown>
          </div>
        ) : null}

        {/* Pregunta o aprobación pendiente */}
        {pendientes.map((pendiente) => (
          <TarjetaPendiente
            key={pendiente.id}
            pendiente={pendiente}
            onResponder={onResponder}
            onCancelar={onCancelar}
            ocupado={ocupado}
          />
        ))}

        {/* Fallo */}
        {turno.status === "failed" ? (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>No se pudo completar el turno</AlertTitle>
            <AlertDescription>
              {error?.message ?? "Ocurrió un error inesperado."} Escribe un
              mensaje nuevo para reintentar.
            </AlertDescription>
          </Alert>
        ) : null}
        {turno.status === "incomplete" ? (
          <Alert>
            <CircleDashedIcon aria-hidden="true" />
            <AlertTitle>El agente se detuvo sin terminar</AlertTitle>
            <AlertDescription>
              Lo que produjo queda arriba; escribe un mensaje nuevo para
              continuar donde se quedó.
            </AlertDescription>
          </Alert>
        ) : null}

        {/* Medios producidos */}
        {turno.artifacts.map((medio) => (
          <TarjetaMedio key={medio.id} medio={medio} />
        ))}
      </div>
    </article>
  )
}
