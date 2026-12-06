"use client"

import {
  useCallback,
  useDeferredValue,
  useMemo,
  useState,
  useTransition,
  type ReactNode,
} from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { useTable, type ColumnDef } from "@tanstack/react-table"
import {
  ChevronRightIcon,
  ChevronUpIcon,
  DownloadIcon,
  InfoIcon,
  MinusIcon,
  PlusIcon,
  QrCodeIcon,
  ReceiptTextIcon,
  SearchIcon,
  TicketIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { cn } from "cn"

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
  type DataGridFeatures,
} from "@/components/reui/data-grid/data-grid"
import { DataGridColumnHeader } from "@/components/reui/data-grid/data-grid-column-header"
import { DataGridPagination } from "@/components/reui/data-grid/data-grid-pagination"
import { DataGridScrollArea } from "@/components/reui/data-grid/data-grid-scroll-area"
import { DataGridTable } from "@/components/reui/data-grid/data-grid-table"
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
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import { Label } from "@/components/ui/label"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"

import { LinkCreadoDialog } from "@/components/herramientas/links-pago/link-creado-dialog"
import { ArticulosAccordion } from "@/components/herramientas/articulos/articulos-accordion"
import {
  cancelPaymentOrderAction,
  getPaymentOrderLinkAction,
  resolvePaymentOrderAction,
  type CreatedPaymentOrder,
} from "@/app/actions/links-pago"
import { createNotaDigitalAction } from "@/app/actions/nota-digital"
import {
  ARTICULOS_BUSQUEDA_MIN,
  normalizarTexto,
  type Articulo,
} from "@/lib/articulos"
import {
  paymentOrderMoney,
  paymentOrderStatusLabel,
} from "@/lib/links-pago"
import {
  ahorroDeLineas,
  calcularLinea,
  cantidadTexto,
  NOTA_MAX_RENGLONES,
  totalDeLineas,
  type NotaDigitalLinea,
  type NotaDigitalListItem,
} from "@/lib/nota-digital"
import {
  estadoPromocion,
  lineaDeArticulo,
  lineaDeCombo,
  type Combo,
  type PromocionArticulo,
} from "@/lib/promociones"

/*
 * Vista del módulo NOTA DIGITAL: el tendero arma una comanda desde el
 * catálogo (Alta de Artículos), con un solo paso crea el link corto spei.link
 * con QR y, cuando el depósito se acredita, el pagador recibe su nota
 * desglosada por WhatsApp. El ciclo completo se reutiliza de SPEILink.
 */

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Mexico_City",
})

const STATUS_BADGE: Record<
  NotaDigitalListItem["status"],
  { variant: "warning-light" | "success-light" | "destructive-light" | "secondary" }
> = {
  pending: { variant: "warning-light" },
  verifying: { variant: "warning-light" },
  paid: { variant: "success-light" },
  rejected: { variant: "destructive-light" },
  cancelled: { variant: "secondary" },
}

interface CartItem {
  /** Clave del renglón: `a:<id>` (artículo) o `c:<id>` (combo). */
  key: string
  articuloId: string | null
  comboId: string | null
  sku: string
  nombre: string
  um: string
  precioUnitario: number
  cantidad: number
}

interface NotaDigitalViewProps {
  initialNotas: NotaDigitalListItem[]
  /** Catálogo activo y disponible servido por la RSC; null = carga fallida. */
  initialArticulos: Articulo[] | null
  /** Promociones 2x1/3x2 vigentes del negocio (RSC). */
  initialPromociones: PromocionArticulo[]
  /** Combos/paquetes del negocio (RSC). */
  initialCombos: Combo[]
  isAdmin: boolean
  whatsappConfigured: boolean
  scanConfigured: boolean
}

function maskPhone(phone: string | null): string {
  if (!phone) return "—"
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}•••${phone.slice(-3)}`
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

/** Fila optimista para que la nota creada aparezca antes del RSC. */
function notaOptimista(
  order: CreatedPaymentOrder,
  lineas: NotaDigitalLinea[]
): NotaDigitalListItem {
  return {
    id: order.orderId,
    code: order.code,
    creatorUsername: null,
    clientId: null,
    clientName: null,
    amountMxn: order.amountMxn,
    note: null,
    origin: "nota",
    status: "pending",
    bank: order.bank,
    payerPhone: null,
    payerName: null,
    linkOpenedAt: null,
    payerBoundAt: null,
    ticketFileId: null,
    scanStatus: null,
    scanResult: null,
    resolvedAt: null,
    rejectionReason: null,
    createdAt: new Date().toISOString(),
    mpPaymentId: null,
    mpDepositAt: null,
    verifyingSince: null,
    depositChecks: 0,
    depositEscalatedAt: null,
    cardPaymentId: null,
    cardPaidAt: null,
    cardRequestedAt: null,
    items: lineas,
  }
}

export function NotaDigitalView({
  initialNotas,
  initialArticulos,
  initialPromociones,
  initialCombos,
  isAdmin,
  whatsappConfigured,
  scanConfigured,
}: NotaDigitalViewProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [tab, setTab] = useState<"crear" | "notas">("crear")

  const [notas, setNotas] = useState(initialNotas)
  const [serverNotas, setServerNotas] = useState(initialNotas)
  // Adopta el snapshot nuevo del servidor DURANTE el render (patrón de
  // links-pago-view): sin effects, router.refresh() del realtime 'payment_order'
  // trae la fila cambiada y la vista la pinta sin recargar.
  if (serverNotas !== initialNotas) {
    setServerNotas(initialNotas)
    setNotas(initialNotas)
  }

  const [articulos, setArticulos] = useState<Articulo[]>(initialArticulos ?? [])
  const [serverArticulos, setServerArticulos] = useState<Articulo[] | null>(
    initialArticulos
  )
  const catalogoFallido = initialArticulos === null
  // Adopción del snapshot de la RSC: el RealtimeProvider ya refresca la ruta
  // con cada evento `articulos`. El setState corre durante el render.
  if (serverArticulos !== initialArticulos) {
    setServerArticulos(initialArticulos)
    setArticulos(initialArticulos ?? [])
  }

  // Promociones (2x1/3x2) y combos del negocio: llegan por la RSC y se
  // adoptan en render cuando el provider refresca la ruta.
  const [serverPromos, setServerPromos] = useState(initialPromociones)
  const [promociones, setPromociones] = useState(initialPromociones)
  const [serverCombos, setServerCombos] = useState(initialCombos)
  const [combos, setCombos] = useState(initialCombos)
  if (serverPromos !== initialPromociones) {
    setServerPromos(initialPromociones)
    setPromociones(initialPromociones)
  }
  if (serverCombos !== initialCombos) {
    setServerCombos(initialCombos)
    setCombos(initialCombos)
  }

  const [busqueda, setBusqueda] = useState("")
  const terminoDiferido = useDeferredValue(busqueda)
  // Índice normalizado calculado UNA vez por catálogo: escribir no vuelve a
  // normalizar 5000 descripciones en cada tecla.
  const indiceBusqueda = useMemo(
    () =>
      articulos.map((articulo) => ({
        articulo,
        texto: normalizarTexto(
          `${articulo.nombre} ${articulo.sku} ${articulo.categoria ?? ""} ${articulo.descripcion}`
        ),
      })),
    [articulos]
  )
  const articulosFiltrados = useMemo(() => {
    const termino = normalizarTexto(terminoDiferido.trim())
    if (termino.length < ARTICULOS_BUSQUEDA_MIN) return articulos
    return indiceBusqueda
      .filter((entrada) => entrada.texto.includes(termino))
      .map((entrada) => entrada.articulo)
  }, [articulos, indiceBusqueda, terminoDiferido])
  const [cart, setCart] = useState<CartItem[]>([])
  // Orden en Bottom Sheet: la barra fija inferior (solo con artículos) la
  // abre; cerrada por defecto para no tapar el catálogo.
  const [ordenAbierta, setOrdenAbierta] = useState(false)
  const cantidadesEnComanda = useMemo(
    () =>
      new Map(
        cart
          .filter((item) => item.articuloId !== null)
          .map((item) => [item.articuloId as string, item.cantidad])
      ),
    [cart]
  )
  const cantidadEnComanda = useCallback(
    (id: string) => cantidadesEnComanda.get(id) ?? 0,
    [cantidadesEnComanda]
  )
  const [formError, setFormError] = useState<string | null>(null)
  const [created, setCreated] = useState<CreatedPaymentOrder | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null)
  const [rejectTarget, setRejectTarget] = useState<NotaDigitalListItem | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [cancelTarget, setCancelTarget] = useState<NotaDigitalListItem | null>(null)
  const [linkOrderId, setLinkOrderId] = useState<string | null>(null)
  // Ticket de compra de una nota pagada: la MISMA imagen JPEG que el pagador
  // recibe por WhatsApp al conciliarse el depósito (GET /api/nota-digital/
  // ticket). Se guarda como blob local para poder verla y descargarla.
  const [ticketOrderId, setTicketOrderId] = useState<string | null>(null)
  const [ticket, setTicket] = useState<{
    url: string
    name: string
    code: string
  } | null>(null)

  const agregarAlCarrito = useCallback((articulo: Articulo) => {
    if (cart.length >= NOTA_MAX_RENGLONES) {
      toast.error(`Una comanda puede tener hasta ${NOTA_MAX_RENGLONES} renglones.`)
      return
    }
    setCart((prev) => {
      // El artículo agregado (o re-agregado) sube hasta arriba de la lista:
      // queda primero en la orden y a mano para editar su cantidad.
      const key = `a:${articulo.id}`
      const existente = prev.find((item) => item.key === key)
      const resto = prev.filter((item) => item.key !== key)
      return [
        existente
          ? {
              ...existente,
              cantidad: Math.min(9999.999, existente.cantidad + 1),
            }
          : {
              key,
              articuloId: articulo.id,
              comboId: null,
              sku: articulo.sku,
              nombre: articulo.nombre,
              um: articulo.um,
              precioUnitario: articulo.precioUnitario,
              cantidad: 1,
            },
        ...resto,
      ]
    })
    setBusqueda("")
    setFormError(null)
  }, [cart])

  const agregarCombo = useCallback((combo: Combo) => {
    if (cart.length >= NOTA_MAX_RENGLONES) {
      toast.error(`Una comanda puede tener hasta ${NOTA_MAX_RENGLONES} renglones.`)
      return
    }
    setCart((prev) => {
      const key = `c:${combo.id}`
      const existente = prev.find((item) => item.key === key)
      const resto = prev.filter((item) => item.key !== key)
      return [
        existente
          ? { ...existente, cantidad: Math.min(9999.999, existente.cantidad + 1) }
          : {
              key,
              articuloId: null,
              comboId: combo.id,
              sku: "COMBO",
              nombre: combo.nombre,
              um: "paquete",
              precioUnitario: combo.precio,
              cantidad: 1,
            },
        ...resto,
      ]
    })
    setFormError(null)
  }, [cart])

  function cambiarCantidad(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((item) =>
          item.key === key
            ? {
                ...item,
                cantidad: Math.min(9999.999, Math.max(0, item.cantidad + delta)),
              }
            : item
        )
        .filter((item) => item.cantidad > 0)
    )
  }

  /** Combos que hoy se pueden vender (vigentes, con cupo y artículos activos). */
  const combosDisponibles = useMemo(
    () =>
      combos.filter((combo) =>
        estadoPromocion(
          {
            activa: combo.activo,
            desde: combo.desde,
            hasta: combo.hasta,
            unidadesMax: combo.unidadesMax,
            unidadesUsadas: combo.unidadesUsadas,
          },
          { articuloActivo: combo.items.every((item) => item.articuloActivo) }
        ).disponible
      ),
    [combos]
  )

  /** Etiqueta de la promoción vigente de un artículo («2x1») o null. */
  const promocionPorArticulo = useMemo(
    () => new Map(promociones.map((promo) => [promo.articuloId, promo])),
    [promociones]
  )
  const etiquetaPromocion = useCallback(
    (articuloId: string) => {
      const promo = promocionPorArticulo.get(articuloId)
      if (!promo) return null
      const estado = estadoPromocion(promo, { articuloActivo: promo.articuloActivo })
      return estado.disponible ? promo.etiqueta : null
    },
    [promocionPorArticulo]
  )

  // Renglones con la MISMA regla del servidor (src/lib/promociones): el
  // total que ve el tendero es el que se cobra al crear el link.
  const lineas = useMemo<NotaDigitalLinea[]>(
    () =>
      cart.map((item) => {
        if (item.comboId) {
          return lineaDeCombo({
            nombre: item.nombre,
            precio: item.precioUnitario,
            cantidad: item.cantidad,
          })
        }
        const promo = item.articuloId
          ? promocionPorArticulo.get(item.articuloId)
          : undefined
        const estado = promo
          ? estadoPromocion(promo, { articuloActivo: promo.articuloActivo })
          : null
        return lineaDeArticulo({
          sku: item.sku,
          nombre: item.nombre,
          um: item.um,
          precioUnitario: item.precioUnitario,
          cantidad: item.cantidad,
          promocion:
            promo && estado?.disponible
              ? {
                  lleva: promo.lleva,
                  paga: promo.paga,
                  unidadesRestantes: estado.unidadesRestantes,
                }
              : null,
        })
      }),
    [cart, promocionPorArticulo]
  )
  const ahorro = useMemo(() => ahorroDeLineas(lineas), [lineas])
  const total = useMemo(() => totalDeLineas(lineas), [lineas])
  const totalValido = Number.isFinite(total) && total >= 1 && total <= 50000
  const puedeCrear = cart.length > 0 && totalValido && whatsappConfigured

  function crearNota() {
    if (!puedeCrear) return
    const items = cart.map((item) =>
      item.comboId
        ? { comboId: item.comboId, cantidad: item.cantidad }
        : { articuloId: item.articuloId as string, cantidad: item.cantidad }
    )
    startTransition(async () => {
      const resultado = await createNotaDigitalAction({ items })
      if (resultado.error || !resultado.order) {
        const mensaje = resultado.error ?? "No se pudo crear la nota digital."
        setFormError(mensaje)
        toast.error(mensaje)
        return
      }
      setNotas((prev) => [notaOptimista(resultado.order!, lineas), ...prev])
      setCreated(resultado.order)
      setCart([])
      setOrdenAbierta(false)
      setFormError(null)
      router.refresh()
    })
  }

  const selected = notas.find((nota) => nota.id === selectedId) ?? null
  const activa =
    selected?.status === "pending" || selected?.status === "verifying"

  function abrirLink(nota: NotaDigitalListItem) {
    setLinkOrderId(nota.id)
    startTransition(async () => {
      const resultado = await getPaymentOrderLinkAction({ orderId: nota.id })
      setLinkOrderId(null)
      if (resultado.error || !resultado.order) {
        toast.error(resultado.error ?? "No se pudo abrir el link.")
        return
      }
      setSelectedId(null)
      setCreated(resultado.order)
    })
  }

  function resolver(nota: NotaDigitalListItem, decision: "approve" | "reject", reason?: string) {
    setBusyOrderId(nota.id)
    startTransition(async () => {
      const resultado = await resolvePaymentOrderAction({
        orderId: nota.id,
        decision,
        reason,
      })
      setBusyOrderId(null)
      if (resultado.error) {
        toast.error(resultado.error)
        return
      }
      toast.success(
        decision === "approve" ? "Nota marcada como pagada." : "Nota rechazada."
      )
      setRejectTarget(null)
      setRejectReason("")
      setSelectedId(null)
      router.refresh()
    })
  }

  function cancelar(nota: NotaDigitalListItem) {
    setBusyOrderId(nota.id)
    startTransition(async () => {
      const resultado = await cancelPaymentOrderAction({ orderId: nota.id })
      setBusyOrderId(null)
      if (resultado.error) {
        toast.error(resultado.error)
        return
      }
      toast.success("Nota cancelada.")
      setCancelTarget(null)
      setSelectedId(null)
      router.refresh()
    })
  }

  /** Abre el ticket de compra de una nota YA PAGADA (depósito conciliado). */
  async function verTicket(nota: NotaDigitalListItem) {
    setTicketOrderId(nota.id)
    try {
      const respuesta = await fetch(
        `/api/nota-digital/ticket?orderId=${encodeURIComponent(nota.id)}`
      )
      if (!respuesta.ok) {
        const cuerpo = (await respuesta.json().catch(() => null)) as {
          error?: { message?: string }
        } | null
        toast.error(
          cuerpo?.error?.message ?? "No se pudo generar el ticket de compra."
        )
        return
      }
      const blob = await respuesta.blob()
      const url = URL.createObjectURL(blob)
      if (ticket) URL.revokeObjectURL(ticket.url)
      setTicket({ url, name: `Ticket ${nota.code}.jpg`, code: nota.code })
      // El sheet de detalle se cierra ANTES de abrir el diálogo: nunca dos
      // overlays apilados (mismo criterio que QR/rechazar/cancelar).
      setSelectedId(null)
    } catch {
      toast.error("No se pudo generar el ticket de compra.")
    } finally {
      setTicketOrderId(null)
    }
  }

  function cerrarTicket() {
    if (ticket) URL.revokeObjectURL(ticket.url)
    setTicket(null)
  }

  const columnas = useMemo<ColumnDef<DataGridFeatures, NotaDigitalListItem>[]>(
    () => [
      {
        accessorKey: "code",
        id: "code",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Folio" />
        ),
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold tracking-wider">
            {row.original.code}
          </span>
        ),
        size: 100,
      },
      {
        accessorKey: "createdAt",
        id: "createdAt",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Fecha" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {dateFormatter.format(new Date(row.original.createdAt))}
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
        cell: ({ row }) => (
          <Badge variant={STATUS_BADGE[row.original.status].variant} size="sm">
            {paymentOrderStatusLabel(row.original.status)}
          </Badge>
        ),
        size: 150,
      },
      {
        accessorKey: "amountMxn",
        id: "amountMxn",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title="Total" />
        ),
        cell: ({ row }) => (
          <span className="tabular-nums font-medium">
            {paymentOrderMoney(row.original.amountMxn)}
          </span>
        ),
        size: 130,
      },
      {
        id: "payerPhone",
        header: "Pagador",
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {maskPhone(row.original.payerPhone)}
          </span>
        ),
        size: 140,
      },
      {
        id: "renglones",
        header: "Renglones",
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs tabular-nums">
            {row.original.items.length}
          </span>
        ),
        size: 100,
      },
      {
        id: "detalle",
        header: "",
        cell: ({ row }) => (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Ver detalle de la nota ${row.original.code}`}
            className="relative after:content-[''] after:absolute after:-inset-2"
            onClick={(event) => {
              event.stopPropagation()
              setSelectedId(row.original.id)
            }}
          >
            <ChevronRightIcon />
          </Button>
        ),
        size: 60,
      },
    ],
    []
  )

  const table = useTable({
    features: dataGridFeatures,
    columns: columnas,
    data: notas,
    getRowId: (nota: NotaDigitalListItem) => nota.id,
    initialState: { pagination: { pageIndex: 0, pageSize: 100 } },
  })

  return (
    <>
      <Tabs value={tab} onValueChange={(v) => setTab(v as "crear" | "notas")}>
        <TabsList variant="line" className="mb-4 w-full">
          <TabsTrigger value="crear">
            <PlusIcon /> Crear
          </TabsTrigger>
          <TabsTrigger value="notas">
            <ReceiptTextIcon /> Pedidos
          </TabsTrigger>
        </TabsList>

        <TabsContent value="crear">
          <div
            className={cn(
              "flex flex-col gap-4",
              // Espacio para la barra fija de la orden cuando hay artículos.
              cart.length > 0 && "pb-24"
            )}
          >
            {/* Buscador pegajoso: el catálogo scrollea por debajo y la
                búsqueda queda siempre a mano. */}
            <div className="bg-background sticky top-0 z-20 -mx-4 px-4 pt-1 pb-2 md:-mx-6 md:px-6">
              <InputGroup className="h-12 w-full rounded-full border-0 bg-muted">
                <InputGroupAddon align="inline-start" className="pl-3.5">
                  <SearchIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id="buscar-articulo-nota"
                  aria-label="Buscar artículos o servicios del catálogo"
                  placeholder="Busca por nombre, SKU, categoría o descripción"
                  value={busqueda}
                  onChange={(event) => setBusqueda(event.target.value)}
                  className="h-full text-base"
                />
                {busqueda ? (
                  <InputGroupAddon align="inline-end" className="mr-0 pr-2.5">
                    <InputGroupButton
                      size="icon-sm"
                      className="size-9 rounded-full"
                      onClick={() => setBusqueda("")}
                      aria-label="Limpiar búsqueda"
                    >
                      <XIcon aria-hidden="true" />
                    </InputGroupButton>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>
            </div>

            {combosDisponibles.length > 0 &&
            busqueda.trim().length < ARTICULOS_BUSQUEDA_MIN ? (
              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">Combos</h3>
                <ul className="flex flex-col gap-2">
                  {combosDisponibles.map((combo) => (
                    <li key={combo.id}>
                      <button
                        type="button"
                        onClick={() => agregarCombo(combo)}
                        aria-label={`Agregar el combo ${combo.nombre} a la orden`}
                        className="bg-card flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium break-words">
                              {combo.nombre}
                            </span>
                            <Badge variant="info-light" size="sm">
                              Combo
                            </Badge>
                          </span>
                          <span className="text-muted-foreground line-clamp-2 text-xs">
                            {combo.items
                              .map(
                                (item) =>
                                  `${cantidadTexto(item.cantidad)}× ${item.nombre}`
                              )
                              .join(" + ")}
                            {" · "}
                            {paymentOrderMoney(combo.precio)}
                            {combo.ahorro > 0
                              ? ` (ahorra ${paymentOrderMoney(combo.ahorro)})`
                              : ""}
                          </span>
                        </div>
                        <span
                          aria-hidden="true"
                          className="bg-muted text-foreground flex size-9 shrink-0 items-center justify-center rounded-full"
                        >
                          <PlusIcon className="size-5" />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {catalogoFallido ? (
              <Empty className="border-0 py-6">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <TriangleAlertIcon />
                  </EmptyMedia>
                  <EmptyTitle>No se pudo cargar el catálogo</EmptyTitle>
                  <EmptyDescription>
                    Revisa tu conexión e inténtalo de nuevo.
                  </EmptyDescription>
                </EmptyHeader>
                <Button variant="outline" onClick={() => router.refresh()}>
                  Reintentar
                </Button>
              </Empty>
            ) : articulos.length === 0 ? (
              <Empty className="border-0 py-6">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ReceiptTextIcon />
                  </EmptyMedia>
                  <EmptyTitle>Sin artículos en el catálogo</EmptyTitle>
                  <EmptyDescription>
                    Da de alta tus productos o servicios en
                    Artículos/Servicios para poder armar la comanda.
                  </EmptyDescription>
                </EmptyHeader>
                <Button
                  variant="outline"
                  onClick={() => router.push("/modulos/alta-de-articulos")}
                >
                  Ir a Artículos/Servicios
                </Button>
              </Empty>
            ) : articulosFiltrados.length === 0 ? (
              <p role="status" className="text-muted-foreground text-sm">
                Ningún artículo coincide con «{busqueda.trim()}».
              </p>
            ) : (
              <ArticulosAccordion
                articulos={articulosFiltrados}
                modo="seleccion"
                onAgregar={agregarAlCarrito}
                cantidadEnComanda={cantidadEnComanda}
                etiquetaPromocion={etiquetaPromocion}
                sinDivideres
              />
            )}

            {cart.length > 0 ? (
              // Barra fija de la orden: resumen siempre visible y acceso al
              // sheet en la zona del pulgar, por encima de la barra de
              // navegación (token del shell; 0 px con el teclado abierto).
              <div className="fixed inset-x-0 bottom-[var(--shell-bottom-nav-space)] z-30 px-4 pb-3">
                <button
                  type="button"
                  onClick={() => setOrdenAbierta(true)}
                  aria-label={`Abrir la orden: ${cart.length} ${
                    cart.length === 1 ? "renglón" : "renglones"
                  }, total ${paymentOrderMoney(total)}`}
                  className="bg-foreground text-background mx-auto flex w-full max-w-2xl items-center justify-between gap-3 rounded-full py-3 pr-4 pl-5 text-left shadow-lg transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ReceiptTextIcon
                      aria-hidden="true"
                      className="size-5 shrink-0"
                    />
                    <span className="truncate text-sm font-semibold">
                      Orden · {cart.length}
                    </span>
                    <span className="shrink-0 text-base font-bold tabular-nums">
                      {paymentOrderMoney(total)}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-sm font-medium">
                    Ver orden
                    <ChevronUpIcon aria-hidden="true" className="size-4" />
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        </TabsContent>

        <TabsContent value="notas">
          <div className="flex flex-col gap-4">
            <div className="flex flex-row items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">
                Mis notas digitales
                {notas.length > 0 && (
                  <span className="ml-2 font-normal text-muted-foreground text-sm">
                    {notas.length}
                  </span>
                )}
              </h2>
              <InfoHint
                label="Más información sobre el listado de notas"
                titulo="Mis notas digitales"
              >
                Folio, estado y total de cada comanda. Toca una fila para ver
                el desglose y sus acciones.
              </InfoHint>
            </div>
            <DataGrid
              table={table}
              recordCount={notas.length}
              onRowClick={(nota) => setSelectedId(nota.id)}
              tableLayout={{ dense: true }}
              emptyMessage="Aún no hay notas digitales. Crea la primera en «Crear»."
            >
              <DataGridContainer>
                <DataGridScrollArea>
                  <DataGridTable />
                </DataGridScrollArea>
              </DataGridContainer>
              <div className="px-0 pb-3">
                <DataGridPagination />
              </div>
            </DataGrid>
          </div>
        </TabsContent>
      </Tabs>

      <Sheet
        open={ordenAbierta}
        onOpenChange={setOrdenAbierta}
      >
        <SheetContent side="bottom" className="mx-auto max-w-lg gap-0 rounded-t-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>Orden</SheetTitle>
            <SheetDescription>
              {cart.length === 0
                ? "Sin artículos todavía"
                : `${cart.length} ${
                    cart.length === 1 ? "renglón" : "renglones"
                  } · ${paymentOrderMoney(total)}`}
            </SheetDescription>
          </SheetHeader>

          <div className="max-h-[70dvh] overflow-y-auto px-4 pb-2">
            <div className="flex justify-end pb-1">
              <InfoHint
                label="Más información sobre la orden"
                titulo="Orden"
              >
                Toca el + de un artículo del catálogo para agregarlo a la orden
                con una unidad y ajusta las cantidades aquí. Al crear el link
                de pago, el pagador recibe su nota desglosada por WhatsApp
                cuando se confirme el depósito.
              </InfoHint>
            </div>
            {cart.length === 0 ? (
              <Empty className="border-0 py-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ReceiptTextIcon />
                  </EmptyMedia>
                  <EmptyTitle>Aún no hay artículos</EmptyTitle>
                  <EmptyDescription>
                    Toca el + de un artículo o servicio del catálogo para
                    agregarlo a la orden.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="flex flex-col gap-2">
                {cart.map((item, indice) => {
                  const linea = lineas[indice]
                  return (
                    <li
                      key={item.key}
                      className="bg-muted/50 flex flex-col gap-3 rounded-lg p-3 sm:flex-row sm:items-center sm:gap-4"
                    >
                      <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium leading-snug break-words">
                              {item.nombre}
                            </span>
                            {linea?.promocion ? (
                              <Badge variant="info-light" size="sm">
                                {linea.promocion}
                              </Badge>
                            ) : null}
                          </span>
                          <span className="text-muted-foreground mt-0.5 block text-xs">
                            {item.sku} · {paymentOrderMoney(item.precioUnitario)}{" "}
                            c/u
                            {linea?.promocion &&
                            (linea.unidadesBonificadas ?? 0) > 0
                              ? ` · ${cantidadTexto(linea.unidadesBonificadas ?? 0)} de regalo`
                              : ""}
                          </span>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Quitar ${item.nombre} de la orden`}
                          className="relative after:content-[''] after:absolute after:-inset-2 shrink-0"
                          onClick={() =>
                            setCart((prev) =>
                              prev.filter((cartItem) => cartItem.key !== item.key)
                            )
                          }
                        >
                          <Trash2Icon />
                        </Button>
                      </div>

                      <div className="flex items-center justify-between gap-3 sm:justify-end sm:gap-4">
                        <InputGroup className="h-10 w-36 shrink-0">
                          <InputGroupButton
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Quitar una unidad de ${item.nombre}`}
                            className="relative after:content-[''] after:absolute after:-inset-2"
                            onClick={() => cambiarCantidad(item.key, -1)}
                          >
                            <MinusIcon />
                          </InputGroupButton>
                          <InputGroupInput
                            type="number"
                            min="0.001"
                            max="9999.999"
                            step="0.1"
                            value={String(item.cantidad)}
                            aria-label={`Cantidad de ${item.nombre}`}
                            className="text-center tabular-nums"
                            onChange={(event) => {
                              const valor = Number(event.target.value)
                              if (!Number.isFinite(valor)) return
                              const cantidad = Math.min(9999.999, Math.max(0, valor))
                              setCart((prev) =>
                                prev
                                  .map((cartItem) =>
                                    cartItem.key === item.key
                                      ? { ...cartItem, cantidad }
                                      : cartItem
                                  )
                                  .filter((cartItem) => cartItem.cantidad > 0)
                              )
                            }}
                          />
                          <InputGroupButton
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Agregar una unidad de ${item.nombre}`}
                            className="relative after:content-[''] after:absolute after:-inset-2"
                            onClick={() => cambiarCantidad(item.key, 1)}
                          >
                            <PlusIcon />
                          </InputGroupButton>
                        </InputGroup>
                        <span className="shrink-0 text-right text-base font-semibold tabular-nums">
                          {linea?.importeBruto != null &&
                          linea.importeBruto > linea.importeLinea ? (
                            <span className="text-muted-foreground mr-2 text-xs line-through">
                              {paymentOrderMoney(linea.importeBruto)}
                            </span>
                          ) : null}
                          {paymentOrderMoney(
                            linea
                              ? linea.importeLinea
                              : calcularLinea(item.precioUnitario, item.cantidad)
                          )}
                        </span>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}

            {formError ? (
              <Alert variant="destructive" className="mt-3">
                <TriangleAlertIcon />
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            {!whatsappConfigured ? (
              <Alert className="mt-3">
                <TriangleAlertIcon />
                <AlertTitle>Canal no vinculado</AlertTitle>
                <AlertDescription>
                  Vincula el WhatsApp de tu negocio en Módulos → WhatsApp para
                  poder crear notas digitales.
                </AlertDescription>
              </Alert>
            ) : null}
          </div>

          <SheetFooter>
            <div className="flex flex-col gap-1">
              {ahorro > 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground text-sm">
                    Ahorro por promoción
                  </span>
                  <span className="text-success-foreground text-sm font-medium tabular-nums">
                    −{paymentOrderMoney(ahorro)}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground text-sm">Total</span>
                <span className="text-lg font-semibold tabular-nums">
                  {paymentOrderMoney(total)}
                </span>
              </div>
            </div>
            <Button
              size="lg"
              className="w-full"
              onClick={crearNota}
              disabled={!puedeCrear || isPending}
            >
              {isPending && cart.length > 0 ? "Creando…" : "Crear link de pago"}
            </Button>
            {!scanConfigured ? (
              <span className="text-muted-foreground text-xs">
                Sin modelo de lectura de comprobantes, las notas quedan en
                revisión manual para que las confirmes desde el detalle.
              </span>
            ) : null}
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null)
        }}
      >
        <SheetContent side="bottom" className="mx-auto max-w-lg gap-0 rounded-t-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>Nota {selected?.code}</SheetTitle>
            <SheetDescription>
              {selected ? dateFormatter.format(new Date(selected.createdAt)) : ""} ·{" "}
              {isAdmin && selected?.creatorUsername
                ? `${selected.creatorUsername} · `
                : ""}
              {selected && (
                <Badge
                  variant={STATUS_BADGE[selected.status].variant}
                  size="sm"
                >
                  {paymentOrderStatusLabel(selected.status)}
                </Badge>
              )}
            </SheetDescription>
          </SheetHeader>

          <div className="max-h-[70dvh] overflow-y-auto px-4 pb-2">
            {selected && selected.items.length === 0 ? (
              <Skeleton className="h-20 w-full" aria-hidden />
            ) : (
              <ul className="flex flex-col divide-y">
                {selected?.items.map((linea, indice) => (
                  <li
                    key={`${linea.sku}-${indice}`}
                    className="flex items-start justify-between gap-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium leading-snug break-words">
                        {cantidadTexto(linea.cantidad)} {linea.um} × {linea.nombre}
                        {linea.promocion ? ` (${linea.promocion})` : ""}
                      </p>
                      <p className="text-muted-foreground mt-0.5 text-xs">
                        {paymentOrderMoney(linea.precioUnitario)} c/u
                        {linea.importeBruto != null &&
                        linea.importeBruto > linea.importeLinea
                          ? ` · antes ${paymentOrderMoney(linea.importeBruto)}`
                          : ""}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {paymentOrderMoney(linea.importeLinea)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {selected && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 mt-2">
                <span className="text-muted-foreground text-sm">
                  Pagador: {maskPhone(selected.payerPhone)}
                </span>
                <span className="text-lg font-semibold tabular-nums">
                  {paymentOrderMoney(selected.amountMxn)}
                </span>
              </div>
            )}
            {selected?.cardPaymentId ? (
              <p className="text-muted-foreground mt-1.5 text-sm">
                Método de pago: Tarjeta (MP #{selected.cardPaymentId})
              </p>
            ) : selected?.cardRequestedAt &&
              (selected.status === "pending" || selected.status === "verifying") ? (
              <p className="text-muted-foreground mt-1.5 text-sm">
                Link de tarjeta enviado el{" "}
                {dateFormatter.format(new Date(selected.cardRequestedAt))}
              </p>
            ) : null}
          </div>

          <SheetFooter>
            {activa && (
              <>
                <Button
                  variant="outline"
                  size="lg"
                  className="w-full"
                  onClick={() => abrirLink(selected!)}
                  disabled={linkOrderId === selected!.id || isPending}
                >
                  <QrCodeIcon data-icon="inline-start" />
                  {linkOrderId === selected!.id ? "Cargando…" : "Ver QR y link"}
                </Button>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="lg"
                    className="flex-1"
                    onClick={() => {
                      setRejectReason("")
                      setRejectTarget(selected!)
                      setSelectedId(null)
                    }}
                    disabled={busyOrderId === selected!.id || isPending}
                  >
                    Rechazar
                  </Button>
                  <Button
                    size="lg"
                    className="flex-1"
                    onClick={() => resolver(selected!, "approve")}
                    disabled={busyOrderId === selected!.id || isPending}
                  >
                    Marcar pagada
                  </Button>
                </div>
                <Button
                  variant="ghost"
                  size="lg"
                  className="w-full"
                  onClick={() => {
                    setCancelTarget(selected!)
                    setSelectedId(null)
                  }}
                  disabled={busyOrderId === selected!.id || isPending}
                >
                  Cancelar
                </Button>
              </>
            )}
            {selected?.status === "paid" && (
              <Button
                variant="outline"
                size="lg"
                className="w-full"
                onClick={() => verTicket(selected)}
                disabled={ticketOrderId === selected.id}
              >
                <TicketIcon data-icon="inline-start" />
                {ticketOrderId === selected.id ? "Generando…" : "Ver ticket"}
              </Button>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <LinkCreadoDialog
        order={created}
        origin="nota"
        onClose={() => setCreated(null)}
      />

      <Dialog
        open={ticket !== null}
        onOpenChange={(open) => {
          if (!open) cerrarTicket()
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ticket {ticket?.code}</DialogTitle>
            <DialogDescription>
              Es el mismo comprobante que el pagador recibe por WhatsApp cuando
              su depósito queda confirmado.
            </DialogDescription>
          </DialogHeader>
          {ticket ? (
            <div className="flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- JPEG generado en el servidor y servido como blob; el optimizador de next/image no aplica */}
              <img
                src={ticket.url}
                alt={`Ticket de compra de la nota ${ticket.code}`}
                className="max-h-[60dvh] w-auto rounded-lg border"
              />
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" size="lg" onClick={cerrarTicket}>
              Cerrar
            </Button>
            {ticket ? (
              <Button
                size="lg"
                render={<a href={ticket.url} download={ticket.name} />}
              >
                <DownloadIcon data-icon="inline-start" />
                Descargar
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={rejectTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rechazar la nota {rejectTarget?.code}</AlertDialogTitle>
            <AlertDialogDescription>
              El pagador será avisado por WhatsApp. Describe el motivo para que
              pueda corregir su pago.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="motivo-rechazo-nota">Motivo</Label>
            <Input
              id="motivo-rechazo-nota"
              value={rejectReason}
              maxLength={300}
              placeholder="Ej. El comprobante no coincide con el monto"
              onChange={(event) => setRejectReason(event.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (rejectTarget) resolver(rejectTarget, "reject", rejectReason)
              }}
            >
              Rechazar nota
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar la nota {cancelTarget?.code}</AlertDialogTitle>
            <AlertDialogDescription>
              El código quedará libre. El pagador que llegue tarde verá que la
              nota ya no está activa. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Volver</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (cancelTarget) cancelar(cancelTarget)
              }}
            >
              Cancelar nota
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
