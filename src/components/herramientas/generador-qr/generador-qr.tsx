"use client"

/**
 * Generador QR (`/modulos/generador-qr`): un código QR versión 1 (21×21)
 * con una cadena aleatoria de 8 caracteres que se renueva cada segundo.
 * Debajo del QR se imprime la misma cadena que codifica.
 *
 * El QR y la cadena no se renderizan en SSR (dos cadenas aleatorias distintas
 * en servidor y cliente producirían un mismatch de hidratación): hasta estar
 * montado se muestra un Skeleton del mismo tamaño.
 */

import { useEffect, useState, useSyncExternalStore } from "react"

import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  QR_REFRESCO_MS,
  QR_ZONA_QUIETA,
  generarCadenaQr,
  matrizQr,
  rutaSvgQr,
} from "@/lib/generador-qr"

/** Lado del símbolo versión 1 (21×21 módulos). */
const LADO_MODULOS = 21

/** Lado total del SVG: símbolo + zona quieta en ambos lados (29×29). */
const LADO_SVG = LADO_MODULOS + QR_ZONA_QUIETA * 2

const suscribirNada = () => () => {}
const leerMontado = () => true
const leerMontadoServidor = () => false

/** Bandera «montado»: false en SSR/hidratación, true tras hidratar. */
function useMontado(): boolean {
  return useSyncExternalStore(
    suscribirNada,
    leerMontado,
    leerMontadoServidor
  )
}

export function GeneradorQr() {
  const montado = useMontado()
  const [cadena, setCadena] = useState(() => generarCadenaQr())

  useEffect(() => {
    if (!montado) return
    const renovar = () => {
      setCadena((anterior) => generarCadenaQr({ distintaDe: anterior }))
    }
    const intervalo = window.setInterval(renovar, QR_REFRESCO_MS)
    const alCambiarVisibilidad = () => {
      if (document.visibilityState === "visible") renovar()
    }
    document.addEventListener("visibilitychange", alCambiarVisibilidad)
    return () => {
      window.clearInterval(intervalo)
      document.removeEventListener("visibilitychange", alCambiarVisibilidad)
    }
  }, [montado])

  let ruta: string | null = null
  let fallo = false
  if (montado) {
    try {
      const qr = matrizQr(cadena)
      ruta = rutaSvgQr(qr.datos, qr.size, QR_ZONA_QUIETA)
    } catch {
      fallo = true
    }
  }

  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-4 py-2">
        {!montado ? (
          <>
            <Skeleton className="size-60 rounded-lg" aria-hidden="true" />
            <Skeleton className="h-7 w-36" aria-hidden="true" />
          </>
        ) : fallo || ruta === null ? (
          <p role="alert" className="text-destructive text-sm">
            No se pudo generar el código QR.
          </p>
        ) : (
          <>
            <svg
              role="img"
              aria-label={`Código QR con la cadena ${cadena}`}
              viewBox={`0 0 ${LADO_SVG} ${LADO_SVG}`}
              className="size-60 max-w-full shrink-0 rounded-lg"
              shapeRendering="crispEdges"
            >
              <rect width={LADO_SVG} height={LADO_SVG} fill="#fff" />
              <path d={ruta} fill="#000" />
            </svg>
            <p className="font-mono text-lg font-medium tracking-widest text-foreground">
              {cadena}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
