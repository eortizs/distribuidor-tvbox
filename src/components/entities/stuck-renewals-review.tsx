"use client"

/**
 * Renovaciones ATASCADAS (solo admin, arriba del listado de `/clientes`,
 * hermana de «Transferencias por revisar» y «Reembolsos»): órdenes cobradas
 * cuya renovación no llega a un estado terminal y que el detector ya avisó
 * por campana y WhatsApp — el limbo `paid` que antes solo se descubría
 * cuando el comprador reclamaba (caso real: compra colgada «en curso» en el
 * panel de licencias tras un 502).
 *
 * «Resolver» abre UN diálogo con las tres salidas, cada una explicada:
 *  - «Ya se renovó en el panel»: el servidor lee el vencimiento REAL de la
 *    licencia y solo cierra la orden como renovada si avanzó; si el panel
 *    sigue igual, lo dice y no toca nada (por eso la acción tarda unos
 *    segundos: la lectura del panel vive).
 *  - «Reintentar con clave nueva»: verifica lo mismo y lanza una compra
 *    nueva con otro identificador (el resultado llega por campana).
 *  - «Dar por fallida»: detiene los reintentos; la orden queda reembolsable
 *    (Reembolsos) y reintentable (Clientes).
 *
 * La sección se recarga con los eventos en tiempo real de órdenes y
 * desaparece sola cuando no hay nada que mostrar.
 */

import { Fragment, useCallback, useEffect, useState } from "react"
import {
  LoaderCircleIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { toast } from "sonner"

import { useRealtimeEvent } from "@/hooks/use-realtime"
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Separator } from "@/components/ui/separator"
import { formatFlujoDate } from "@/lib/flujotv"
import { formatMxn } from "@/lib/finanzas"
import { etiquetaMeses, idCorto } from "@/lib/renewal-stuck"
import {
  fetchStuckOrders,
  resolveStuckOrder,
  type AccionAtasco,
  type StuckOrder,
} from "./pago-api"

/** Etiqueta del botón principal según la salida elegida. */
const ETIQUETA_ACCION: Record<AccionAtasco, string> = {
  confirmar: "Verificar y cerrar",
  reintentar: "Reintentar con clave nueva",
  fallar: "Dar por fallida",
}

/** Aviso de espera: solo las dos primeras acciones leen el panel (≈20 s). */
const ESPERA_ACCION: Record<AccionAtasco, string | null> = {
  confirmar: "Verificando el vencimiento en el panel de FlujoTV…",
  reintentar: "Verificando el panel antes de generar la clave nueva…",
  fallar: null,
}

const SALIDAS: ReadonlyArray<{
  accion: AccionAtasco
  titulo: string
  descripcion: string
}> = [
  {
    accion: "confirmar",
    titulo: "Ya se renovó en el panel",
    descripcion:
      "Se comprueba el vencimiento en el panel y la orden se cierra como renovada. No compra nada.",
  },
  {
    accion: "reintentar",
    titulo: "Reintentar con clave nueva",
    descripcion:
      "Vuelve a comprar en el panel con otro identificador. Úsalo solo si verificaste que la renovación NO se aplicó: si la compra anterior se aplica después, el cliente sumaría un mes extra.",
  },
  {
    accion: "fallar",
    titulo: "Dar por fallida",
    descripcion:
      "Detiene los reintentos. La orden queda en Reembolsos y puedes reintentarla desde Clientes.",
  },
]

/** Momento legible de la orden: «9 dic, 20:59». */
function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat("es", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso))
}

export function StuckRenewalsReview() {
  const [orders, setOrders] = useState<StuckOrder[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [target, setTarget] = useState<StuckOrder | null>(null)
  const [accion, setAccion] = useState<AccionAtasco>("confirmar")
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    fetchStuckOrders()
      .then((data) => {
        setOrders(data)
        setError(null)
      })
      .catch((cause: unknown) => {
        setError(
          cause instanceof Error
            ? cause.message
            : "No se pudieron cargar las renovaciones atascadas."
        )
      })
  }, [])

  useEffect(() => {
    load()
  }, [load])

  /** Las órdenes cambian en otro dispositivo (u otra revisión): recargar. */
  useRealtimeEvent(["mp_order"], load)

  const run = useCallback(async () => {
    const order = target
    if (!order) return
    setBusy(true)
    try {
      const result = await resolveStuckOrder(order.id, accion)
      if (result.resultado === "renovada") {
        toast.success("Renovación confirmada", {
          description:
            result.nota ??
            `${order.user_name} vence el ${formatFlujoDate(result.vencimiento_verificado)} según el panel.`,
        })
      } else if (result.resultado === "en_curso") {
        toast.info("Reintento en curso", {
          description:
            "Se generó una clave nueva. El panel tarda unos minutos; te avisamos al terminar.",
        })
      } else {
        toast.success("Orden marcada como fallida", {
          description:
            "Puedes reembolsarla desde Reembolsos o reintentarla desde Clientes.",
        })
      }
      setTarget(null)
    } catch (cause: unknown) {
      // El diálogo sigue abierto: el motivo (p. ej. «el panel todavía
      // muestra el vencimiento anterior») orienta la siguiente salida.
      toast.error(
        cause instanceof Error
          ? cause.message
          : "No se pudo resolver la renovación."
      )
    } finally {
      setBusy(false)
      load()
    }
  }, [accion, load, target])

  // Mientras carga o sin nada que mostrar la sección no existe: cero ruido.
  if (orders === null && !error) return null

  if (error) {
    return (
      <Alert variant="destructive">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertTitle>No se pudieron cargar las renovaciones atascadas</AlertTitle>
        <AlertDescription>
          <p>{error}</p>
        </AlertDescription>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCwIcon aria-hidden="true" />
          Reintentar
        </Button>
      </Alert>
    )
  }

  const rows = orders ?? []
  if (rows.length === 0) return null

  // Solo mientras corre la acción: en la captura visual aparecía de inicio.
  const espera = busy && target ? ESPERA_ACCION[accion] : null

  return (
    <Card size="sm" className="gap-0 py-0">
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <h2 className="text-sm font-semibold tracking-tight">
          Renovaciones atascadas
        </h2>
        <Badge variant="warning-light" size="xs">
          {rows.length}
        </Badge>
      </div>
      <Separator />
      <ul className="flex flex-col">
        {rows.map((order, index) => (
          <li key={order.id} className="flex flex-col">
            {index > 0 ? <Separator /> : null}
            <div className="flex flex-col gap-2.5 px-4 py-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {order.user_name}
                  </p>
                  <p className="text-muted-foreground break-words text-sm">
                    {etiquetaMeses(order.months, order.bonus_months)} ·{" "}
                    {formatMxn(order.amount)} ·{" "}
                    {order.buyer_username ?? "sin comprador"} ·{" "}
                    {formatWhen(order.created_at)} · orden {idCorto(order.id)}
                  </p>
                </div>
              </div>
              <p className="text-muted-foreground break-words text-sm">
                {order.diagnostico}
                {order.otra_orden_renovada_id ? (
                  <>
                    {" "}
                    Otra orden ({idCorto(order.otra_orden_renovada_id)}) ya
                    renovó a este cliente después de este pago: si esta no se
                    aplicó, corresponde reembolso.
                  </>
                ) : null}
              </p>
              <div className="flex items-center justify-end">
                <Button
                  size="lg"
                  aria-label={`Resolver la renovación atascada de ${order.user_name}`}
                  onClick={() => {
                    setAccion("confirmar")
                    setTarget(order)
                  }}
                >
                  Resolver
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setTarget(null)
        }}
      >
        {/* En móvil el diálogo mide ~640 px: en pantallas bajas o en horizontal
            se cortaría sin alcance a los botones. Mismo límite que los sheets
            del repo: alto visible con scroll interno. */}
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Resolver la renovación de {target?.user_name}
            </DialogTitle>
            <DialogDescription>
              El pago quedó registrado, pero la renovación no se ha aplicado.{" "}
              {target?.diagnostico} Elige cómo continuar.
            </DialogDescription>
          </DialogHeader>

          <RadioGroup
            value={accion}
            onValueChange={(value) => setAccion(value as AccionAtasco)}
            aria-label="Cómo resolver la renovación"
          >
            <FieldGroup className="gap-0">
              {SALIDAS.map((salida, index) => (
                <Fragment key={salida.accion}>
                  {index > 0 ? <Separator /> : null}
                  <Field>
                    <FieldLabel className="w-full cursor-pointer justify-between gap-3 px-3 py-2.5">
                      <span className="flex min-w-0 items-start gap-2.5">
                        <FieldContent className="min-w-0">
                          <FieldTitle>{salida.titulo}</FieldTitle>
                          <FieldDescription>
                            {salida.descripcion}
                          </FieldDescription>
                        </FieldContent>
                      </span>
                      <RadioGroupItem
                        value={salida.accion}
                        disabled={busy}
                        className="mt-0.5"
                      />
                    </FieldLabel>
                  </Field>
                </Fragment>
              ))}
            </FieldGroup>
          </RadioGroup>

          {espera ? (
            <p
              className="text-muted-foreground flex items-center gap-2 text-xs"
              role="status"
              aria-live="polite"
            >
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin"
              />
              {espera}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              variant="outline"
              size="lg"
              disabled={busy}
              onClick={() => setTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              variant={accion === "fallar" ? "destructive" : "default"}
              size="lg"
              disabled={busy}
              onClick={() => void run()}
            >
              {busy ? (
                <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
              ) : null}
              {ETIQUETA_ACCION[accion]}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
