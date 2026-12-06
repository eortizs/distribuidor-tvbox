"use client"

import * as React from "react"
import type { ReactNode } from "react"

import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  CopyIcon,
  DownloadIcon,
  GiftIcon,
  InfoIcon,
  PencilIcon,
  PercentIcon,
  PlusIcon,
  QrCodeIcon,
  SearchIcon,
  ShareIcon,
  SlashIcon,
  StarIcon,
  TriangleAlertIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import {
  Alert,
  AlertDescription,
} from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"
import { ARTICULOS_PAGE_SIZE_MAX, normalizarTexto, type Articulo } from "@/lib/articulos"
import type { Combo, PromocionArticulo } from "@/lib/promociones"
import {
  costoSugeridoEnPuntos,
  dineroMxn,
  equivalenteEnCompras,
  estadoDisponibilidad,
  motivoDisponibilidadEtiqueta,
  validarAjusteInput,
  validarConfigInput,
  validarRecompensaInput,
  type DisponibilidadRecompensa,
  type MotivoDisponibilidad,
  type RecompensaCatalogo,
  type RecompensasConfig,
} from "@/lib/recompensas"
import { PromocionesPanel } from "@/components/herramientas/recompensas/promociones-panel"
import { useRealtimeEvent } from "@/hooks/use-realtime"

/*
 * Vista del módulo «Recompensas»: programa de puntos del negocio ligado a
 * Pedidos. Compartido por todo el tenant (RLS): consultar y canjear lo hace
 * cualquier usuario con el módulo visible; configurar (regla, catálogo,
 * exclusiones y ajustes) es SOLO del propietario. El estado de cada
 * recompensa (agotada, vencida, pausada, artículo archivado) se CALCULA con
 * `estadoDisponibilidad` — el dueño nunca mantiene estados.
 */

type Aviso = { texto: string } | null

export interface ClienteRecompensasView {
  phone: string
  puntos: number
  nombre: string | null
  lealtadStatus: string | null
  updatedAt: string | null
}

export interface ExclusionView {
  articuloId: string
  sku: string
  nombre: string
}

/** Datos del QR de afiliación del negocio (solo propietario; RSC). */
export interface AfiliacionQrView {
  slug: string
  negocio: string
  shortUrl: string
  qrDataUrl: string
  numero: string | null
  programaActivo: boolean
}

export interface SnapshotInicial {
  config: RecompensasConfig | null
  items: RecompensaCatalogo[]
  hoyIso: string | null
  exclusiones: ExclusionView[]
  clientes: ClienteRecompensasView[]
  afiliacion: AfiliacionQrView | null
  /** Promociones 2x1/3x2 por artículo y combos del negocio. */
  promociones: PromocionArticulo[]
  combos: Combo[]
}

interface RecompensaFila extends RecompensaCatalogo {
  /** Sugerido ya calculado en el servidor con el divisor vigente. */
  puntosSugeridos?: number
}

interface MovimientoView {
  id: string
  phone: string
  kind: string
  delta: number
  saldoAntes: number
  saldoDespues: number
  recompensaNombre: string | null
  motivo: string | null
  createdAt: string
}

type RespuestaRecompensas = {
  ok?: boolean
  data?: unknown
  total?: number
  error?: { code?: string; message?: string; details?: unknown }
} | null

async function leerRespuesta(response: Response): Promise<RespuestaRecompensas> {
  try {
    return (await response.json()) as NonNullable<RespuestaRecompensas>
  } catch {
    return null
  }
}

function textoDeError(body: RespuestaRecompensas, fallback: string): string {
  return body?.error?.message ?? fallback
}

function InfoHint({
  label,
  titulo,
  children,
}: {
  label: string
  titulo: string
  children: ReactNode
}) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            className="relative after:content-[''] after:absolute after:-inset-2 shrink-0"
          />
        }
      >
        <InfoIcon aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="max-w-[16rem]">
        <PopoverHeader>
          <PopoverTitle>{titulo}</PopoverTitle>
          <PopoverDescription className="text-sm leading-snug">
            {children}
          </PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  )
}

const ETIQUETA_LEALTAD: Record<string, string> = {
  invited: "Invitado",
  active: "Activo",
  declined: "Rechazó",
  unsubscribed: "De baja",
}

function etiquetaLealtad(status: string | null): string | null {
  if (!status) return null
  return ETIQUETA_LEALTAD[status] ?? status
}

function fechaCdmx(iso: string): string {
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return "—"
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Mexico_City",
  }).format(fecha)
}

const BADGE_MOTIVO: Record<MotivoDisponibilidad, "success-light" | "secondary" | "warning-light"> = {
  ok: "success-light",
  pausada: "secondary",
  articulo_archivado: "secondary",
  sin_stock: "warning-light",
  fuera_de_fecha: "secondary",
} as const

export function RecompensasView({
  inicial,
  cargaFallida: cargaFallidaInicial,
  esPropietario,
}: {
  /** Primer snapshot servido por la RSC. */
  inicial: SnapshotInicial
  /** El primer fetch server-side falló: la vista ofrece reintentar. */
  cargaFallida: boolean
  /** Configurar (regla, catálogo, exclusiones, ajustes) = solo propietario. */
  esPropietario: boolean
}) {
  const router = useRouter()

  // Snapshot del servidor: se ADOPTA en render cada vez que la RSC entrega
  // uno nuevo (patrón «adjust state when a prop changes», sin effects).
  const [servidor, setServidor] = React.useState(inicial)
  const [config, setConfig] = React.useState<RecompensasConfig | null>(
    inicial.config
  )
  const [items, setItems] = React.useState<RecompensaFila[]>(inicial.items)
  const [hoyIso, setHoyIso] = React.useState<string | null>(inicial.hoyIso)
  const [exclusiones, setExclusiones] = React.useState<ExclusionView[]>(
    inicial.exclusiones
  )
  const [clientes, setClientes] = React.useState<ClienteRecompensasView[]>(
    inicial.clientes
  )
  const [clientesTotal, setClientesTotal] = React.useState(inicial.clientes.length)
  const [cargaFallida, setCargaFallida] = React.useState(cargaFallidaInicial)
  const [aviso, setAviso] = React.useState<Aviso>(null)

  const [tab, setTab] = React.useState<"catalogo" | "promociones" | "clientes">(
    "catalogo"
  )

  // Catálogo para los pickers: bajo demanda (hasta 5 000 artículos NO viajan
  // en props de la RSC). null = sin cargar; un evento `articulos` lo invalida.
  const [catalogo, setCatalogo] = React.useState<Articulo[] | null>(null)

  // Guardias de secuencia.
  const clientesSeqRef = React.useRef(0)
  const kardexSeqRef = React.useRef(0)
  const skipPrimeraCargaClientes = React.useRef(true)

  // Adopción EN RENDER (sin effects): el refresh de realtime (o del router)
  // entrega un snapshot nuevo y se adopta directo. Con búsqueda de clientes
  // activa el snapshot SIN filtrar no pisa los resultados del fetch propio.
  const [busquedaClientes, setBusquedaClientes] = React.useState("")
  const [terminoAplicado, setTerminoAplicado] = React.useState("")
  const sinBusqueda = terminoAplicado === ""
  if (servidor !== inicial) {
    setServidor(inicial)
    setConfig(inicial.config)
    setItems(inicial.items)
    setHoyIso(inicial.hoyIso)
    setExclusiones(inicial.exclusiones)
    setCargaFallida(false)
    if (sinBusqueda) {
      setClientes(inicial.clientes)
      setClientesTotal(inicial.clientes.length)
    }
  }

  /* ------------------------- regla del programa --------------------------- */

  const [borradorDivisor, setBorradorDivisor] = React.useState(
    inicial.config ? String(inicial.config.mxnPorPunto) : "10"
  )
  const [guardandoRegla, setGuardandoRegla] = React.useState(false)

  const divisorVigente = config?.mxnPorPunto ?? 10
  const divisorVistaPrevia = (() => {
    const valor = Number(borradorDivisor.replace(",", "."))
    return Number.isFinite(valor) && valor >= 1 && valor <= 10000
      ? valor
      : divisorVigente
  })()

  const puntoMasBarato = React.useMemo(() => {
    const disponibles = items.filter(
      (item) =>
        estadoDisponibilidad(item, {
          hoyIso: hoyIso ?? undefined,
          stock: item.stock,
          articuloActivo: item.articuloActivo,
        }).disponible
    )
    return disponibles.reduce<RecompensaFila | null>(
      (min, item) => (min === null || item.puntos < min.puntos ? item : min),
      null
    )
  }, [items, hoyIso])

  const guardarRegla = React.useCallback(
    async (siguienteActivo?: boolean) => {
      if (!esPropietario || guardandoRegla) return
      const activo = siguienteActivo ?? config?.activo === true
      const validacion = validarConfigInput({
        activo,
        mxnPorPunto: borradorDivisor,
      })
      if (!validacion.ok) {
        toast.error(validacion.error)
        return
      }
      setGuardandoRegla(true)
      try {
        const response = await fetch("/api/recompensas/config", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...validacion.valor,
            version: config?.version ?? null,
          }),
        })
        const body = await leerRespuesta(response)
        if (response.status === 409) {
          toast.error(
            body?.error?.message ??
              "La regla cambió en otro dispositivo. Recarga la página."
          )
          router.refresh()
          return
        }
        if (!response.ok || !body?.ok) {
          toast.error(
            textoDeError(body, "No se pudo guardar la regla. Intenta de nuevo.")
          )
          return
        }
        const data = body.data as { config: RecompensasConfig } | undefined
        if (data?.config) setConfig(data.config)
        setBorradorDivisor(String(data?.config?.mxnPorPunto ?? validacion.valor.mxnPorPunto))
        toast.success(
          activo ? "Programa activado" : activo === false ? "Programa apagado" : "Regla guardada"
        )
      } catch {
        toast.error("No se pudo guardar la regla. Revisa tu conexión.")
      } finally {
        setGuardandoRegla(false)
      }
    },
    [borradorDivisor, config, esPropietario, guardandoRegla, router]
  )

  /* ----------------------------- catálogo --------------------------------- */

  const cargarCatalogo = React.useCallback(async (): Promise<Articulo[]> => {
    try {
      const response = await fetch(
        `/api/articulos?status=active&pageSize=${ARTICULOS_PAGE_SIZE_MAX}`,
        { cache: "no-store" }
      )
      const body = await leerRespuesta(response)
      if (!response.ok || !body?.ok) throw new Error("catalogo_error")
      const lista = (body.data ?? []) as Articulo[]
      setCatalogo(lista)
      return lista
    } catch {
      setCatalogo([])
      toast.error(
        "No se pudo cargar el catálogo para elegir el artículo. Cierra e intenta de nuevo."
      )
      return []
    }
  }, [])
  const cargarCatalogoRef = React.useRef(cargarCatalogo)
  React.useEffect(() => {
    cargarCatalogoRef.current = cargarCatalogo
  }, [cargarCatalogo])

  // Sheet «Nueva recompensa» / «Editar recompensa» (un solo sheet, dos modos).
  type BorradorRecompensa = {
    id: string | null
    articuloId: string
    articuloNombre: string
    articuloSku: string
    puntos: string
    disponibilidad: DisponibilidadRecompensa
    desde: string
    hasta: string
    activa: boolean
    version: number | null
  }
  const [sheetRecompensaAbierto, setSheetRecompensaAbierto] = React.useState(false)
  const [borrador, setBorrador] = React.useState<BorradorRecompensa | null>(null)
  const [busquedaArticulo, setBusquedaArticulo] = React.useState("")
  const [guardandoRecompensa, setGuardandoRecompensa] = React.useState(false)

  const abrirNueva = React.useCallback(() => {
    setBorrador({
      id: null,
      articuloId: "",
      articuloNombre: "",
      articuloSku: "",
      puntos: "",
      disponibilidad: "indefinida",
      desde: "",
      hasta: "",
      activa: true,
      version: null,
    })
    setBusquedaArticulo("")
    setSheetRecompensaAbierto(true)
    if (catalogo === null) void cargarCatalogoRef.current()
  }, [catalogo])

  const abrirEdicion = React.useCallback(
    (item: RecompensaFila) => {
      if (!esPropietario) return
      setBorrador({
        id: item.id,
        articuloId: item.articuloId,
        articuloNombre: item.nombre,
        articuloSku: item.sku,
        puntos: String(item.puntos),
        disponibilidad: item.disponibilidad,
        desde: item.desde ?? "",
        hasta: item.hasta ?? "",
        activa: item.activa,
        version: item.version,
      })
      setBusquedaArticulo("")
      setSheetRecompensaAbierto(true)
    },
    [esPropietario]
  )

  const cerrarSheetRecompensa = React.useCallback(() => {
    if (guardandoRecompensa) return
    setSheetRecompensaAbierto(false)
    setBorrador(null)
    setBusquedaArticulo("")
  }, [guardandoRecompensa])

  const indiceArticulos = React.useMemo(
    () =>
      (catalogo ?? [])
        .filter(
          (articulo) =>
            !exclusiones.some(
              (exclusion) => exclusion.articuloId === articulo.id
            ) ||
            borrador?.articuloId === articulo.id
        )
        .map((articulo) => ({
          articulo,
          clave: normalizarTexto(
            `${articulo.nombre} ${articulo.sku} ${articulo.categoria ?? ""}`
          ),
        })),
    [catalogo, exclusiones, borrador?.articuloId]
  )
  const resultadosArticulo = React.useMemo(() => {
    const termino = normalizarTexto(busquedaArticulo.trim())
    if (termino.length < 2) return []
    return indiceArticulos
      .filter((item) => item.clave.includes(termino))
      .map((item) => item.articulo)
      .slice(0, 20)
  }, [indiceArticulos, busquedaArticulo])

  const elegirArticulo = React.useCallback(
    (articulo: Articulo) => {
      setBorrador((prev) =>
        prev
          ? {
              ...prev,
              articuloId: articulo.id,
              articuloNombre: articulo.nombre,
              articuloSku: articulo.sku,
              // Puntos PRELLENADOS con el sugerido (2× el precio en puntos).
              puntos: String(
                costoSugeridoEnPuntos(articulo.precioUnitario, divisorVistaPrevia)
              ),
            }
          : prev
      )
      setBusquedaArticulo("")
    },
    [divisorVistaPrevia]
  )

  const guardarRecompensa = React.useCallback(async () => {
    if (!borrador || guardandoRecompensa || !esPropietario) return
    const validacion = validarRecompensaInput({
      articuloId: borrador.articuloId,
      puntos: borrador.puntos,
      disponibilidad: borrador.disponibilidad,
      desde: borrador.desde || null,
      hasta: borrador.hasta || null,
      activa: borrador.activa,
    })
    if (!validacion.ok) {
      toast.error(validacion.error)
      return
    }
    setGuardandoRecompensa(true)
    try {
      const esEdicion = borrador.id !== null
      const response = await fetch(
        esEdicion ? `/api/recompensas/catalogo/${borrador.id}` : "/api/recompensas/catalogo",
        {
          method: esEdicion ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            esEdicion
              ? { ...validacion.valor, version: borrador.version }
              : validacion.valor
          ),
        }
      )
      const body = await leerRespuesta(response)
      if (response.status === 409) {
        toast.error(
          body?.error?.message ??
            "La recompensa cambió en otro dispositivo. Recarga la página."
        )
        router.refresh()
        return
      }
      if (!response.ok || !body?.ok) {
        toast.error(
          textoDeError(
            body,
            esEdicion
              ? "No se pudo guardar la recompensa."
              : "No se pudo crear la recompensa."
          )
        )
        return
      }
      toast.success(esEdicion ? "Recompensa guardada" : "Recompensa creada")
      setSheetRecompensaAbierto(false)
      setBorrador(null)
      router.refresh()
    } catch {
      toast.error("No se pudo guardar. Revisa tu conexión e intenta de nuevo.")
    } finally {
      setGuardandoRecompensa(false)
    }
  }, [borrador, esPropietario, guardandoRecompensa, router])

  /* ---------------------------- exclusiones ------------------------------- */

  const [exclusionesAbiertas, setExclusionesAbiertas] = React.useState(false)
  const [busquedaExclusion, setBusquedaExclusion] = React.useState("")
  const [resultadosExclusion, setResultadosExclusion] = React.useState<Articulo[]>([])
  const [buscandoExclusion, setBuscandoExclusion] = React.useState(false)
  const exclusionSeqRef = React.useRef(0)

  const buscarParaExcluir = React.useCallback(async (termino: string) => {
    const seq = ++exclusionSeqRef.current
    if (termino.trim().length < 2) {
      setResultadosExclusion([])
      setBuscandoExclusion(false)
      return
    }
    setBuscandoExclusion(true)
    try {
      const params = new URLSearchParams({ q: termino.trim(), pageSize: "10" })
      const response = await fetch(`/api/articulos?${params.toString()}`, {
        cache: "no-store",
      })
      const body = await leerRespuesta(response)
      if (seq !== exclusionSeqRef.current) return
      if (!response.ok || !body?.ok) throw new Error("exclusion_buscar")
      const lista = (body.data ?? []) as Articulo[]
      setResultadosExclusion(lista.slice(0, 10))
    } catch {
      if (seq === exclusionSeqRef.current) setResultadosExclusion([])
    } finally {
      if (seq === exclusionSeqRef.current) setBuscandoExclusion(false)
    }
  }, [])

  const agregarExclusion = React.useCallback(
    async (articulo: Articulo) => {
      if (!esPropietario) return
      try {
        const response = await fetch("/api/recompensas/exclusiones", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ articuloId: articulo.id }),
        })
        const body = await leerRespuesta(response)
        if (!response.ok || !body?.ok) {
          toast.error(textoDeError(body, "No se pudo excluir el artículo."))
          return
        }
        toast.success(`«${articulo.nombre}» ya no acumula puntos`)
        setBusquedaExclusion("")
        setResultadosExclusion([])
        router.refresh()
      } catch {
        toast.error("No se pudo excluir. Revisa tu conexión.")
      }
    },
    [esPropietario, router]
  )

  const quitarExclusion = React.useCallback(
    async (exclusion: ExclusionView) => {
      if (!esPropietario) return
      try {
        const params = new URLSearchParams({ articuloId: exclusion.articuloId })
        const response = await fetch(`/api/recompensas/exclusiones?${params.toString()}`, {
          method: "DELETE",
        })
        const body = await leerRespuesta(response)
        if (!response.ok || !body?.ok) {
          toast.error(textoDeError(body, "No se pudo quitar la exclusión."))
          return
        }
        toast.success(`«${exclusion.nombre}» vuelve a acumular puntos`)
        router.refresh()
      } catch {
        toast.error("No se pudo quitar. Revisa tu conexión.")
      }
    },
    [esPropietario, router]
  )

  /* ------------------------------ clientes -------------------------------- */

  // Búsqueda con debounce + guardia de secuencia (el timer mantiene el
  // setState fuera del cuerpo sincrónico del efecto).
  const terminoAplicadoRef = React.useRef("")
  React.useEffect(() => {
    const trimmed = busquedaClientes.trim()
    const timer = setTimeout(() => {
      if (terminoAplicadoRef.current === trimmed) return
      terminoAplicadoRef.current = trimmed
      setTerminoAplicado(trimmed)
    }, 300)
    return () => clearTimeout(timer)
  }, [busquedaClientes])

  const loadClientes = React.useCallback(async (q: string): Promise<void> => {
    const seq = ++clientesSeqRef.current
    try {
      const params = new URLSearchParams()
      if (q) params.set("q", q)
      const response = await fetch(`/api/recompensas/clientes?${params.toString()}`, {
        cache: "no-store",
      })
      const body = await leerRespuesta(response)
      if (seq !== clientesSeqRef.current) return
      if (!response.ok || !body?.ok) throw new Error("clientes_error")
      const lista = (body.data ?? []) as ClienteRecompensasView[]
      setClientes(lista)
      setClientesTotal(typeof body.total === "number" ? body.total : lista.length)
      setAviso(null)
    } catch {
      if (seq !== clientesSeqRef.current) return
      setAviso({
        texto: "No se pudieron cargar los clientes. Revisa tu conexión e intenta de nuevo.",
      })
    }
  }, [])

  React.useEffect(() => {
    const skip = skipPrimeraCargaClientes.current
    skipPrimeraCargaClientes.current = false
    if (skip) return
    void loadClientes(terminoAplicado)
  }, [terminoAplicado, loadClientes])

  // Kardex del cliente expandido (se carga al abrir su renglón). El estado
  // viaja keyeado por teléfono: «cargando» se DERIVA (teléfono abierto ≠
  // datos ya traídos) y ningún setState corre en el cuerpo del efecto.
  const [kardexTelefono, setKardexTelefono] = React.useState<string | null>(null)
  const [kardexTraido, setKardexTraido] = React.useState<{
    phone: string
    movimientos: MovimientoView[]
  } | null>(null)
  const [kardexError, setKardexError] = React.useState(false)

  React.useEffect(() => {
    if (!kardexTelefono) return
    const phone = kardexTelefono
    const seq = ++kardexSeqRef.current
    const params = new URLSearchParams({ phone, pageSize: "30" })
    fetch(`/api/recompensas/movimientos?${params.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        const body = await leerRespuesta(response)
        if (seq !== kardexSeqRef.current) return
        if (!response.ok || !body?.ok) throw new Error("kardex_error")
        const lista = (body.data ?? []) as MovimientoView[]
        setKardexTraido({ phone, movimientos: lista })
        setKardexError(false)
      })
      .catch(() => {
        if (seq !== kardexSeqRef.current) return
        setKardexTraido({ phone, movimientos: [] })
        setKardexError(true)
      })
  }, [kardexTelefono])

  /* ------------------------------- canje ---------------------------------- */

  const [canjeCliente, setCanjeCliente] =
    React.useState<ClienteRecompensasView | null>(null)
  const [canjeandoId, setCanjeandoId] = React.useState<string | null>(null)

  const recompensasAlcanzables = React.useMemo(() => {
    if (!canjeCliente) return []
    return items
      .map((item) => ({
        item,
        estado: estadoDisponibilidad(item, {
          hoyIso: hoyIso ?? undefined,
          stock: item.stock,
          articuloActivo: item.articuloActivo,
        }),
      }))
      .filter(({ item, estado }) => estado.disponible && canjeCliente.puntos >= item.puntos)
      .sort((a, b) => a.item.puntos - b.item.puntos)
  }, [canjeCliente, items, hoyIso])

  const cerrarCanje = React.useCallback(() => {
    if (canjeandoId) return
    setCanjeCliente(null)
  }, [canjeandoId])

  const canjear = React.useCallback(
    async (item: RecompensaFila) => {
      if (!canjeCliente || canjeandoId) return
      setCanjeandoId(item.id)
      try {
        const response = await fetch("/api/recompensas/canjear", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone: canjeCliente.phone, recompensaId: item.id }),
        })
        const body = await leerRespuesta(response)
        if (!response.ok || !body?.ok) {
          toast.error(textoDeError(body, "No se pudo canjear la recompensa."))
          return
        }
        toast.success(`Canjeado: ${item.nombre}`)
        setCanjeCliente(null)
        router.refresh()
        if (!sinBusqueda) void loadClientes(terminoAplicado)
      } catch {
        toast.error("No se pudo canjear. Revisa tu conexión e intenta de nuevo.")
      } finally {
        setCanjeandoId(null)
      }
    },
    [canjeCliente, canjeandoId, loadClientes, router, sinBusqueda, terminoAplicado]
  )

  /* ------------------------------- ajuste ---------------------------------- */

  const [ajusteCliente, setAjusteCliente] =
    React.useState<ClienteRecompensasView | null>(null)
  const [ajusteDelta, setAjusteDelta] = React.useState("")
  const [ajusteMotivo, setAjusteMotivo] = React.useState("")
  const [guardandoAjuste, setGuardandoAjuste] = React.useState(false)

  const cerrarAjuste = React.useCallback(() => {
    if (guardandoAjuste) return
    setAjusteCliente(null)
    setAjusteDelta("")
    setAjusteMotivo("")
  }, [guardandoAjuste])

  const guardarAjuste = React.useCallback(async () => {
    if (!ajusteCliente || guardandoAjuste || !esPropietario) return
    const validacion = validarAjusteInput({
      phone: ajusteCliente.phone,
      delta: ajusteDelta === "" ? 0 : Number(ajusteDelta),
      motivo: ajusteMotivo,
    })
    if (!validacion.ok) {
      toast.error(validacion.error)
      return
    }
    setGuardandoAjuste(true)
    try {
      const response = await fetch("/api/recompensas/ajustar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validacion.valor),
      })
      const body = await leerRespuesta(response)
      if (!response.ok || !body?.ok) {
        toast.error(textoDeError(body, "No se pudo aplicar el ajuste."))
        return
      }
      toast.success("Ajuste registrado en el kardex")
      setAjusteCliente(null)
      setAjusteDelta("")
      setAjusteMotivo("")
      router.refresh()
      if (!sinBusqueda) void loadClientes(terminoAplicado)
    } catch {
      toast.error("No se pudo aplicar. Revisa tu conexión e intenta de nuevo.")
    } finally {
      setGuardandoAjuste(false)
    }
  }, [ajusteCliente, ajusteDelta, ajusteMotivo, esPropietario, guardandoAjuste, loadClientes, router, sinBusqueda, terminoAplicado])

  /* ------------------------------ realtime --------------------------------- */

  const alEventoRealtime = React.useCallback(
    (message: { kind: string }) => {
      if (message.kind === "articulos") {
        setCatalogo(null)
        return
      }
      // `recompensas`: el provider refresca el RSC y la adopción de arriba
      // actualiza catálogo/config/exclusiones. Con búsqueda de clientes
      // activa, el snapshot SIN filtrar no pisa los resultados: fetch propio.
      if (!sinBusqueda) void loadClientes(terminoAplicado)
    },
    [loadClientes, sinBusqueda, terminoAplicado]
  )
  useRealtimeEvent(["recompensas", "articulos"], alEventoRealtime)

  /* -------------------------------- render --------------------------------- */

  const programaActivo = config?.activo === true

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-1">
        <h2 className="text-xl font-semibold">Recompensas</h2>
        <InfoHint label="Más información sobre Recompensas" titulo="Recompensas">
          Programa de puntos: tus clientes acumulan puntos con cada pedido
          pagado (Pedidos) y los canjean en mostrador por artículos de tu
          catálogo. Consultar y canjear lo puede hacer cualquier usuario del
          negocio; la regla, el catálogo y los ajustes son del propietario.
        </InfoHint>
      </div>

      {cargaFallida ? (
        <Empty className="border-0 py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TriangleAlertIcon />
            </EmptyMedia>
            <EmptyTitle>No se pudo cargar Recompensas</EmptyTitle>
            <EmptyDescription>
              Revisa tu conexión e inténtalo de nuevo.
            </EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" onClick={() => router.refresh()}>
            Reintentar
          </Button>
        </Empty>
      ) : (
        <>
          {/* Tarjeta de la regla del programa (vista previa en vivo). */}
          <div className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">Programa de puntos</span>
                <span className="text-muted-foreground text-xs">
                  {programaActivo
                    ? "Activo: cada pedido pagado acredita puntos."
                    : "Apagado: no se acreditan puntos ni hay retroactividad al encenderlo."}
                </span>
              </div>
              <Switch
                checked={programaActivo}
                disabled={!esPropietario || guardandoRegla}
                onCheckedChange={(checked) => void guardarRegla(checked)}
                aria-label="Activar o apagar el programa de puntos"
              />
            </div>

            <div className="flex items-end gap-2">
              <div className="flex flex-1 flex-col gap-1.5">
                <label
                  htmlFor="divisor-puntos"
                  className="text-muted-foreground text-xs font-medium"
                >
                  Por cada cuánto se gana 1 punto
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id="divisor-puntos"
                    inputMode="decimal"
                    value={borradorDivisor}
                    disabled={!esPropietario || guardandoRegla}
                    onChange={(event) => setBorradorDivisor(event.target.value)}
                    onBlur={() => {
                      if (borradorDivisor.trim() !== String(divisorVigente)) {
                        void guardarRegla()
                      }
                    }}
                    className="w-28"
                    aria-label="Pesos por punto"
                  />
                  <span className="text-muted-foreground text-sm">MXN → 1 punto</span>
                </div>
              </div>
            </div>

            <div className="text-muted-foreground text-xs leading-snug">
              Compra de {dineroMxn(250)} →{" "}
              <span className="text-foreground font-medium tabular-nums">
                {Math.floor(Math.round(250 * 100) / Math.round(divisorVistaPrevia * 100)).toLocaleString("es-MX")} puntos
              </span>
              {puntoMasBarato ? (
                <>
                  {" · "}con {puntoMasBarato.puntos.toLocaleString("es-MX")} puntos
                  puede canjear {puntoMasBarato.nombre}
                </>
              ) : null}
            </div>
          </div>

          {esPropietario && inicial.afiliacion ? (
            <AfiliacionQrCard afiliacion={inicial.afiliacion} />
          ) : null}

          <Tabs
            value={tab}
            onValueChange={(v) =>
              setTab(v as "catalogo" | "promociones" | "clientes")
            }
          >
            <TabsList variant="line" className="w-full">
              <TabsTrigger value="catalogo">
                <GiftIcon /> Catálogo
              </TabsTrigger>
              <TabsTrigger value="promociones">
                <PercentIcon /> Promociones
              </TabsTrigger>
              <TabsTrigger value="clientes">
                <UsersIcon /> Clientes
              </TabsTrigger>
            </TabsList>

            {/* ============================ CATÁLOGO ============================ */}
            <TabsContent value="catalogo">
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <p className="text-muted-foreground text-xs tabular-nums">
                    {items.length.toLocaleString("es-MX")}{" "}
                    {items.length === 1 ? "recompensa" : "recompensas"}
                  </p>
                  {esPropietario ? (
                    <Button size="sm" className="ml-auto" onClick={abrirNueva}>
                      <PlusIcon aria-hidden="true" />
                      Nueva recompensa
                    </Button>
                  ) : null}
                </div>

                {items.length === 0 ? (
                  <Empty className="border-0 py-6">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <GiftIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        {programaActivo
                          ? "Sin recompensas todavía"
                          : "Tu programa está apagado"}
                      </EmptyTitle>
                      <EmptyDescription>
                        {programaActivo
                          ? esPropietario
                            ? "Elige un artículo del catálogo y asígnale un costo en puntos."
                            : "El propietario aún no define recompensas canjeables."
                          : esPropietario
                            ? "Activa el programa para que tus clientes empiecen a acumular puntos con cada pedido."
                            : "El propietario aún no activa el programa de puntos."}
                      </EmptyDescription>
                    </EmptyHeader>
                    {esPropietario ? (
                      programaActivo ? (
                        <Button onClick={abrirNueva}>
                          <PlusIcon aria-hidden="true" />
                          Nueva recompensa
                        </Button>
                      ) : (
                        <Button
                          onClick={() => void guardarRegla(true)}
                          disabled={guardandoRegla}
                        >
                          {guardandoRegla ? (
                            <>
                              <Spinner className="size-3.5" />
                              Activando…
                            </>
                          ) : (
                            "Activar programa"
                          )}
                        </Button>
                      )
                    ) : null}
                  </Empty>
                ) : items === null ? (
                  <div className="flex flex-col gap-3" aria-hidden>
                    <Skeleton className="h-14 w-full" />
                    <Skeleton className="h-14 w-full" />
                  </div>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {items.map((item) => {
                      const estado = estadoDisponibilidad(item, {
                        hoyIso: hoyIso ?? undefined,
                        stock: item.stock,
                        articuloActivo: item.articuloActivo,
                      })
                      return (
                        <li
                          key={item.id}
                          className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5"
                        >
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
                            <StarIcon className="size-4 text-warning-foreground" aria-hidden="true" />
                          </div>
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm font-medium">
                              {item.nombre}
                            </span>
                            <span className="text-muted-foreground truncate text-xs">
                              {item.sku}
                              {item.precioUnitario > 0
                                ? ` · ${dineroMxn(item.precioUnitario)}`
                                : ""}
                              {item.disponibilidad === "inventario"
                                ? ` · stock: ${Math.trunc(item.stock ?? 0).toLocaleString("es-MX")}`
                                : item.disponibilidad === "fecha"
                                  ? ` · ${item.desde} a ${item.hasta}`
                                  : ""}
                            </span>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <span className="text-sm font-semibold tabular-nums">
                              {item.puntos.toLocaleString("es-MX")} pts
                            </span>
                            <Badge
                              variant={BADGE_MOTIVO[estado.motivo]}
                            >
                              {motivoDisponibilidadEtiqueta(estado.motivo)}
                            </Badge>
                          </div>
                          {esPropietario ? (
                            <div className="flex shrink-0 items-center">
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="relative after:content-[''] after:absolute after:-inset-2"
                                onClick={() => abrirEdicion(item)}
                                aria-label={`Editar recompensa ${item.nombre}`}
                              >
                                <PencilIcon className="size-4" aria-hidden="true" />
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                )}

                {/* Exclusiones: artículos que NO acumulan. */}
                <Accordion
                  multiple={false}
                  value={exclusionesAbiertas ? ["exclusiones"] : []}
                  onValueChange={(value) =>
                    setExclusionesAbiertas(
                      Array.isArray(value) && value.includes("exclusiones")
                    )
                  }
                >
                  <AccordionItem value="exclusiones" className="border-b-0">
                    <AccordionTrigger className="py-3 text-sm font-medium">
                      Artículos que no acumulan puntos ({exclusiones.length})
                    </AccordionTrigger>
                    <AccordionContent className="flex flex-col gap-3">
                      {esPropietario ? (
                        <div className="flex flex-col gap-2">
                          <InputGroup className="rounded-lg">
                            <InputGroupAddon align="inline-start">
                              <SearchIcon aria-hidden="true" />
                            </InputGroupAddon>
                            <InputGroupInput
                              aria-label="Buscar artículo para excluir"
                              placeholder="Excluir un artículo…"
                              value={busquedaExclusion}
                              onChange={(event) => {
                                setBusquedaExclusion(event.target.value)
                                void buscarParaExcluir(event.target.value)
                              }}
                            />
                          </InputGroup>
                          {buscandoExclusion || resultadosExclusion.length > 0 ? (
                            resultadosExclusion.length > 0 ? (
                              <ul className="max-h-44 overflow-y-auto rounded-lg border">
                                {resultadosExclusion.map((articulo) => (
                                  <li key={articulo.id}>
                                    <button
                                      type="button"
                                      onClick={() => void agregarExclusion(articulo)}
                                      className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50"
                                    >
                                      <span className="flex min-w-0 flex-col">
                                        <span className="w-full truncate text-sm font-medium">
                                          {articulo.nombre}
                                        </span>
                                        <span className="text-muted-foreground w-full truncate text-xs">
                                          {articulo.sku}
                                        </span>
                                      </span>
                                      <PlusIcon className="size-4 shrink-0" aria-hidden="true" />
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-muted-foreground text-xs">
                                {busquedaExclusion.trim().length >= 2
                                  ? "Sin artículos con ese nombre o SKU."
                                  : "Escribe al menos 2 letras para buscar."}
                              </p>
                            )
                          ) : null}
                        </div>
                      ) : null}
                      {exclusiones.length === 0 ? (
                        <p className="text-muted-foreground text-xs">
                          Todos los artículos del pedido acumulan puntos.
                          {esPropietario
                            ? " Excluye aquí los que no quieras (por ejemplo, recargas de terceros)."
                            : ""}
                        </p>
                      ) : (
                        <ul className="flex flex-col gap-1.5">
                          {exclusiones.map((exclusion) => (
                            <li
                              key={exclusion.articuloId}
                              className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                            >
                              <div className="flex min-w-0 flex-col">
                                <span className="truncate text-sm font-medium">
                                  {exclusion.nombre}
                                </span>
                                <span className="text-muted-foreground truncate text-xs">
                                  {exclusion.sku}
                                </span>
                              </div>
                              {esPropietario ? (
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="relative after:content-[''] after:absolute after:-inset-2"
                                  onClick={() => void quitarExclusion(exclusion)}
                                  aria-label={`Volver a acumular: ${exclusion.nombre}`}
                                >
                                  <XIcon className="size-4" aria-hidden="true" />
                                </Button>
                              ) : (
                                <SlashIcon className="text-muted-foreground size-4" aria-hidden="true" />
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </div>
            </TabsContent>

            {/* ============================ CLIENTES ============================ */}
            <TabsContent value="promociones">
              <PromocionesPanel
                promociones={inicial.promociones}
                combos={inicial.combos}
                hoyIso={hoyIso}
                esPropietario={esPropietario}
                catalogo={catalogo}
                asegurarCatalogo={cargarCatalogo}
              />
            </TabsContent>

            <TabsContent value="clientes">
              <div className="flex flex-col gap-3">
                <InputGroup className="h-12 min-w-0 max-w-xs rounded-full border-0 bg-muted">
                  <InputGroupAddon align="inline-start" className="pl-3.5">
                    <SearchIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    aria-label="Buscar cliente por teléfono o nombre"
                    placeholder="Buscar por teléfono o nombre…"
                    value={busquedaClientes}
                    onChange={(event) => setBusquedaClientes(event.target.value)}
                    className="h-full text-base"
                  />
                  {busquedaClientes ? (
                    <InputGroupAddon align="inline-end" className="mr-0 pr-2.5">
                      <InputGroupButton
                        size="icon-sm"
                        className="size-9 rounded-full"
                        onClick={() => setBusquedaClientes("")}
                        aria-label="Limpiar búsqueda"
                      >
                        <XIcon aria-hidden="true" />
                      </InputGroupButton>
                    </InputGroupAddon>
                  ) : null}
                </InputGroup>

                <p className="text-muted-foreground text-xs tabular-nums">
                  {clientesTotal.toLocaleString("es-MX")}{" "}
                  {clientesTotal === 1 ? "cliente con puntos" : "clientes con puntos"}
                </p>

                {aviso ? (
                  <Alert variant="destructive">
                    <TriangleAlertIcon />
                    <AlertDescription>{aviso.texto}</AlertDescription>
                  </Alert>
                ) : null}

                {clientes.length === 0 ? (
                  <Empty className="border-0 py-6">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <UsersIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        {sinBusqueda
                          ? "Aún no hay clientes con puntos"
                          : "Sin clientes con esa búsqueda"}
                      </EmptyTitle>
                      <EmptyDescription>
                        {sinBusqueda
                          ? "Cuando un cliente pague su primer pedido, su WhatsApp aparecerá aquí con su saldo."
                          : "Prueba con otro teléfono o nombre."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <Accordion multiple className="flex flex-col gap-2">
                    {clientes.map((cliente) => (
                      <AccordionItem
                        key={cliente.phone}
                        value={cliente.phone}
                        className="rounded-lg border bg-card px-3"
                        onOpenChange={(open) =>
                          setKardexTelefono(open ? cliente.phone : null)
                        }
                      >
                        <AccordionTrigger className="gap-3 py-2.5 hover:no-underline">
                          <span className="flex min-w-0 flex-1 items-center gap-3 text-left">
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate text-sm font-medium">
                                {cliente.nombre ?? `+${cliente.phone}`}
                              </span>
                              <span className="text-muted-foreground truncate text-xs">
                                +{cliente.phone}
                                {etiquetaLealtad(cliente.lealtadStatus)
                                  ? ` · Lealtad: ${etiquetaLealtad(cliente.lealtadStatus)}`
                                  : ""}
                              </span>
                            </span>
                            <span className="shrink-0 text-sm font-semibold tabular-nums">
                              {cliente.puntos.toLocaleString("es-MX")} pts
                            </span>
                          </span>
                        </AccordionTrigger>
                        <AccordionContent className="flex flex-col gap-3 pb-3">
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              onClick={() => setCanjeCliente(cliente)}
                              disabled={cliente.puntos <= 0}
                            >
                              <GiftIcon aria-hidden="true" />
                              Canjear
                            </Button>
                            {esPropietario ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setAjusteCliente(cliente)}
                              >
                                Ajustar puntos
                              </Button>
                            ) : null}
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <span className="text-muted-foreground text-xs font-medium">
                              Historial de puntos
                            </span>
                            {kardexTelefono === cliente.phone &&
                            kardexTraido?.phone !== cliente.phone ? (
                              <p
                                role="status"
                                className="text-muted-foreground flex items-center gap-2 text-xs"
                              >
                                <Spinner className="size-3.5" />
                                Cargando…
                              </p>
                            ) : kardexTelefono === cliente.phone && kardexError ? (
                              <p className="text-destructive text-xs">
                                No se pudo cargar el historial. Intenta de nuevo.
                              </p>
                            ) : kardexTelefono === cliente.phone &&
                              (kardexTraido?.movimientos.length ?? 0) === 0 ? (
                              <p className="text-muted-foreground text-xs">
                                Sin movimientos registrados.
                              </p>
                            ) : kardexTelefono === cliente.phone ? (
                              <ul className="flex flex-col gap-1">
                                {(kardexTraido?.movimientos ?? []).map((movimiento) => (
                                  <li
                                    key={movimiento.id}
                                    className="flex items-center justify-between gap-2 border-b py-1.5 last:border-b-0"
                                  >
                                    <span className="flex min-w-0 flex-col">
                                      <span className="truncate text-xs font-medium">
                                        {movimiento.kind === "abono"
                                          ? "Compra (puntos ganados)"
                                          : movimiento.kind === "canje"
                                            ? `Canje: ${movimiento.recompensaNombre ?? "recompensa"}`
                                            : `Ajuste${movimiento.motivo ? `: ${movimiento.motivo}` : ""}`}
                                      </span>
                                      <span className="text-muted-foreground text-xs">
                                        {fechaCdmx(movimiento.createdAt)}
                                      </span>
                                    </span>
                                    <span
                                      className={
                                        movimiento.delta > 0
                                          ? "shrink-0 text-xs font-semibold tabular-nums text-success-foreground"
                                          : "shrink-0 text-xs font-semibold tabular-nums text-destructive"
                                      }
                                    >
                                      {movimiento.delta > 0 ? "+" : ""}
                                      {movimiento.delta.toLocaleString("es-MX")}
                                      {" → "}
                                      {movimiento.saldoDespues.toLocaleString("es-MX")}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                    ))}
                  </Accordion>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </>
      )}

      {/* ------------------------- sheet recompensa ------------------------- */}
      <Sheet
        open={sheetRecompensaAbierto}
        onOpenChange={(open) => {
          if (!open) cerrarSheetRecompensa()
        }}
      >
        <SheetContent side="bottom" className="mx-auto max-w-lg gap-0 rounded-t-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>
              {borrador?.id ? "Editar recompensa" : "Nueva recompensa"}
            </SheetTitle>
            <SheetDescription>
              Elige un artículo del catálogo y define su costo en puntos. El
              sugerido ya viene calculado (el doble de su precio) para que el
              canje nunca te genere pérdida.
            </SheetDescription>
          </SheetHeader>
          {borrador ? (
            <div className="flex flex-col gap-4 px-4 pb-6">
              {borrador.articuloId ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">
                      {borrador.articuloNombre}
                    </span>
                    <span className="text-muted-foreground truncate text-xs">
                      {borrador.articuloSku}
                    </span>
                  </div>
                  {borrador.id === null ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="relative after:absolute after:content-[''] after:-inset-2"
                      onClick={() =>
                        setBorrador((prev) =>
                          prev
                            ? { ...prev, articuloId: "", articuloNombre: "", articuloSku: "" }
                            : prev
                        )
                      }
                      aria-label="Cambiar artículo"
                    >
                      <XIcon className="size-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <InputGroup className="rounded-lg">
                    <InputGroupAddon align="inline-start">
                      <SearchIcon aria-hidden="true" />
                    </InputGroupAddon>
                    <InputGroupInput
                      aria-label="Buscar artículo del catálogo"
                      placeholder="Artículo del catálogo…"
                      value={busquedaArticulo}
                      onChange={(event) => setBusquedaArticulo(event.target.value)}
                    />
                  </InputGroup>
                  {catalogo === null ? (
                    <p
                      role="status"
                      className="text-muted-foreground flex items-center gap-2 text-sm"
                    >
                      <Spinner className="size-3.5" />
                      Cargando el catálogo…
                    </p>
                  ) : resultadosArticulo.length > 0 ? (
                    <ul className="max-h-56 overflow-y-auto rounded-lg border">
                      {resultadosArticulo.map((articulo) => (
                        <li key={articulo.id}>
                          <button
                            type="button"
                            onClick={() => elegirArticulo(articulo)}
                            className="flex min-h-11 w-full flex-col items-start gap-0.5 px-3 py-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50"
                          >
                            <span className="w-full truncate text-sm font-medium">
                              {articulo.nombre}
                            </span>
                            <span className="text-muted-foreground w-full truncate text-xs">
                              {articulo.sku} · {dineroMxn(articulo.precioUnitario)} · sugerido{" "}
                              {costoSugeridoEnPuntos(articulo.precioUnitario, divisorVistaPrevia)} pts
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground text-xs">
                      {busquedaArticulo.trim().length >= 2
                        ? "Sin artículos del catálogo con ese nombre o SKU."
                        : "Escribe al menos 2 letras para buscar en tu catálogo."}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label htmlFor="puntos-recompensa" className="text-xs font-medium">
                  Costo en puntos
                </label>
                <Input
                  id="puntos-recompensa"
                  inputMode="numeric"
                  placeholder="Ej. 50"
                  value={borrador.puntos}
                  onChange={(event) =>
                    setBorrador((prev) =>
                      prev ? { ...prev, puntos: event.target.value } : prev
                    )
                  }
                />
                {borrador.articuloId ? (
                  <p className="text-muted-foreground text-xs">
                    Equivale a {dineroMxn(equivalenteEnCompras(Number(borrador.puntos) || 0, divisorVistaPrevia))} de compras.
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium">Disponibilidad</label>
                <Select
                  value={borrador.disponibilidad}
                  onValueChange={(value) =>
                    setBorrador((prev) =>
                      prev
                        ? { ...prev, disponibilidad: (value ?? "indefinida") as DisponibilidadRecompensa }
                        : prev
                    )
                  }
                >
                  <SelectTrigger aria-label="Modo de disponibilidad">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="indefinida">Indefinida (siempre canjeable)</SelectItem>
                    <SelectItem value="inventario">Por inventario (descuenta del kardex)</SelectItem>
                    <SelectItem value="fecha">Por fecha (vigencia)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {borrador.disponibilidad === "fecha" ? (
                <div className="flex gap-2">
                  <div className="flex flex-1 flex-col gap-1.5">
                    <Input
                      aria-label="Desde"
                      type="date"
                      value={borrador.desde}
                      onChange={(event) =>
                        setBorrador((prev) =>
                          prev ? { ...prev, desde: event.target.value } : prev
                        )
                      }
                    />
                  </div>
                  <div className="flex flex-1 flex-col gap-1.5">
                    <Input
                      aria-label="Hasta"
                      type="date"
                      value={borrador.hasta}
                      onChange={(event) =>
                        setBorrador((prev) =>
                          prev ? { ...prev, hasta: event.target.value } : prev
                        )
                      }
                    />
                  </div>
                </div>
              ) : null}

              {borrador.disponibilidad === "inventario" ? (
                <p className="text-muted-foreground text-xs">
                  El canje descuenta 1 unidad del lote con la caducidad más
                  próxima (sin dañados ni vencidos). Agotado → la recompensa
                  se muestra como agotada sola.
                </p>
              ) : null}

              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-col">
                  <span className="text-sm font-medium">Activa</span>
                  <span className="text-muted-foreground text-xs">
                    Pausada no se puede canjear (pero conserva su costo).
                  </span>
                </div>
                <Switch
                  checked={borrador.activa}
                  onCheckedChange={(checked) =>
                    setBorrador((prev) => (prev ? { ...prev, activa: checked } : prev))
                  }
                  aria-label="Recompensa activa"
                />
              </div>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="w-1/2"
                  onClick={cerrarSheetRecompensa}
                  disabled={guardandoRecompensa}
                >
                  Cancelar
                </Button>
                <Button
                  className="w-1/2"
                  onClick={() => void guardarRecompensa()}
                  disabled={guardandoRecompensa || !borrador.articuloId}
                >
                  {guardandoRecompensa ? (
                    <>
                      <Spinner className="size-3.5" />
                      Guardando…
                    </>
                  ) : borrador.id ? (
                    "Guardar cambios"
                  ) : (
                    "Crear recompensa"
                  )}
                </Button>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* --------------------------- sheet canje ---------------------------- */}
      <Sheet
        open={canjeCliente !== null}
        onOpenChange={(open) => {
          if (!open) cerrarCanje()
        }}
      >
        <SheetContent side="bottom" className="mx-auto max-w-lg gap-0 rounded-t-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>Canjear recompensa</SheetTitle>
            <SheetDescription>
              {canjeCliente
                ? `${canjeCliente.nombre ?? `+${canjeCliente.phone}`} tiene ${canjeCliente.puntos.toLocaleString("es-MX")} puntos. Elige la recompensa: se descuentan al instante y el canje queda en el kardex.`
                : ""}
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-2 px-4 pb-6">
            {recompensasAlcanzables.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                El saldo del cliente no alcanza para ninguna recompensa
                disponible ahora mismo.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {recompensasAlcanzables.map(({ item }) => (
                  <li key={item.id}>
                    <Button
                      variant="outline"
                      className="h-auto w-full justify-between gap-3 px-3 py-2.5"
                      onClick={() => void canjear(item)}
                      disabled={canjeandoId !== null}
                    >
                      <span className="flex min-w-0 flex-col items-start">
                        <span className="w-full truncate text-sm font-medium">
                          {item.nombre}
                        </span>
                        <span className="text-muted-foreground w-full truncate text-xs">
                          {item.sku}
                          {item.disponibilidad === "inventario"
                            ? ` · quedan ${Math.trunc(item.stock ?? 0).toLocaleString("es-MX")}`
                            : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums">
                        {canjeandoId === item.id ? (
                          <Spinner className="size-4" />
                        ) : (
                          `${item.puntos.toLocaleString("es-MX")} pts`
                        )}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Button variant="ghost" onClick={cerrarCanje} disabled={canjeandoId !== null}>
              Cerrar
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* --------------------------- sheet ajuste ---------------------------- */}
      <Sheet
        open={ajusteCliente !== null}
        onOpenChange={(open) => {
          if (!open) cerrarAjuste()
        }}
      >
        <SheetContent side="bottom" className="mx-auto max-w-lg gap-0 rounded-t-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>Ajustar puntos</SheetTitle>
            <SheetDescription>
              {ajusteCliente
                ? `Corrección manual para ${ajusteCliente.nombre ?? `+${ajusteCliente.phone}`} (saldo actual: ${ajusteCliente.puntos.toLocaleString("es-MX")} puntos). El motivo queda registrado en el kardex.`
                : ""}
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 px-4 pb-6">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ajuste-delta" className="text-xs font-medium">
                Puntos a sumar o restar
              </label>
              <Input
                id="ajuste-delta"
                inputMode="numeric"
                placeholder="Ej. -5 o 10"
                value={ajusteDelta}
                onChange={(event) => setAjusteDelta(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ajuste-motivo" className="text-xs font-medium">
                Motivo (obligatorio)
              </label>
              <Input
                id="ajuste-motivo"
                placeholder="Ej. error de captura en mostrador"
                value={ajusteMotivo}
                maxLength={200}
                onChange={(event) => setAjusteMotivo(event.target.value)}
              />
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="w-1/2"
                onClick={cerrarAjuste}
                disabled={guardandoAjuste}
              >
                Cancelar
              </Button>
              <Button
                className="w-1/2"
                onClick={() => void guardarAjuste()}
                disabled={guardandoAjuste}
              >
                {guardandoAjuste ? (
                  <>
                    <Spinner className="size-3.5" />
                    Aplicando…
                  </>
                ) : (
                  "Aplicar ajuste"
                )}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}

/**
 * Tarjeta «QR de afiliación» (solo propietario): el QR de
 * `<slug>.recompensas.club` para el mostrador, el empaque o la mesa — el
 * cliente lo escanea, envía la solicitud por WhatsApp y queda afiliado (su
 * número es su folio). Copiar link / Compartir / Descargar y avisos
 * honestos: sin número de WhatsApp declarado el QR nadie lo atiende, y con
 * el programa apagado los puntos no se acreditan (la afiliación sí).
 */
function AfiliacionQrCard({ afiliacion }: { afiliacion: AfiliacionQrView }) {
  const [ocupado, setOcupado] = React.useState(false)

  const copiarLink = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(afiliacion.shortUrl)
      toast.success("El enlace de afiliación copiado")
    } catch {
      toast.error("No se pudo copiar el enlace")
    }
  }, [afiliacion.shortUrl])

  const compartir = React.useCallback(async () => {
    const datos: ShareData = {
      title: `QR de afiliación de ${afiliacion.negocio}`,
      text: `Únete al programa de recompensas de ${afiliacion.negocio}: escanea o abre este enlace y envía el mensaje listo.`,
      url: afiliacion.shortUrl,
    }
    try {
      if (typeof navigator.share === "function") {
        await navigator.share(datos)
        return
      }
      throw new Error("sin-soporte")
    } catch (error) {
      // El usuario canceló la hoja de compartir: no es un fallo.
      if (error instanceof DOMException && error.name === "AbortError") return
      await copiarLink()
    }
  }, [afiliacion.negocio, afiliacion.shortUrl, copiarLink])

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted"
        >
          <QrCodeIcon className="size-4 text-foreground" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium">QR de afiliación</span>
          <span className="text-muted-foreground text-xs leading-snug">
            Pónelo en tu mostrador, empaque o mesa: quien lo escanea se
            escribe por WhatsApp y queda afiliado — su número es su folio.
          </span>
        </div>
      </div>

      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={afiliacion.qrDataUrl}
          alt={`Código QR de afiliación de ${afiliacion.negocio} (${afiliacion.shortUrl})`}
          className="size-40 shrink-0 rounded-lg border bg-white"
          width={160}
          height={160}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <code className="truncate rounded-md bg-muted px-2 py-1 text-xs">
            {afiliacion.shortUrl}
          </code>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void copiarLink()}>
              <CopyIcon aria-hidden="true" />
              Copiar link
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={ocupado}
              onClick={() => {
                setOcupado(true)
                void compartir().finally(() => setOcupado(false))
              }}
            >
              <ShareIcon aria-hidden="true" />
              Compartir
            </Button>
            <a
              href={afiliacion.qrDataUrl}
              download={`QR-afiliacion-${afiliacion.slug}.png`}
              className="inline-flex h-8 items-center gap-2 rounded-md border border-input bg-background px-3 text-xs font-medium whitespace-nowrap transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <DownloadIcon aria-hidden="true" />
              Descargar
            </a>
          </div>
        </div>
      </div>

      {!afiliacion.numero ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>
            Falta el WhatsApp de tu negocio: sin número declarado, este QR
            abre un chat al que nadie responde. Decláralo en{" "}
            <span className="font-medium">Onboarding → paso 3</span>.
          </AlertDescription>
        </Alert>
      ) : null}
      {!afiliacion.programaActivo ? (
        <Alert variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>
            El programa de puntos está apagado: tus clientes pueden afiliarse,
            pero los puntos no se acreditan hasta que lo actives (regla de
            arriba).
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
