"use client"

import {UserRole, isOwnerRole, isBranchRole } from "@/server/auth/types"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  MonitorSmartphoneIcon,
  QrCodeIcon,
  RefreshCwIcon,
  RotateCcwIcon,
} from "lucide-react"
import { useTable, type ColumnDef } from "@tanstack/react-table"
import { toast } from "sonner"

import { Badge } from "@/components/reui/badge"
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
  type DataGridFeatures,
} from "@/components/reui/data-grid/data-grid"
import { DataGridColumnHeader } from "@/components/reui/data-grid/data-grid-column-header"
import { DataGridScrollArea } from "@/components/reui/data-grid/data-grid-scroll-area"
import { DataGridTable } from "@/components/reui/data-grid/data-grid-table"
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/reui/alert"
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/reui/frame"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type {
  WhatsAppContactRow,
  WhatsAppLogRow,
  WhatsAppOptOutRow,
  WhatsAppOutboxRow,
} from "@/server/whatsapp/service"
import type { UbicacionRegistro } from "@/lib/wa-ubicacion"
import type { LoyaltyMember } from "@/server/lealtad/repository"
import type { WhatsAppStatusInfo } from "@/server/whatsapp/gateway"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

/*
 * Módulo admin del canal WhatsApp: estado del gateway, vinculación del
 * número del agente (QR o código de 8 dígitos), números registrados, cola
 * de salida con reintentos y bitácora de mensajes. Los datos iniciales
 * llegan servidos por la RSC; después se refrescan por sondeo ligero
 * (el bus SSE no tiene kind propio para WhatsApp: el volumen no lo amerita).
 */

interface RegisteredNumber {
  id: string
  username: string
  role: UserRole
  phone: string
}

const TZ = "America/Mexico_City"

const fechaHoraFmt = new Intl.DateTimeFormat("es-MX", {
  timeZone: TZ,
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
})

function fmt(value: string | null): string {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "—" : fechaHoraFmt.format(date)
}

const STATUS_META: Record<
  WhatsAppStatusInfo["status"],
  { label: string; variant: "success-light" | "info-light" | "warning-light" | "destructive-light" | "secondary" }
> = {
  open: { label: "Conectado", variant: "success-light" },
  connecting: { label: "Conectando…", variant: "info-light" },
  close: { label: "Desconectado", variant: "warning-light" },
  revoked: { label: "Sesión revocada", variant: "destructive-light" },
  disabled: { label: "Deshabilitado", variant: "secondary" },
}

const OUTBOX_STATUS_META: Record<
  WhatsAppOutboxRow["status"],
  { label: string; variant: "info-light" | "warning-light" | "success-light" | "destructive-light" }
> = {
  pending: { label: "Pendiente", variant: "info-light" },
  sending: { label: "Enviando", variant: "warning-light" },
  sent: { label: "Enviado", variant: "success-light" },
  failed: { label: "Fallido", variant: "destructive-light" },
}

const LEALTAD_STATUS_META: Record<
  LoyaltyMember["status"],
  { label: string; variant: "info-light" | "success-light" | "destructive-light" | "secondary" }
> = {
  invited: { label: "Invitado", variant: "info-light" },
  active: { label: "Activo", variant: "success-light" },
  declined: { label: "Rechazó", variant: "destructive-light" },
  unsubscribed: { label: "De baja", variant: "secondary" },
}

export function WhatsAppView({
  initialStatus,
  agentNumber,
  llmConfigured,
  variant = "legacy",
  initialOutbox,
  initialLog,
  registered,
  initialContacts,
  initialOptOuts,
  initialMembers,
  initialLocations,
}: {
  initialStatus: WhatsAppStatusInfo
  /** Número del canal (solo admin); null si el módulo está sin config. */
  agentNumber: string | null
  llmConfigured: boolean
  /** legacy = panel TVBox (agente IA); business = WhatsApp del negocio. */
  variant?: "legacy" | "business"
  initialOutbox: WhatsAppOutboxRow[]
  initialLog: WhatsAppLogRow[]
  registered: RegisteredNumber[]
  initialContacts: WhatsAppContactRow[]
  /** Números dados de baja con CANCELAR (dejan de recibir la cola de salida). */
  initialOptOuts: WhatsAppOptOutRow[]
  /** Miembros del Plan de Lealtad (solo lectura). */
  initialMembers: LoyaltyMember[]
  /** Últimas ubicaciones enviadas por usuarios registrados. */
  initialLocations: UbicacionRegistro[]
}) {
  const isBusiness = variant === "business"
  const [status, setStatus] = useState(initialStatus)
  const [outbox, setOutbox] = useState(initialOutbox)
  const [log, setLog] = useState(initialLog)
  const [contacts, setContacts] = useState(initialContacts)
  const [optOuts, setOptOuts] = useState(initialOptOuts)
  const [members, setMembers] = useState(initialMembers)
  const [locations, setLocations] = useState(initialLocations)
  const [reactivarObjetivo, setReactivarObjetivo] =
    useState<WhatsAppOptOutRow | null>(null)
  const [reactivando, setReactivando] = useState(false)
  const [qr, setQr] = useState<string | null>(null)
  const [pairingCode, setPairingCode] = useState<string | null>(null)
  const [pairingBusy, setPairingBusy] = useState<"qr" | "code" | "link" | null>(null)
  const [copied, setCopied] = useState(false)
  /** Enlace público del QR (ruta relativa: el origen es el host del tenant). */
  const [pairingLink, setPairingLink] = useState<{ path: string; expiresInSeconds: number } | null>(
    null
  )
  const [linkCopied, setLinkCopied] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  /** Último estado conocido para anunciar la conexión solo al cambiar. */
  const statusRef = useRef<WhatsAppStatusInfo["status"]>(initialStatus.status)

  const fetchData = useCallback(async () => {
    setRefreshing(true)
    try {
      const [
        statusRes,
        outboxRes,
        logRes,
        contactsRes,
        optOutsRes,
        membersRes,
        locationsRes,
      ] = await Promise.all([
        fetch("/api/whatsapp/status", { cache: "no-store" }),
        fetch("/api/whatsapp/outbox", { cache: "no-store" }),
        fetch("/api/whatsapp/log?limit=50", { cache: "no-store" }),
        fetch("/api/whatsapp/contacts", { cache: "no-store" }),
        fetch("/api/whatsapp/opt-outs", { cache: "no-store" }),
        fetch("/api/lealtad/miembros", { cache: "no-store" }),
        fetch("/api/whatsapp/ubicaciones", { cache: "no-store" }),
      ])
      if (statusRes.ok) {
        const payload = (await statusRes.json()) as { data?: WhatsAppStatusInfo }
        if (payload.data) {
          if (payload.data.status === "open" && statusRef.current !== "open") {
            toast.success("WhatsApp conectado")
            setQr(null)
            setPairingCode(null)
            setPairingLink(null)
          }
          statusRef.current = payload.data.status
          setStatus(payload.data)
        }
      }
      if (outboxRes.ok) {
        const payload = (await outboxRes.json()) as { data?: { items?: WhatsAppOutboxRow[] } }
        if (payload.data?.items) setOutbox(payload.data.items)
      }
      if (logRes.ok) {
        const payload = (await logRes.json()) as { data?: { items?: WhatsAppLogRow[] } }
        if (payload.data?.items) setLog(payload.data.items)
      }
      if (contactsRes.ok) {
        const payload = (await contactsRes.json()) as {
          data?: { items?: WhatsAppContactRow[] }
        }
        if (payload.data?.items) setContacts(payload.data.items)
      }
      if (optOutsRes.ok) {
        const payload = (await optOutsRes.json()) as {
          data?: { items?: WhatsAppOptOutRow[] }
        }
        if (payload.data?.items) setOptOuts(payload.data.items)
      }
      if (membersRes.ok) {
        const payload = (await membersRes.json()) as {
          data?: { items?: LoyaltyMember[] }
        }
        if (payload.data?.items) setMembers(payload.data.items)
      }
      if (locationsRes.ok) {
        const payload = (await locationsRes.json()) as {
          data?: { items?: UbicacionRegistro[] }
        }
        if (payload.data?.items) setLocations(payload.data.items)
      }
    } catch {
      // Sondeo mejor esfuerzo: la vista reintenta en el siguiente ciclo.
    } finally {
      setRefreshing(false)
    }
  }, [])

  // Sondeo ligero mientras la pestaña está visible; se pausa en segundo plano.
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void fetchData()
    }, 15_000)
    return () => clearInterval(interval)
  }, [fetchData])

  // Durante vinculación, sondeo más rápido: estado, cola y el propio QR
  // (Baileys rota el string cada ~20 s; sin refresco, la imagen caduca).
  useEffect(() => {
    if (status.status !== "connecting" || !qr) return
    const interval = setInterval(async () => {
      try {
        const response = await fetch("/api/whatsapp/qr", { cache: "no-store" })
        const payload = (await response.json()) as {
          data?: { dataUrl?: string }
        }
        if (response.ok && payload.data?.dataUrl) setQr(payload.data.dataUrl)
      } catch {
        // El siguiente ciclo reintenta; el QR vigente sigue en el servidor.
      }
    }, 5_000)
    return () => clearInterval(interval)
  }, [status.status, qr])

  const showQr = async () => {
    setPairingBusy("qr")
    try {
      const response = await fetch("/api/whatsapp/qr", { cache: "no-store" })
      const payload = (await response.json()) as {
        ok?: boolean
        data?: { dataUrl?: string }
        error?: { message?: string }
      }
      if (response.ok && payload.data?.dataUrl) {
        setQr(payload.data.dataUrl)
        // El servidor acaba de arrancar el socket si no existía (primer
        // vínculo de un negocio): el estado pasa a «connecting» y sin
        // refrescarlo aquí el sondeo rápido del QR (cada 5 s) no arrancaría
        // hasta el siguiente ciclo de 15 s — con un QR ya vencido en pantalla.
        void fetchData()
      } else {
        toast.error(payload.error?.message ?? "No hay QR disponible.")
      }
    } catch {
      toast.error("No se pudo pedir el QR.")
    } finally {
      setPairingBusy(null)
    }
  }

  const requestCode = async () => {
    setPairingBusy("code")
    try {
      const response = await fetch("/api/whatsapp/pairing", { method: "POST" })
      const payload = (await response.json()) as {
        ok?: boolean
        data?: { code?: string }
        error?: { message?: string }
      }
      if (response.ok && payload.data?.code) {
        setPairingCode(payload.data.code)
        setQr(null)
      } else {
        toast.error(payload.error?.message ?? "No se pudo generar el código.")
      }
    } catch {
      toast.error("No se pudo generar el código.")
    } finally {
      setPairingBusy(null)
    }
  }

  /**
   * Enlace PÚBLICO del QR (10 minutos, un vivo por tenant): para quien solo
   * tiene a mano el teléfono con el WhatsApp del negocio — no puede escanear
   * su propia pantalla y WhatsApp Business no ofrece el código. Se abre en
   * cualquier otro dispositivo, sin sesión; solo sirve el QR en este host.
   */
  const openPairingLink = async () => {
    setPairingBusy("link")
    try {
      const response = await fetch("/api/whatsapp/qr-link", { method: "POST" })
      const payload = (await response.json()) as {
        ok?: boolean
        data?: { path?: string; expiresInSeconds?: number }
        error?: { message?: string }
      }
      if (response.ok && payload.data?.path) {
        setPairingLink({
          path: payload.data.path,
          expiresInSeconds: payload.data.expiresInSeconds ?? 600,
        })
        setLinkCopied(false)
      } else {
        toast.error(payload.error?.message ?? "No se pudo generar el enlace del QR.")
      }
    } catch {
      toast.error("No se pudo generar el enlace del QR.")
    } finally {
      setPairingBusy(null)
    }
  }

  const copyPairingLink = async () => {
    if (!pairingLink) return
    try {
      // URL absoluta para pegar en otro dispositivo: el origen es el del
      // propio host del tenant (jamás uno armado en el servidor).
      await navigator.clipboard.writeText(
        new URL(pairingLink.path, window.location.origin).href
      )
      setLinkCopied(true)
    } catch {
      toast.error("No se pudo copiar el enlace.")
    }
  }

  const resetSession = async () => {
    setPairingBusy("qr")
    try {
      const response = await fetch("/api/whatsapp/reset", { method: "POST" })
      const payload = (await response.json()) as { error?: { message?: string } }
      if (response.ok) {
        toast.success("Sesión eliminada; genera un QR para vincular de nuevo.")
        await fetchData()
      } else {
        toast.error(payload.error?.message ?? "No se pudo reestablecer la sesión.")
      }
    } catch {
      toast.error("No se pudo reestablecer la sesión.")
    } finally {
      setPairingBusy(null)
    }
  }

  const retryItem = useCallback(
    async (id: string) => {
      try {
        const response = await fetch(`/api/whatsapp/outbox/${id}/retry`, {
          method: "POST",
        })
        const payload = (await response.json()) as { error?: { message?: string } }
        if (response.ok) {
          toast.success("Envío reencolado.")
          await fetchData()
        } else {
          toast.error(payload.error?.message ?? "No se pudo reencolar.")
        }
      } catch {
        toast.error("No se pudo reencolar el envío.")
      }
    },
    [fetchData]
  )

  const reactivarOptOut = useCallback(
    async (phone: string) => {
      setReactivando(true)
      try {
        const response = await fetch("/api/whatsapp/opt-outs/reactivar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone }),
        })
        const payload = (await response.json()) as { error?: { message?: string } }
        if (response.ok) {
          toast.success("Mensajes reactivados para ese número.")
          setReactivarObjetivo(null)
          await fetchData()
        } else {
          toast.error(payload.error?.message ?? "No se pudo reactivar el número.")
        }
      } catch {
        toast.error("No se pudo reactivar el número.")
      } finally {
        setReactivando(false)
      }
    },
    [fetchData]
  )

  const copyCode = async () => {
    if (!pairingCode) return
    try {
      await navigator.clipboard.writeText(pairingCode)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error("No se pudo copiar el código.")
    }
  }

  const outboxColumns = useMemo<
    ColumnDef<DataGridFeatures, WhatsAppOutboxRow>[]
  >(
    () => [
      {
        accessorKey: "createdAt",
        id: "createdAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Creado" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {fmt(row.original.createdAt)}
          </span>
        ),
        size: 120,
      },
      {
        accessorKey: "username",
        id: "username",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Usuario" />
        ),
        cell: ({ row }) => (
          <span className="text-foreground text-xs font-medium">
            {row.original.username ?? "—"}
          </span>
        ),
        size: 200,
      },
      {
        accessorKey: "phone",
        id: "phone",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="WhatsApp" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {row.original.phone}
          </span>
        ),
        size: 140,
      },
      {
        accessorKey: "title",
        id: "title",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Mensaje" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground line-clamp-1 max-w-[220px] text-xs">
            {row.original.title}
          </span>
        ),
        size: 220,
      },
      {
        accessorKey: "status",
        id: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Estado" />
        ),
        cell: ({ row }) => {
          const meta = OUTBOX_STATUS_META[row.original.status]
          return (
            <Badge variant={meta.variant} size="sm">
              {meta.label}
            </Badge>
          )
        },
        size: 110,
      },
      {
        accessorKey: "attempts",
        id: "attempts",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Intentos" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {row.original.attempts}
          </span>
        ),
        size: 80,
      },
      {
        accessorKey: "lastError",
        id: "lastError",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Error" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground line-clamp-1 max-w-[180px] text-xs">
            {row.original.lastError ?? "—"}
          </span>
        ),
        size: 180,
      },
      {
        id: "actions",
        header: () => null,
        cell: ({ row }) =>
          row.original.status === "failed" || row.original.status === "sending" ? (
            <Button
              variant="ghost"
              size="sm"
              className="relative after:content-[''] after:absolute after:-inset-2"
              onClick={() => void retryItem(row.original.id)}
              aria-label="Reintentar envío"
            >
              <RotateCcwIcon className="size-4" aria-hidden="true" />
            </Button>
          ) : null,
        size: 60,
      },
    ],
    [retryItem]
  )

  const logColumns = useMemo<
    ColumnDef<DataGridFeatures, WhatsAppLogRow>[]
  >(
    () => [
      {
        accessorKey: "createdAt",
        id: "createdAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Hora" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {fmt(row.original.createdAt)}
          </span>
        ),
        size: 120,
      },
      {
        accessorKey: "direction",
        id: "direction",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Vía" />
        ),
        cell: ({ row }) => (
          <Badge
            variant={row.original.direction === "in" ? "info-light" : "secondary"}
            size="sm"
          >
            {row.original.direction === "in" ? "Entrante" : "Saliente"}
          </Badge>
        ),
        size: 100,
      },
      {
        accessorKey: "username",
        id: "username",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Usuario" />
        ),
        cell: ({ row }) => (
          <span className="text-foreground text-xs font-medium">
            {row.original.username ?? "—"}
          </span>
        ),
        size: 180,
      },
      {
        accessorKey: "text",
        id: "text",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Mensaje" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground line-clamp-2 max-w-[420px] whitespace-pre-wrap text-xs">
            {row.original.text}
          </span>
        ),
        size: 420,
      },
    ],
    []
  )

  // Un negocio con número declarado pero sin socket vive en `disabled`:
  // «Deshabilitado» leía como apagado — lo pendiente es vincular.
  const statusMeta =
    isBusiness && status.configured && status.status === "disabled"
      ? { label: "Sin vincular", variant: "warning-light" as const }
      : STATUS_META[status.status]
  // Con la sesión revocada solo procede «Reestablecer sesión» (borra la
  // carpeta inválida): QR y código no arrancan una sesión revocada.
  const canPair =
    status.configured && status.status !== "open" && status.status !== "revoked"

  const contactColumns = useMemo<
    ColumnDef<DataGridFeatures, WhatsAppContactRow>[]
  >(
    () => [
      {
        accessorKey: "pushName",
        id: "pushName",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Nombre" />
        ),
        cell: ({ row }) =>
          row.original.pushName ? (
            <span className="text-foreground text-xs font-medium">
              {row.original.pushName}
            </span>
          ) : (
            <span className="text-muted-foreground text-xs">Sin nombre</span>
          ),
        size: 220,
      },
      {
        accessorKey: "phone",
        id: "phone",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="WhatsApp" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            +{row.original.phone}
          </span>
        ),
        size: 150,
      },
      {
        accessorKey: "firstSeenAt",
        id: "firstSeenAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Primer contacto" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {fmt(row.original.firstSeenAt)}
          </span>
        ),
        size: 130,
      },
      {
        accessorKey: "lastSeenAt",
        id: "lastSeenAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Último contacto" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {fmt(row.original.lastSeenAt)}
          </span>
        ),
        size: 130,
      },
      {
        accessorKey: "inboundCount",
        id: "inboundCount",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Mensajes" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {row.original.inboundCount}
          </span>
        ),
        size: 100,
      },
    ],
    []
  )

  const locationColumns = useMemo<
    ColumnDef<DataGridFeatures, UbicacionRegistro>[]
  >(
    () => [
      {
        accessorKey: "username",
        id: "username",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Usuario" />
        ),
        cell: ({ row }) => (
          <span className="text-foreground text-xs font-medium">
            {row.original.username ?? row.original.pushName ?? "—"}
          </span>
        ),
        size: 180,
      },
      {
        accessorKey: "phone",
        id: "phone",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Teléfono" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            +{row.original.phone}
          </span>
        ),
        size: 140,
      },
      {
        accessorKey: "enVivo",
        id: "enVivo",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Tipo" />
        ),
        cell: ({ row }) => (
          <Badge
            variant={row.original.enVivo ? "info-light" : "secondary"}
            size="sm"
          >
            {row.original.enVivo ? "En vivo" : "Fija"}
          </Badge>
        ),
        size: 90,
      },
      {
        id: "ubicacion",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Ubicación" />
        ),
        cell: ({ row }) => {
          const etiqueta = [row.original.nombre, row.original.direccion]
            .filter(
              (parte): parte is string =>
                typeof parte === "string" && parte.length > 0
            )
            .join(", ")
          return (
            <div className="flex flex-col gap-0.5">
              {etiqueta ? (
                <span className="text-foreground line-clamp-1 max-w-[260px] text-xs font-medium">
                  {etiqueta}
                </span>
              ) : null}
              <span className="text-muted-foreground text-xs tabular-nums">
                {row.original.lat.toFixed(6)}, {row.original.lng.toFixed(6)}
              </span>
            </div>
          )
        },
        size: 260,
      },
      {
        accessorKey: "updatedAt",
        id: "updatedAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Fecha" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {fmt(row.original.updatedAt)}
          </span>
        ),
        size: 130,
      },
      {
        id: "mapa",
        header: () => null,
        cell: ({ row }) => (
          <Button
            variant="ghost"
            size="sm"
            className="relative after:content-[''] after:absolute after:-inset-2"
            render={
              <a
                href={row.original.enlaceMapa}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Ver en mapa la ubicación de +${row.original.phone}`}
              />
            }
          >
            <ExternalLinkIcon className="size-4" aria-hidden="true" />
            Ver en mapa
          </Button>
        ),
        size: 120,
      },
    ],
    []
  )

  const optOutColumns = useMemo<ColumnDef<DataGridFeatures, WhatsAppOptOutRow>[]>(
    () => [
      {
        accessorKey: "name",
        id: "name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Nombre" />
        ),
        cell: ({ row }) => (
          <span className="text-foreground text-xs font-medium">
            {row.original.name ?? "—"}
          </span>
        ),
        size: 220,
      },
      {
        accessorKey: "phone",
        id: "phone",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="WhatsApp" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            +{row.original.phone}
          </span>
        ),
        size: 150,
      },
      {
        accessorKey: "optedOutAt",
        id: "optedOutAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Desde" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {fmt(row.original.optedOutAt)}
          </span>
        ),
        size: 130,
      },
      {
        id: "actions",
        header: () => null,
        cell: ({ row }) => (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="relative after:content-[''] after:absolute after:-inset-2"
            onClick={() => setReactivarObjetivo(row.original)}
            aria-label={`Reactivar los mensajes a +${row.original.phone}`}
          >
            Reactivar
          </Button>
        ),
        size: 110,
      },
    ],
    []
  )

  const memberColumns = useMemo<
    ColumnDef<DataGridFeatures, LoyaltyMember>[]
  >(
    () => [
      {
        accessorKey: "name",
        id: "name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Nombre" />
        ),
        cell: ({ row }) =>
          row.original.name ? (
            <span className="text-foreground text-xs font-medium">
              {row.original.name}
            </span>
          ) : (
            <span className="text-muted-foreground text-xs">Sin nombre</span>
          ),
        size: 220,
      },
      {
        accessorKey: "phone",
        id: "phone",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="WhatsApp" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            +{row.original.phone}
          </span>
        ),
        size: 150,
      },
      {
        accessorKey: "status",
        id: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Estado" />
        ),
        cell: ({ row }) => {
          const meta = LEALTAD_STATUS_META[row.original.status]
          return (
            <Badge variant={meta.variant} size="sm">
              {meta.label}
            </Badge>
          )
        },
        size: 110,
      },
      {
        accessorKey: "invitationOrderId",
        id: "invitationOrderId",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Origen" />
        ),
        cell: ({ row }) => (
          // Afiliación voluntaria por QR (sin nota que invitó) vs captación
          // por compra (la invitación nació al pagar una nota digital).
          <span className="text-muted-foreground text-xs">
            {row.original.invitationOrderId ? "Compra" : "Afiliación por QR"}
          </span>
        ),
        size: 130,
      },
      {
        accessorKey: "invitedAt",
        id: "invitedAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Invitado" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {fmt(row.original.invitedAt)}
          </span>
        ),
        size: 130,
      },
      {
        accessorKey: "answeredAt",
        id: "answeredAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Respondió" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {fmt(row.original.answeredAt)}
          </span>
        ),
        size: 130,
      },
      {
        accessorKey: "answerText",
        id: "answerText",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Nota" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground line-clamp-1 max-w-[180px] text-xs">
            {row.original.answerText ?? "—"}
          </span>
        ),
        size: 180,
      },
    ],
    []
  )

  const outboxTable = useTable({
    features: dataGridFeatures,
    columns: outboxColumns,
    data: outbox,
    getRowId: (row: WhatsAppOutboxRow) => row.id,
  })

  const logTable = useTable({
    features: dataGridFeatures,
    columns: logColumns,
    data: log,
    getRowId: (row: WhatsAppLogRow) => String(row.id),
  })

  const contactsTable = useTable({
    features: dataGridFeatures,
    columns: contactColumns,
    data: contacts,
    getRowId: (row: WhatsAppContactRow) => row.id,
  })

  const locationsTable = useTable({
    features: dataGridFeatures,
    columns: locationColumns,
    data: locations,
    getRowId: (row: UbicacionRegistro) => row.id,
  })

  const optOutsTable = useTable({
    features: dataGridFeatures,
    columns: optOutColumns,
    data: optOuts,
    getRowId: (row: WhatsAppOptOutRow) => row.id,
  })

  const membersTable = useTable({
    features: dataGridFeatures,
    columns: memberColumns,
    data: members,
    getRowId: (row: LoyaltyMember) => row.id,
  })

  return (
    <Frame spacing="default" className="w-full">
      <FrameHeader>
        <FrameTitle className="text-xl font-semibold">WhatsApp</FrameTitle>
        <FrameDescription>
          {isBusiness
            ? "Espejo de las notificaciones del panel y avisos de pago de tu negocio por el número "
            : "Espejo de las notificaciones del panel y agente de consultas por el número "}
          {agentNumber
            ? `+${agentNumber.replace(/^(\d{2})(\d+)$/, "+$1 $2")}`
            : isBusiness
              ? "declarado del negocio"
              : "del agente IA"}
          .
        </FrameDescription>
      </FrameHeader>

      <FramePanel>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            {!status.configured ? (
              <Badge variant="secondary">
                {isBusiness ? "Sin número declarado" : "Sin WHATSAPP_AGENT_NUMBER"}
              </Badge>
            ) : null}
            {!isBusiness && !llmConfigured ? (
              <Badge variant="warning-light">Agente sin modelo</Badge>
            ) : null}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void fetchData()}
            disabled={refreshing}
          >
            <RefreshCwIcon
              className={refreshing ? "size-4 animate-spin" : "size-4"}
              aria-hidden="true"
            />
            Actualizar
          </Button>
        </div>
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="flex flex-col gap-0.5">
            <span className="text-muted-foreground text-xs">Agente</span>
            <span className="font-medium tabular-nums">
              {agentNumber ?? "—"}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-muted-foreground text-xs">Sesión vinculada</span>
            <span className="font-medium">{fmt(status.pairedAt)}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-muted-foreground text-xs">Último corte</span>
            <span className="font-medium">
              {fmt(status.lastDisconnectAt)}
              {status.lastDisconnectCode !== null
                ? ` (código ${status.lastDisconnectCode})`
                : ""}
            </span>
          </div>
        </div>
        {isBusiness && !status.configured ? (
          <Alert variant="warning">
            <AlertTitle>Sin número declarado</AlertTitle>
            <AlertDescription>
              Declara primero el número de WhatsApp de tu negocio (paso 3 de
              la configuración); después vuelve aquí para vincularlo por QR o
              código de emparejamiento.
            </AlertDescription>
            <AlertAction>
              <Button render={<a href="/onboarding?paso=3" />} variant="outline" size="sm">
                Declarar número
              </Button>
            </AlertAction>
          </Alert>
        ) : null}
        {status.status === "revoked" ? (
          <Alert variant="destructive">
            <AlertTitle>Sesión revocada</AlertTitle>
            <AlertDescription>
              El dispositivo fue desvinculado desde el teléfono
              {isBusiness ? " del número de tu negocio" : " del agente"}.
              Reestablece la sesión y vincula de nuevo con QR o código.
            </AlertDescription>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void resetSession()}
              disabled={pairingBusy !== null}
            >
              Reestablecer sesión
            </Button>
          </Alert>
        ) : null}
      </FramePanel>

      <FramePanel>
        <div className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">Vinculación</h2>
            <p className="text-muted-foreground text-sm">
              {isBusiness
                ? "Vincula el número de tu negocio como dispositivo enlazado (como WhatsApp Web). Solo se hace una vez: la sesión queda guardada y reconecta sola."
                : "Vincula el número del agente como dispositivo enlazado. Solo se hace una vez: la sesión queda guardada y reconecta sola tras cada deploy."}
            </p>
          </div>
          {status.status === "open" ? (
            <p className="text-muted-foreground text-sm">
              El número ya está vinculado y conectado. Para cambiarlo,
              desvincula el dispositivo desde el teléfono y espera el estado
              «Sesión revocada».
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-start gap-3">
                <Button
                  onClick={() => void showQr()}
                  disabled={!canPair || pairingBusy !== null}
                >
                  <QrCodeIcon className="size-4" aria-hidden="true" />
                  {pairingBusy === "qr" ? "Cargando QR…" : "Mostrar QR"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void openPairingLink()}
                  disabled={!canPair || pairingBusy !== null}
                >
                  <MonitorSmartphoneIcon className="size-4" aria-hidden="true" />
                  {pairingBusy === "link" ? "Generando enlace…" : "Abrir QR en otro dispositivo"}
                </Button>
                <Button
                  variant={isBusiness ? "ghost" : "outline"}
                  onClick={() => void requestCode()}
                  disabled={!canPair || pairingBusy !== null}
                >
                  {pairingBusy === "code" ? "Generando…" : "Generar código de emparejamiento"}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                {isBusiness
                  ? "¿Estás en el mismo teléfono del número? Abre el QR en otro dispositivo. Si tu WhatsApp Business no ofrece «Vincular con número de teléfono», el código no funcionará: usa el QR."
                  : "¿Estás en el mismo teléfono del agente? Abre el QR en otro dispositivo."}
              </p>
            </>
          )}
          {pairingLink ? (
            <div className="flex flex-col gap-2 rounded-lg border bg-card px-3 py-2.5">
              <p className="text-sm font-medium">
                Enlace del QR · vence en {Math.ceil(pairingLink.expiresInSeconds / 60)} minutos
              </p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                Ábrelo en otra computadora, tablet o teléfono y escanea el
                código desde el WhatsApp de {isBusiness ? "tu negocio" : "tu agente"}
                . El enlace solo funciona en este dominio y queda inservible
                al vincular.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  render={
                    <a
                      href={pairingLink.path}
                      target="_blank"
                      rel="noopener noreferrer"
                    />
                  }
                  size="lg"
                  className="px-4"
                >
                  <ExternalLinkIcon className="size-4" aria-hidden="true" />
                  Abrir enlace
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => void copyPairingLink()}
                  className="px-4"
                >
                  {linkCopied ? (
                    <CheckIcon className="size-4" aria-hidden="true" />
                  ) : (
                    <CopyIcon className="size-4" aria-hidden="true" />
                  )}
                  {linkCopied ? "Copiado" : "Copiar enlace"}
                </Button>
              </div>
            </div>
          ) : null}
          {qr ? (
            <div className="flex flex-col gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qr}
                alt="Código QR de vinculación de WhatsApp"
                className="size-64 rounded-lg border"
              />
              <p className="text-muted-foreground text-sm">
                {isBusiness ? "WhatsApp del número de tu negocio" : "WhatsApp del número del agente"}{" "}
                → Ajustes → Dispositivos vinculados → Vincular un dispositivo.
                El QR se renueva solo; esta ventana se conecta al detectar el
                enlace.
              </p>
            </div>
          ) : null}
          {pairingCode ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <Input
                  readOnly
                  value={pairingCode}
                  className="max-w-[180px] text-center font-mono text-base tracking-[0.3em]"
                  aria-label="Código de emparejamiento"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void copyCode()}
                  className="relative after:content-[''] after:absolute after:-inset-2"
                >
                  {copied ? (
                    <CheckIcon className="size-4" aria-hidden="true" />
                  ) : (
                    <CopyIcon className="size-4" aria-hidden="true" />
                  )}
                  {copied ? "Copiado" : "Copiar"}
                </Button>
              </div>
              <p className="text-muted-foreground text-sm">
                {isBusiness ? "En el teléfono del número de tu negocio" : "En el teléfono del agente"}
                : WhatsApp → Ajustes → Dispositivos vinculados → Vincular un
                dispositivo → «Vincular con número de teléfono», y teclea este
                código.
              </p>
            </div>
          ) : null}
        </div>
      </FramePanel>

      <FramePanel>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">Números registrados</h2>
            <span className="text-muted-foreground text-sm">
              {registered.length} cuenta{registered.length === 1 ? "" : "s"} con WhatsApp
            </span>
          </div>
          {registered.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Ninguna cuenta tiene WhatsApp registrado todavía. Se captura en
              Usuarios (editar) o cada usuario desde su Perfil.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {registered.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center gap-2 py-1"
                >
                  <span className="text-foreground text-sm font-medium">
                    {item.username}
                  </span>
                  <Badge
                    variant={isOwnerRole(item.role) ? "primary-light" : "info-light"}
                    size="xs"
                  >
                    {isOwnerRole(item.role) ? "Propietario" : isBranchRole(item.role) ? "Sucursal" : item.role}
                  </Badge>
                  <span className="text-muted-foreground text-sm tabular-nums">
                    {item.phone}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </FramePanel>

      <FramePanel className="p-0">
        <div className="flex flex-col gap-1 px-(--frame-panel-px) pt-(--frame-panel-py)">
          <h2 className="text-lg font-semibold">Contactos</h2>
          <p className="text-muted-foreground text-sm pb-3">
            Números sin cuenta en el panel que han escrito a este canal. Quedan
            registrados desde su primer mensaje; el nombre es el de su perfil
            de WhatsApp cuando lo trae.
          </p>
        </div>
        <DataGrid
          table={contactsTable}
          recordCount={contacts.length}
          tableLayout={{ dense: true }}
          emptyMessage="Sin contactos todavía."
        >
          <DataGridContainer>
            <DataGridScrollArea>
              <DataGridTable />
            </DataGridScrollArea>
          </DataGridContainer>
        </DataGrid>
      </FramePanel>

      <FramePanel className="p-0">
        <div className="flex flex-col gap-1 px-(--frame-panel-px) pt-(--frame-panel-py)">
          <h2 className="text-lg font-semibold">Ubicaciones</h2>
          <p className="text-muted-foreground text-sm pb-3">
            Últimas ubicaciones que enviaron por WhatsApp los usuarios
            registrados (fijas o en tiempo real). Cada usuario solo puede
            consultar la suya desde el asistente; se conservan 90 días.
          </p>
        </div>
        <DataGrid
          table={locationsTable}
          recordCount={locations.length}
          tableLayout={{ dense: true }}
          emptyMessage="Sin ubicaciones registradas."
        >
          <DataGridContainer>
            <DataGridScrollArea>
              <DataGridTable />
            </DataGridScrollArea>
          </DataGridContainer>
        </DataGrid>
      </FramePanel>

      <FramePanel className="p-0">
        <div className="flex flex-col gap-1 px-(--frame-panel-px) pt-(--frame-panel-py)">
          <h2 className="text-lg font-semibold">Bajas por CANCELAR</h2>
          <p className="text-muted-foreground text-sm pb-3">
            Números que escribieron CANCELAR: ya no reciben avisos, tickets ni
            promociones de este canal. Solo se contesta lo que ellos pidan.
          </p>
        </div>
        <DataGrid
          table={optOutsTable}
          recordCount={optOuts.length}
          tableLayout={{ dense: true }}
          emptyMessage="Ningún número dado de baja."
        >
          <DataGridContainer>
            <DataGridScrollArea>
              <DataGridTable />
            </DataGridScrollArea>
          </DataGridContainer>
        </DataGrid>
      </FramePanel>

      <FramePanel className="p-0">
        <div className="flex flex-col gap-1 px-(--frame-panel-px) pt-(--frame-panel-py)">
          <h2 className="text-lg font-semibold">Plan de Lealtad</h2>
          <p className="text-muted-foreground text-sm pb-3">
            Miembros invitados desde su compra (Pedidos): el pagador decide
            con la opción 1 o 2 por WhatsApp y puede darse de baja con BAJA.
            Lista de solo lectura.
          </p>
        </div>
        <DataGrid
          table={membersTable}
          recordCount={members.length}
          tableLayout={{ dense: true }}
          emptyMessage="Sin miembros todavía: se invita al pagar una nota digital."
        >
          <DataGridContainer>
            <DataGridScrollArea>
              <DataGridTable />
            </DataGridScrollArea>
          </DataGridContainer>
        </DataGrid>
      </FramePanel>

      <FramePanel className="p-0">
        <div className="flex flex-col gap-1 px-(--frame-panel-px) pt-(--frame-panel-py)">
          <h2 className="text-lg font-semibold">Cola de salida</h2>
          <p className="text-muted-foreground text-sm pb-3">
            Envíos pendientes o fallidos del espejo de notificaciones. Se
            reintentan solos con backoff; un fallo queda aquí para reencolarlo.
          </p>
        </div>
        <DataGrid
          table={outboxTable}
          recordCount={outbox.length}
          tableLayout={{ dense: true }}
          emptyMessage="Sin envíos pendientes: todo salió."
        >
          <DataGridContainer>
            <DataGridScrollArea>
              <DataGridTable />
            </DataGridScrollArea>
          </DataGridContainer>
        </DataGrid>
      </FramePanel>

      <FramePanel className="p-0">
        <div className="flex flex-col gap-1 px-(--frame-panel-px) pt-(--frame-panel-py)">
          <h2 className="text-lg font-semibold">Bitácora</h2>
          <p className="text-muted-foreground text-sm pb-3">
            Últimos mensajes entrantes y salientes del canal (retención 90
            días).
          </p>
        </div>
        <DataGrid
          table={logTable}
          recordCount={log.length}
          tableLayout={{ dense: true }}
          emptyMessage="Sin mensajes todavía."
        >
          <DataGridContainer>
            <DataGridScrollArea>
              <DataGridTable />
            </DataGridScrollArea>
          </DataGridContainer>
        </DataGrid>
      </FramePanel>

      <AlertDialog
        open={reactivarObjetivo !== null}
        onOpenChange={(open) => {
          if (!open && !reactivando) setReactivarObjetivo(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Reactivar los mensajes a +{reactivarObjetivo?.phone}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Esta persona pidió no recibir mensajes con CANCELAR. Reactívala
              solo si te lo pidió directamente. No se le enviará ningún aviso.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reactivando}>Volver</AlertDialogCancel>
            <AlertDialogAction
              disabled={reactivando}
              onClick={() => {
                if (reactivarObjetivo) void reactivarOptOut(reactivarObjetivo.phone)
              }}
            >
              {reactivando ? "Reactivando…" : "Reactivar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Frame>
  )
}
