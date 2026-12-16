"use client"

import * as React from "react"
import { useSyncExternalStore } from "react"

import { RefreshCwIcon, WifiOffIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  QR_ZONA_QUIETA,
  matrizQr,
  rutaSvgQr,
} from "@/lib/generador-qr"
import { RELOJ_ROTACION_MS } from "@/lib/reloj-checador"

/*
 * Pantalla del QR del punto de acceso (tablet/monitor): pide un token cada
 * 30 s (el servidor reutiliza el emitido hace < 30 s) y lo pinta con la
 * MISMA matriz versión 1 del generador. SOLO el QR, sin ningún otro texto
 * (por orden del dueño). Sin render en SSR (patrón del generador: mismo
 * tamaño de Skeleton) y refetch al volver la pestaña. Errores honestos:
 * sin conexión, sesión expirada, punto inactivo — jamás un QR vencido
 * mostrado como válido.
 */

interface Emision {
  token: string
  emitidoAt: string
  expiraAt: string
  punto: { id: string; nombre: string; codigo: string }
}

const LADO_MODULOS = 21
const LADO_SVG = LADO_MODULOS + QR_ZONA_QUIETA * 2

const suscribirNada = () => () => {}
const leerMontado = () => true
const leerMontadoServidor = () => false

function useMontado(): boolean {
  return useSyncExternalStore(suscribirNada, leerMontado, leerMontadoServidor)
}

export function PantallaQrPunto({
  puntoId,
  nombre,
}: {
  puntoId: string
  nombre: string
}) {
  const montado = useMontado()
  const [emision, setEmision] = React.useState<Emision | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [cargando, setCargando] = React.useState(true)
  const [ultimoPedidoAt, setUltimoPedidoAt] = React.useState<number>(() => Date.now())
  const [ahora, setAhora] = React.useState(() => Date.now())

  const pedir = React.useCallback(async (): Promise<void> => {
    setUltimoPedidoAt(Date.now())
    try {
      const res = await fetch("/api/reloj-checador/qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ puntoId }),
        cache: "no-store",
      })
      const json = (await res.json()) as {
        ok: boolean
        data?: Emision
        error?: { code?: string; message?: string }
      }
      if (!res.ok || !json.ok || !json.data) {
        const code = json.error?.code
        setEmision(null)
        if (res.status === 401) {
          setError(
            "Sesión expirada. Abre de nuevo la pantalla desde el panel (Reloj checador → Mostrar QR)."
          )
        } else if (code === "punto_inactivo") {
          setError(
            "Este punto de acceso está inactivo. Actívalo en Reloj checador → Puntos de acceso."
          )
        } else if (res.status === 404) {
          setError("El punto de acceso ya no existe.")
        } else if (res.status === 429) {
          setError("Demasiadas peticiones seguidas. Espera unos segundos.")
        } else {
          setError("Sin conexión con el panel. Reintentando…")
        }
        return
      }
      setError(null)
      setEmision(json.data)
    } catch {
      setEmision(null)
      setError("Sin conexión con el panel. Reintentando…")
    } finally {
      setCargando(false)
    }
  }, [puntoId])

  // Primer pedido (en tarea programada: sin setState síncrono en el
  // efecto), refresco cada 30 s y al volver la pestaña.
  React.useEffect(() => {
    const primer = window.setTimeout(() => void pedir(), 0)
    const intervalo = window.setInterval(() => {
      if (document.visibilityState !== "visible") return
      void pedir()
    }, RELOJ_ROTACION_MS)
    const alCambiarVisibilidad = () => {
      if (document.visibilityState === "visible") void pedir()
    }
    document.addEventListener("visibilitychange", alCambiarVisibilidad)
    return () => {
      window.clearTimeout(primer)
      window.clearInterval(intervalo)
      document.removeEventListener("visibilitychange", alCambiarVisibilidad)
    }
  }, [pedir])

  // Reloj de la cuenta regresiva (1 s).
  React.useEffect(() => {
    const intervalo = window.setInterval(() => setAhora(Date.now()), 1_000)
    return () => window.clearInterval(intervalo)
  }, [])

  const vigente = emision !== null && Date.parse(emision.expiraAt) > ahora

  let ruta: string | null = null
  let falloQr = false
  if (montado && emision !== null && vigente) {
    try {
      const qr = matrizQr(emision.token)
      ruta = rutaSvgQr(qr.datos, qr.size, QR_ZONA_QUIETA)
    } catch {
      falloQr = true
    }
  }

  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-4 py-4">
        <div className="flex flex-col items-center gap-0.5">
          <p className="text-lg font-semibold tracking-tight">{nombre}</p>
          <p className="text-muted-foreground text-sm">
            Fotografía el código por WhatsApp al chat del agente para
            registrar tu acceso.
          </p>
        </div>

        {!montado || (cargando && emision === null) ? (
          <>
            <Skeleton className="size-72 rounded-lg" aria-hidden="true" />
            <Skeleton className="h-7 w-44" aria-hidden="true" />
          </>
        ) : error !== null ? (
          <div className="flex flex-col items-center gap-3 py-6">
            <WifiOffIcon className="text-muted-foreground size-8" aria-hidden="true" />
            <p role="alert" className="text-destructive max-w-xs text-center text-sm">
              {error}
            </p>
            <Button variant="outline" size="lg" onClick={() => void pedir()}>
              <RefreshCwIcon aria-hidden="true" />
              Reintentar
            </Button>
          </div>
        ) : emision === null || !vigente || falloQr || ruta === null ? (
          <div className="flex flex-col items-center gap-3 py-6">
            <Skeleton className="size-72 rounded-lg" aria-hidden="true" />
            <p role="alert" className="text-muted-foreground text-sm">
              {falloQr
                ? "No se pudo generar el código; reintentando…"
                : "Actualizando…"}
            </p>
          </div>
        ) : (
          <>
            <svg
              role="img"
              aria-label={`Código QR del punto de acceso ${nombre}`}
              viewBox={`0 0 ${LADO_SVG} ${LADO_SVG}`}
              className="size-72 max-w-full shrink-0 rounded-lg"
              shapeRendering="crispEdges"
            >
              <rect width={LADO_SVG} height={LADO_SVG} fill="#fff" />
              <path d={ruta} fill="#000" />
            </svg>
            <p className="font-mono text-lg font-medium tracking-widest text-foreground">
              {emision.token}
            </p>
            <p className="text-muted-foreground text-sm tabular-nums">
              Se renueva en {restante} s · vigente hasta{" "}
              {new Date(emision.expiraAt).toLocaleTimeString("es-MX", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
