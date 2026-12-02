"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { CircleCheckIcon, QrCodeIcon, TriangleAlertIcon } from "lucide-react"

import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/reui/frame"
import { Button } from "@/components/ui/button"
import {
  formatWhatsAppDisplay,
  pairingLinkMinutesLeft,
} from "@/lib/whatsapp-pairing-link"
import type { PublicPairing } from "@/server/whatsapp/pairing-public"

/*
 * Pantalla PÚBLICA del QR de vinculación de WhatsApp
 * (`/vincular-whatsapp/<token>`): el QR vivo con sondeo cada 5 s (Baileys
 * rota el código) y el cierre en «vinculado». El primer render trae el QR
 * desde el servidor; sin sesión y sin datos del panel.
 */

const POLL_MS = 5_000

type State = PublicPairing["state"] | "expired"

export function VincularWhatsappView(input: {
  token: string
  businessName: string
  agentNumber: string
  /** `expired` también cubre un enlace inválido o abierto en otro host. */
  initialState: State
  initialQr: string | null
  /** Minutos de vigencia calculados en el servidor (hidratación estable). */
  initialMinutesLeft: number
}) {
  const router = useRouter()
  const [state, setState] = useState<State>(input.initialState)
  const [qr, setQr] = useState(input.initialQr)
  const [minutesLeft, setMinutesLeft] = useState(input.initialMinutesLeft)

  useEffect(() => {
    if (input.initialState !== "waiting") return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const close = (next: "linked" | "revoked" | "expired") => {
      if (!active) return
      setQr(null)
      setState(next)
    }
    const poll = async () => {
      if (document.visibilityState === "visible") {
        try {
          const response = await fetch(`/api/whatsapp/vincular/${input.token}`, {
            cache: "no-store",
          })
          if (!active) return
          if (!response.ok) {
            // Venció, se revocó o se abrió fuera del host del negocio.
            close("expired")
            return
          }
          const payload = (await response.json()) as { data?: PublicPairing }
          const next = payload.data
          if (!next) throw new Error("pairing_payload_invalid")
          if (next.state === "linked" || next.state === "revoked") {
            close(next.state)
            return
          }
          if (next.dataUrl) setQr(next.dataUrl)
          setMinutesLeft(pairingLinkMinutesLeft(next.expiresAt))
        } catch {
          // Sondeo mejor esfuerzo: el siguiente ciclo reintenta.
        }
      }
      if (active) timer = setTimeout(() => void poll(), POLL_MS)
    }
    timer = setTimeout(() => void poll(), POLL_MS)
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [input.token, input.initialState])

  const number = formatWhatsAppDisplay(input.agentNumber)
  const headline =
    state === "linked"
      ? "¡WhatsApp vinculado!"
      : state === "revoked"
        ? "La sesión se revocó"
        : state === "expired"
          ? "El enlace ya no está vigente"
          : `Vincular el WhatsApp de ${input.businessName}`

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-8">
      <Frame>
        <FramePanel>
          <FrameHeader>
            <FrameTitle className="flex items-center gap-2 text-lg">
              {state === "linked" ? (
                <CircleCheckIcon className="text-success size-5" aria-hidden="true" />
              ) : state === "waiting" ? (
                <QrCodeIcon className="text-primary size-5" aria-hidden="true" />
              ) : (
                <TriangleAlertIcon className="text-destructive size-5" aria-hidden="true" />
              )}
              {headline}
            </FrameTitle>
            <FrameDescription>
              {state === "waiting"
                ? `Escanea este código con el teléfono del número ${number}, el WhatsApp de tu negocio.`
                : state === "linked"
                  ? `${input.businessName} ya avisa y cobra por WhatsApp. Puedes cerrar esta ventana.`
                  : state === "revoked"
                    ? "El teléfono desvinculó este dispositivo antes de terminar. Genera un enlace nuevo desde Módulos → WhatsApp en tu panel."
                    : "Los enlaces de vinculación duran 10 minutos y solo funcionan en el dominio de tu negocio. Genera uno nuevo desde Módulos → WhatsApp en tu panel."}
            </FrameDescription>
          </FrameHeader>

          {state === "waiting" ? (
            <div className="flex flex-col items-center gap-4">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qr}
                  alt="Código QR de vinculación de WhatsApp"
                  className="size-64 rounded-lg border bg-white p-2 sm:size-80"
                />
              ) : (
                <div
                  className="text-muted-foreground flex size-64 items-center justify-center text-sm sm:size-80"
                  role="status"
                >
                  Generando código…
                </div>
              )}
              <ol className="text-muted-foreground flex flex-col gap-1.5 self-stretch text-sm">
                <li className="flex gap-2">
                  <span className="text-foreground font-semibold">1.</span>
                  Abre WhatsApp en ese teléfono.
                </li>
                <li className="flex gap-2">
                  <span className="text-foreground font-semibold">2.</span>
                  Ajustes → Dispositivos vinculados.
                </li>
                <li className="flex gap-2">
                  <span className="text-foreground font-semibold">3.</span>
                  «Vincular un dispositivo» y apunta la cámara al código.
                </li>
              </ol>
              {/* Renglón de estado en texto (no Badge): la píldora de una sola
                  línea desbordaba la tarjeta en 390 px. */}
              <p className="text-muted-foreground text-center text-sm" role="status">
                Esperando escaneo · el código se renueva solo · enlace vigente{" "}
                {minutesLeft} min
              </p>
            </div>
          ) : (
            <Button onClick={() => router.push("/")}>Ir a mi panel</Button>
          )}
        </FramePanel>
      </Frame>
    </div>
  )
}
