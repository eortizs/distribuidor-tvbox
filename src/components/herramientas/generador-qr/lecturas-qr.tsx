"use client"

import * as React from "react"

import { QrCodeIcon } from "lucide-react"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { useRealtimeEvent } from "@/hooks/use-realtime"
import { telefonoVisible, type LecturaQr } from "@/lib/lector-qr"

/**
 * Lista «Lecturas recientes» del módulo Generador QR (solo propietario):
 * cada lectura registrada por el lector de QR por WhatsApp, en vivo. El
 * snapshot llega por RSC y se ADOPTA en render cuando el servidor entrega
 * uno nuevo (el refresh de realtime del provider trae la lista actualizada);
 * un no-propietario nunca recibe este componente.
 */

const FECHA_HORA_QR_FMT = new Intl.DateTimeFormat("es-MX", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Mexico_City",
})

function fechaHora(iso: string): string {
  const fecha = new Date(iso)
  return Number.isNaN(fecha.getTime()) ? "—" : FECHA_HORA_QR_FMT.format(fecha)
}

export function LecturasQr({
  inicial,
  cargaFallida,
}: {
  /** Últimas lecturas servidas por la RSC; null si el fetch falló. */
  inicial: LecturaQr[] | null
  /** El fetch server-side falló: estado degradado sin tumbar la página. */
  cargaFallida: boolean
}) {
  const [servidor, setServidor] = React.useState(inicial)
  const [lecturas, setLecturas] = React.useState<LecturaQr[] | null>(inicial)
  const [fallo, setFallo] = React.useState(cargaFallida)

  // Adopción del snapshot RSC en render (sin setState en effects): cada
  // refresh de realtime pasa una prop nueva y la lista queda al día.
  if (servidor !== inicial) {
    setServidor(inicial)
    setLecturas(inicial)
    setFallo(cargaFallida)
  }

  // El aviso realtime `qr_lecturas` hace que el provider refresque la RSC;
  // aquí solo se declara la suscripción (el snapshot adoptado pinta la lista).
  const alEventoQr = React.useCallback(() => undefined, [])
  useRealtimeEvent(["qr_lecturas"], alEventoQr)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Lecturas recientes</CardTitle>
        <CardDescription>
          Cada foto del código QR enviada por WhatsApp por un usuario
          registrado quedó registrada aquí.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {fallo ? (
          <p role="alert" className="text-destructive text-sm">
            No se pudieron cargar las lecturas. Recarga la página para
            intentarlo de nuevo.
          </p>
        ) : lecturas === null ? (
          <p className="text-muted-foreground text-sm">
            Cargando lecturas…
          </p>
        ) : lecturas.length === 0 ? (
          <Empty className="p-4">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <QrCodeIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>Sin lecturas todavía</EmptyTitle>
              <EmptyDescription>
                Cuando un usuario registrado envíe la foto del QR por
                WhatsApp, la lectura aparecerá aquí.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="flex flex-col divide-y">
            {lecturas.map((lectura) => (
              <li
                key={lectura.id}
                className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium break-words">
                    {lectura.nombre}
                  </span>
                  <time
                    dateTime={lectura.createdAt}
                    className="text-muted-foreground shrink-0 text-xs"
                  >
                    {fechaHora(lectura.createdAt)}
                  </time>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground text-sm">
                    {telefonoVisible(lectura.phone)}
                  </span>
                  <code className="font-mono text-sm font-medium tracking-widest">
                    {lectura.codigo}
                  </code>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
