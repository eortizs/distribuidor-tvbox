"use client"

import { useState } from "react"
import { HelpCircleIcon, ShieldCheckIcon } from "lucide-react"

import type { PendienteResumen } from "@/lib/videos"
import type { AgentAnswer } from "@fal-ai/client"

import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Checkbox } from "@/components/ui/checkbox"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"

interface TarjetaPendienteProps {
  pendiente: PendienteResumen
  /** Envía la respuesta; devuelve true si el servidor la aceptó. */
  onResponder: (
    inputRequestId: string,
    answer: AgentAnswer
  ) => Promise<boolean>
  onCancelar: () => void
  ocupado: boolean
}

/** Vencida: no se puede responder; el compositor queda habilitado. */
function vencida(pendiente: PendienteResumen): boolean {
  if (!pendiente.expires_at) return false
  return new Date(pendiente.expires_at).getTime() < Date.now()
}

/**
 * Tarjeta de pregunta (aclaración) o aprobación del agente. Aclaración: por
 * pregunta, una opción (o varias si `multiple`) + texto si `allow_text`.
 * Aprobación: Aprobar (primario) / Rechazar. «Cancelar turno» siempre
 * disponible.
 */
export function TarjetaPendiente({
  pendiente,
  onResponder,
  onCancelar,
  ocupado,
}: TarjetaPendienteProps) {
  const [selecciones, setSelecciones] = useState<Record<string, string[]>>({})
  const [textos, setTextos] = useState<Record<string, string>>({})
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const esAprobacion = pendiente.kind === "approval"
  const expiro = vencida(pendiente)

  function seleccionDe(preguntaId: string): string[] {
    return selecciones[preguntaId] ?? []
  }

  function marcar(preguntaId: string, multiple: boolean, opcionId: string, checked: boolean) {
    setSelecciones((current) => {
      const previa = current[preguntaId] ?? []
      return {
        ...current,
        [preguntaId]: multiple
          ? checked
            ? [...previa, opcionId]
            : previa.filter((id) => id !== opcionId)
          : checked
            ? [opcionId]
            : [],
      }
    })
  }

  async function enviarDecision(decision: "approve" | "reject") {
    if (enviando || ocupado) return
    setEnviando(true)
    setError(null)
    const ok = await onResponder(pendiente.id, {
      kind: "approval",
      decision,
    })
    setEnviando(false)
    if (!ok) setError("No se pudo enviar la respuesta; intenta de nuevo.")
  }

  async function enviarRespuestas() {
    if (enviando || ocupado) return
    const sinResponder = pendiente.questions.some(
      (q) => (selecciones[q.id] ?? []).length === 0
    )
    if (sinResponder) {
      setError("Selecciona una opción en cada pregunta.")
      return
    }
    setEnviando(true)
    setError(null)
    const ok = await onResponder(pendiente.id, {
      kind: "answers",
      answers: pendiente.questions.map((q) => {
        const texto = (textos[q.id] ?? "").trim()
        return {
          question_id: q.id,
          selected_option_ids: selecciones[q.id] ?? [],
          ...(texto ? { text: texto } : {}),
        }
      }),
    })
    setEnviando(false)
    if (!ok) setError("No se pudo enviar la respuesta; intenta de nuevo.")
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-background p-4">
      <div className="flex items-start gap-2">
        {esAprobacion ? (
          <ShieldCheckIcon
            aria-hidden="true"
            className="text-primary mt-0.5 size-5 shrink-0"
          />
        ) : (
          <HelpCircleIcon
            aria-hidden="true"
            className="text-primary mt-0.5 size-5 shrink-0"
          />
        )}
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-sm font-medium">
            {esAprobacion
              ? "El agente pide tu confirmación"
              : "El agente te hace una pregunta"}
          </p>
          <p className="text-muted-foreground text-sm whitespace-pre-wrap">
            {pendiente.prompt}
          </p>
        </div>
      </div>

      {expiro ? (
        <p className="text-muted-foreground text-xs">
          Esta solicitud venció: envía un mensaje nuevo para continuar.
        </p>
      ) : !esAprobacion
        ? pendiente.questions.map((pregunta) => (
            <div key={pregunta.id} className="flex flex-col gap-2">
              <p className="text-sm font-medium">{pregunta.text}</p>
              {pregunta.multiple ? (
                <div className="flex flex-col gap-2" role="group" aria-label={pregunta.text}>
                  {pregunta.options.map((option) => (
                    <Label
                      key={option.id}
                      className="hover:bg-muted/50 flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 font-normal"
                      htmlFor={`pendiente-${pregunta.id}-${option.id}`}
                    >
                      <Checkbox
                        checked={seleccionDe(pregunta.id).includes(option.id)}
                        onCheckedChange={(checked) =>
                          marcar(pregunta.id, true, option.id, checked === true)
                        }
                        className="mt-0.5"
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium">{option.label}</span>
                        {option.description ? (
                          <span className="text-muted-foreground text-sm font-normal">
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                    </Label>
                  ))}
                </div>
              ) : (
                <RadioGroup
                  value={seleccionDe(pregunta.id)[0] ?? ""}
                  onValueChange={(value) =>
                    setSelecciones((current) => ({
                      ...current,
                      [pregunta.id]:
                        typeof value === "string" && value ? [value] : [],
                    }))
                  }
                  className="flex-col gap-2"
                  aria-label={pregunta.text}
                >
                  {pregunta.options.map((option) => (
                    <Label
                      key={option.id}
                      className="hover:bg-muted/50 flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 font-normal"
                      htmlFor={`pendiente-${pregunta.id}-${option.id}`}
                    >
                      <RadioGroupItem
                        value={option.id}
                        id={`pendiente-${pregunta.id}-${option.id}`}
                        className="mt-0.5"
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium">{option.label}</span>
                        {option.description ? (
                          <span className="text-muted-foreground text-sm font-normal">
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                    </Label>
                  ))}
                </RadioGroup>
              )}
              {pregunta.allow_text ? (
                <Textarea
                  value={textos[pregunta.id] ?? ""}
                  onChange={(event) =>
                    setTextos((current) => ({
                      ...current,
                      [pregunta.id]: event.target.value,
                    }))
                  }
                  placeholder="Escribe un detalle adicional (opcional)…"
                  rows={2}
                  maxLength={4000}
                  aria-label={`Texto adicional para «${pregunta.text}»`}
                />
              ) : null}
            </div>
          ))
        : null}

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {expiro ? null : esAprobacion ? (
          <>
            <Button
              size="sm"
              disabled={enviando || ocupado}
              onClick={() => void enviarDecision("approve")}
            >
              {enviando ? <Spinner className="size-3.5" /> : null}
              Aprobar
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={enviando || ocupado}
              onClick={() => void enviarDecision("reject")}
            >
              Rechazar
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            disabled={
              enviando ||
              ocupado ||
              pendiente.questions.some((q) => (selecciones[q.id] ?? []).length === 0)
            }
            onClick={() => void enviarRespuestas()}
          >
            {enviando ? <Spinner className="size-3.5" /> : null}
            Enviar respuesta
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground ms-auto"
          disabled={ocupado}
          onClick={onCancelar}
        >
          Cancelar turno
        </Button>
      </div>
    </div>
  )
}
