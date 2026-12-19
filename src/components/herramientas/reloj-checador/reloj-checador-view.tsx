"use client"

import * as React from "react"

import { toast } from "sonner"
import {
  ClockIcon,
  DownloadIcon,
  InfoIcon,
  MapPinIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  UserPlusIcon,
  XIcon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/reui/alert"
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
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useRealtimeEvent } from "@/hooks/use-realtime"
import {
  RELOJ_LISTA_DEFAULT,
  RELOJ_RADIO_DEFAULT_M,
  TEXTO_ENLACE_SIN_COORDENADAS,
  enlaceMapaReloj,
  esEnlaceCortoMapa,
  esEnlaceMapa,
  extraerCoordenadasDeMapa,
  metodoEtiqueta,
  type FilaBitacora,
} from "@/lib/reloj-checador"

/*
 * Vista del módulo «Reloj checador» (Lite ENTRADA/SALIDA): puntos de acceso
 * con ubicación y radio de geocerca, y bitácora de registros. El trabajador
 * comparte su UBICACIÓN EN TIEMPO REAL por WhatsApp y escribe ENTRADA o
 * SALIDA (el servidor registra en el punto más cercano dentro de su radio).
 * El propietario configura los puntos, ve toda la bitácora, verifica la
 * cadena de integridad, descarga el PDF y registra a mano (con tipo); una
 * sucursal con el módulo visible solo ve SUS registros (sin PDF ni
 * configuración).
 */

export interface PuntoView {
  id: string
  codigo: string
  nombre: string
  lat: number | null
  lng: number | null
  radioM: number
  activo: boolean
  version: number
  createdAt: string
  updatedAt: string
}

/** Trabajador del diálogo de registro manual (cuentas con WhatsApp). */
export interface TrabajadorView {
  id: string
  username: string
  nombre: string | null
  whatsappPhone: string
}

interface Props {
  esPropietario: boolean
  puntosIniciales: PuntoView[] | null
  bitacoraInicial: FilaBitacora[] | null
  totalTenant: number | null
}

/** Burbuja de información local (patrón Artículos/Pedidos/Inventario). */
function InfoHint({
  label,
  titulo,
  children,
}: {
  label: string
  titulo: string
  children: React.ReactNode
}) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={label}
        className="relative inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none after:absolute after:-inset-2 after:content-['']"
      >
        <InfoIcon className="size-4" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-w-[16rem]">
        <PopoverHeader>
          <PopoverTitle>{titulo}</PopoverTitle>
        </PopoverHeader>
        <PopoverDescription>{children}</PopoverDescription>
      </PopoverContent>
    </Popover>
  )
}

type Aviso = { texto: string } | null

/** Fila de la bitácora tal como llega de la API (misma forma del dominio). */
type FilaApi = FilaBitacora

/** Respuesta de /api/reloj-checador/cadena/verificar (porción). */
interface VerificacionCadenaView {
  ok: boolean
  total: number
  completa: boolean
  ultimoId: string | null
  primerError: string | null
  ancla: { ultimoId: string | null; ultimoHash: string | null; total: number; podados: number } | null
}

interface FiltrosEstado {
  nombre: string
  desde: string
  hasta: string
  punto: string
  metodo: string
  tipo: string
  soloAnomalias: boolean
}

const FILTROS_VACIOS: FiltrosEstado = {
  nombre: "",
  desde: "",
  hasta: "",
  punto: "all",
  metodo: "all",
  tipo: "all",
  soloAnomalias: false,
}

function queryDe(filtros: FiltrosEstado): string {
  const params = new URLSearchParams()
  if (filtros.nombre.trim().length >= 2) params.set("nombre", filtros.nombre.trim())
  if (filtros.desde) params.set("desde", filtros.desde)
  if (filtros.hasta) params.set("hasta", filtros.hasta)
  if (filtros.punto !== "all") params.set("punto", filtros.punto)
  if (filtros.metodo !== "all") params.set("metodo", filtros.metodo)
  if (filtros.tipo !== "all") params.set("tipo", filtros.tipo)
  if (filtros.soloAnomalias) params.set("soloAnomalias", "1")
  return params.toString()
}

export function RelojChecadorView({
  esPropietario,
  puntosIniciales,
  bitacoraInicial,
  totalTenant,
}: Props) {
  const [tab, setTab] = React.useState<string>("puntos")

  /* ------------------------------- puntos -------------------------------- */

  // Adopción del snapshot RSC en RENDER (sin effects; regla de la casa).
  const [servidorPuntos, setServidorPuntos] = React.useState(puntosIniciales)
  const [puntos, setPuntos] = React.useState(puntosIniciales)
  if (servidorPuntos !== puntosIniciales) {
    setServidorPuntos(puntosIniciales)
    setPuntos(puntosIniciales)
  }

  const [puntosCargando, setPuntosCargando] = React.useState(false)
  const [puntoEditado, setPuntoEditado] = React.useState<PuntoView | null>(null)
  const [sheetPunto, setSheetPunto] = React.useState(false)
  const [nombrePunto, setNombrePunto] = React.useState("")
  const [latPunto, setLatPunto] = React.useState("")
  const [lngPunto, setLngPunto] = React.useState("")
  const [radioPunto, setRadioPunto] = React.useState(String(RELOJ_RADIO_DEFAULT_M))
  const [activoPunto, setActivoPunto] = React.useState(true)
  const [errorPunto, setErrorPunto] = React.useState<Aviso>(null)
  const [guardandoPunto, setGuardandoPunto] = React.useState(false)
  // Campo asistido: el enlace de Google Maps llena lat/lng sin escribirlas.
  const [enlaceMapa, setEnlaceMapa] = React.useState("")
  const [extrayendoMapa, setExtrayendoMapa] = React.useState(false)
  const [avisoEnlace, setAvisoEnlace] = React.useState<{
    texto: string
    tipo: "ok" | "error"
  } | null>(null)
  const ultimoEnlaceResueltoRef = React.useRef("")

  const abrirNuevoPunto = () => {
    setPuntoEditado(null)
    setNombrePunto("")
    setLatPunto("")
    setLngPunto("")
    setRadioPunto(String(RELOJ_RADIO_DEFAULT_M))
    setActivoPunto(true)
    setErrorPunto(null)
    setEnlaceMapa("")
    setAvisoEnlace(null)
    ultimoEnlaceResueltoRef.current = ""
    setSheetPunto(true)
  }

  const abrirEditarPunto = (punto: PuntoView) => {
    setPuntoEditado(punto)
    setNombrePunto(punto.nombre)
    setLatPunto(punto.lat === null ? "" : String(punto.lat))
    setLngPunto(punto.lng === null ? "" : String(punto.lng))
    setRadioPunto(String(punto.radioM))
    setActivoPunto(punto.activo)
    setErrorPunto(null)
    setEnlaceMapa("")
    setAvisoEnlace(null)
    ultimoEnlaceResueltoRef.current = ""
    setSheetPunto(true)
  }

  /**
   * Extracción del enlace: los LARGOS se parsean en el cliente (las
   * coordenadas viajan DENTRO de la URL: determinista, sin red); los CORTOS
   * (maps.app.goo.gl) se resuelven en el servidor (redirect del acortador).
   * Solo lo que tiene FORMA de enlace de Maps dispara la extracción.
   */
  const alCambiarEnlace = (valor: string) => {
    setEnlaceMapa(valor)
    setAvisoEnlace(null)
    const texto = valor.trim()
    if (texto.length === 0) return

    if (esEnlaceCortoMapa(texto)) {
      // Enlace corto COMPLETO (el pegado llega en un solo onChange): una
      // llamada por valor distinto, jamás por tecla.
      const completo =
        /^https?:\/\/maps\.app\.goo\.gl\/[A-Za-z0-9_-]{4,}\/?$/i.test(texto) ||
        /^https?:\/\/goo\.gl\/maps\/[A-Za-z0-9_-]{4,}\/?$/i.test(texto)
      if (!completo || ultimoEnlaceResueltoRef.current === texto) return
      ultimoEnlaceResueltoRef.current = texto
      setExtrayendoMapa(true)
      fetch("/api/reloj-checador/mapa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enlace: texto }),
      })
        .then(async (res) => {
          const json = (await res.json()) as {
            ok: boolean
            data?: { lat: number; lng: number; fuente: string }
            error?: { message?: string }
          }
          if (res.ok && json.ok && json.data) {
            setLatPunto(String(json.data.lat))
            setLngPunto(String(json.data.lng))
            setAvisoEnlace({
              tipo: "ok",
              texto: "Coordenadas tomadas del enlace.",
            })
          } else {
            setAvisoEnlace({
              tipo: "error",
              texto: json.error?.message ?? TEXTO_ENLACE_SIN_COORDENADAS,
            })
          }
        })
        .catch(() => {
          setAvisoEnlace({
            tipo: "error",
            texto: "No se pudo resolver el enlace; revisa tu conexión.",
          })
        })
        .finally(() => setExtrayendoMapa(false))
      return
    }

    if (esEnlaceMapa(texto)) {
      const coords = extraerCoordenadasDeMapa(texto)
      if (coords) {
        setLatPunto(String(coords.lat))
        setLngPunto(String(coords.lng))
        setAvisoEnlace({
          tipo: "ok",
          texto:
            coords.fuente === "marcador"
              ? "Coordenadas del lugar tomadas del enlace."
              : "Coordenadas del centro del mapa tomadas del enlace.",
        })
      } else {
        setAvisoEnlace({ tipo: "error", texto: TEXTO_ENLACE_SIN_COORDENADAS })
      }
    }
  }

  const recargarPuntos = async (): Promise<boolean> => {
    setPuntosCargando(true)
    try {
      const res = await fetch("/api/reloj-checador/puntos", { cache: "no-store" })
      const json = (await res.json()) as {
        ok: boolean
        data?: { items: PuntoView[] }
      }
      if (!res.ok || !json.ok || !json.data) throw new Error("fallo")
      setPuntos(json.data.items)
      return true
    } catch {
      toast.error("No se pudo cargar la lista de puntos.")
      return false
    } finally {
      setPuntosCargando(false)
    }
  }

  const guardarPunto = async () => {
    const lat = latPunto.trim() === "" ? null : Number(latPunto.trim())
    const lng = lngPunto.trim() === "" ? null : Number(lngPunto.trim())
    const radioCrudo = Number(radioPunto.trim())
    // Coordenadas OBLIGATORIAS para activar (misma regla del dominio): sin
    // QR ya no hay vía de registro sin ubicación. Error INLINE, no aviso.
    if (activoPunto && (lat === null || lng === null)) {
      setErrorPunto({
        texto:
          "Para activar el punto necesitas sus coordenadas: pega el enlace de Google Maps o escríbelas a mano. Sin ubicación no hay geocerca con qué registrar; guarda el punto inactivo si aún no las tienes.",
      })
      return
    }
    const cuerpo = {
      nombre: nombrePunto,
      lat,
      lng,
      radioM: Number.isFinite(radioCrudo) && radioPunto.trim() !== "" ? radioCrudo : RELOJ_RADIO_DEFAULT_M,
      activo: activoPunto,
      ...(puntoEditado ? { version: puntoEditado.version } : {}),
    }
    setGuardandoPunto(true)
    setErrorPunto(null)
    try {
      const res = await fetch(
        puntoEditado
          ? `/api/reloj-checador/puntos/${puntoEditado.id}`
          : "/api/reloj-checador/puntos",
        {
          method: puntoEditado ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(cuerpo),
        }
      )
      const json = (await res.json()) as {
        ok: boolean
        error?: { code: string; message: string; details?: { punto?: PuntoView } }
        data?: PuntoView
      }
      if (!res.ok || !json.ok || !json.data) {
        if (json.error?.code === "version_conflict" && json.error.details?.punto) {
          setPuntoEditado(json.error.details.punto)
          setErrorPunto({
            texto: "El punto cambió en otro dispositivo. Revisa los datos y vuelve a guardar.",
          })
          await recargarPuntos()
          return
        }
        setErrorPunto({ texto: json.error?.message ?? "No se pudo guardar el punto." })
        return
      }
      toast.success(puntoEditado ? "Punto actualizado." : "Punto creado.")
      setSheetPunto(false)
      await recargarPuntos()
    } catch {
      setErrorPunto({ texto: "No se pudo guardar el punto; revisa tu conexión." })
    } finally {
      setGuardandoPunto(false)
    }
  }

  /* ------------------------------ bitácora ------------------------------- */

  const [servidorBitacora, setServidorBitacora] = React.useState(bitacoraInicial)
  const [filas, setFilas] = React.useState<FilaApi[]>(bitacoraInicial ?? [])
  if (servidorBitacora !== bitacoraInicial) {
    setServidorBitacora(bitacoraInicial)
    setFilas(bitacoraInicial ?? [])
  }

  const [filtros, setFiltros] = React.useState<FiltrosEstado>(FILTROS_VACIOS)
  const [busqueda, setBusqueda] = React.useState("")
  const [cargandoBitacora, setCargandoBitacora] = React.useState(false)
  const [errorBitacora, setErrorBitacora] = React.useState(false)
  const [total, setTotal] = React.useState<number | null>(null)
  const [totalTenantEstado, setTotalTenantEstado] = React.useState(totalTenant)
  const seqRef = React.useRef(0)
  // El ref lo sincroniza un efecto: durante el render se lee el estado.
  const filtrosRef = React.useRef<FiltrosEstado>(filtros)
  React.useEffect(() => {
    filtrosRef.current = filtros
  }, [filtros])

  const cargarBitacora = React.useCallback(
    async (base: FiltrosEstado, offset: number): Promise<void> => {
      const seq = ++seqRef.current
      setCargandoBitacora(offset === 0)
      if (offset === 0) setErrorBitacora(false)
      try {
        const params = queryDe(base)
        const url = `/api/reloj-checador/bitacora?${params}${params ? "&" : ""}limit=${RELOJ_LISTA_DEFAULT}&offset=${offset}`
        const res = await fetch(url, { cache: "no-store" })
        const json = (await res.json()) as {
          ok: boolean
          data?: { items: FilaApi[]; total: number; totalTenant: number }
        }
        if (!res.ok || !json.ok || !json.data) throw new Error("fallo")
        if (seq !== seqRef.current) return
        setTotal(json.data.total)
        setTotalTenantEstado(json.data.totalTenant)
        setFilas((previas) =>
          offset === 0 ? json.data!.items : [...previas, ...json.data!.items]
        )
      } catch {
        if (seq !== seqRef.current) return
        if (offset === 0) {
          setErrorBitacora(true)
          setFilas([])
          setTotal(null)
        } else {
          toast.error("No se pudo cargar más registros.")
        }
      } finally {
        if (seq === seqRef.current) setCargandoBitacora(false)
      }
    },
    []
  )

  // Búsqueda con debounce + filtros: un cambio dispara recarga acotada.
  React.useEffect(() => {
    const base: FiltrosEstado = { ...filtros, nombre: busqueda }
    const timer = window.setTimeout(() => {
      void cargarBitacora(base, 0)
    }, 300)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busqueda, filtros.desde, filtros.hasta, filtros.punto, filtros.metodo, filtros.tipo, filtros.soloAnomalias, cargarBitacora])

  useRealtimeEvent(["reloj_checador"], () => {
    if (document.hidden) return
    void cargarBitacora(filtrosRef.current, 0)
    if (esPropietario) void recargarPuntos()
  })

  const enBusqueda = filtros !== FILTROS_VACIOS || busqueda.length > 0
  const limpiarFiltros = () => {
    setBusqueda("")
    setFiltros(FILTROS_VACIOS)
  }

  const queryPdf = queryDe(filtros)
  const urlPdf = `/api/reloj-checador/bitacora.pdf${queryPdf ? `?${queryPdf}` : ""}`

  /* ---------------------- verificación de cadena (dueño) ------------------- */

  const [verificandoCadena, setVerificandoCadena] = React.useState(false)
  const [resultadoCadena, setResultadoCadena] = React.useState<{
    ok: boolean
    texto: string
  } | null>(null)

  const verificarCadenaAccion = async (desde: string | null): Promise<void> => {
    setVerificandoCadena(true)
    setResultadoCadena(null)
    try {
      let cursor = desde
      let ultima: VerificacionCadenaView | null = null
      for (let porcion = 0; porcion < 50; porcion++) {
        const res = await fetch(
          `/api/reloj-checador/cadena/verificar${cursor ? `?desde=${cursor}` : ""}`,
          { cache: "no-store" }
        )
        const json = (await res.json()) as {
          ok: boolean
          data?: VerificacionCadenaView
          error?: { message?: string }
        }
        if (!res.ok || !json.ok || !json.data) {
          throw new Error(json.error?.message ?? "fallo")
        }
        ultima = json.data
        if (!json.data.ok || !json.data.completa || json.data.ultimoId === null) break
        cursor = json.data.ultimoId
      }
      if (!ultima) throw new Error("sin_respuesta")
      setResultadoCadena({
        ok: ultima.ok,
        texto: ultima.ok
          ? `Cadena verificada: ${ultima.total.toLocaleString("es-MX")} registro${ultima.total === 1 ? "" : "s"}${ultima.ancla && ultima.ancla.podados > 0 ? ` · ${ultima.ancla.podados.toLocaleString("es-MX")} podados antes del ancla` : ""}${ultima.completa ? "" : " (porción parcial)"}`
          : `Cadena CON DEFECTO: ${ultima.primerError ?? "desconocido"}`,
      })
    } catch {
      setResultadoCadena({
        ok: false,
        texto: "No se pudo verificar la cadena; inténtalo de nuevo.",
      })
    } finally {
      setVerificandoCadena(false)
    }
  }

  // La lista puede venir null (fallo de carga): los Select nunca rompen.
  const puntosSeguros = puntos ?? []

  const avisoTope =
    totalTenantEstado !== null &&
    totalTenantEstado >= 200_000
      ? `La bitácora está cerca de su límite (${totalTenantEstado.toLocaleString("es-MX")} de 250,000 registros); los más viejos se irán borrando. Descarga el PDF antes de que se pierdan.`
      : null

  /* ------------------------ registro manual (dueño) ----------------------- */

  const [sheetManual, setSheetManual] = React.useState(false)
  const [trabajadores, setTrabajadores] = React.useState<TrabajadorView[] | null>(null)
  const [trabajadoresCargando, setTrabajadoresCargando] = React.useState(false)
  const [trabajadorId, setTrabajadorId] = React.useState("")
  const [puntoManualId, setPuntoManualId] = React.useState("")
  const [tipoManual, setTipoManual] = React.useState<"entrada" | "salida">("entrada")
  const [motivoManual, setMotivoManual] = React.useState("")
  const [errorManual, setErrorManual] = React.useState<Aviso>(null)
  const [guardandoManual, setGuardandoManual] = React.useState(false)

  const abrirRegistroManual = () => {
    setTrabajadorId("")
    setPuntoManualId("")
    setTipoManual("entrada")
    setMotivoManual("")
    setErrorManual(null)
    setTrabajadores(null)
    setSheetManual(true)
    setTrabajadoresCargando(true)
    fetch("/api/reloj-checador/trabajadores", { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json()) as {
          ok: boolean
          data?: { items: TrabajadorView[] }
        }
        if (!res.ok || !json.ok || !json.data) throw new Error("fallo")
        setTrabajadores(json.data.items)
      })
      .catch(() => {
        setTrabajadores([])
        toast.error("No se pudo cargar la lista de trabajadores.")
      })
      .finally(() => setTrabajadoresCargando(false))
  }

  const guardarRegistroManual = async () => {
    const motivoLimpio = motivoManual.trim()
    setErrorManual(null)
    if (trabajadorId === "" || puntoManualId === "") {
      setErrorManual({ texto: "Elige el trabajador y el punto de acceso." })
      return
    }
    if (motivoLimpio.length < 1 || motivoLimpio.length > 200) {
      setErrorManual({ texto: "Escribe el motivo (obligatorio, hasta 200 caracteres)." })
      return
    }
    setGuardandoManual(true)
    try {
      const res = await fetch("/api/reloj-checador/registro-manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: trabajadorId,
          puntoId: puntoManualId,
          tipo: tipoManual,
          motivo: motivoLimpio,
        }),
      })
      const json = (await res.json()) as {
        ok: boolean
        error?: { message: string }
        data?: { folio: string }
      }
      if (!res.ok || !json.ok || !json.data) {
        setErrorManual({ texto: json.error?.message ?? "No se pudo registrar el acceso." })
        return
      }
      toast.success(`Acceso registrado (folio ${json.data.folio}).`)
      setSheetManual(false)
    } catch {
      setErrorManual({ texto: "No se pudo registrar; revisa tu conexión." })
    } finally {
      setGuardandoManual(false)
    }
  }

  const puntosActivosManual = puntosSeguros.filter((punto) => punto.activo)

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2 className="text-xl font-semibold tracking-tight">
          Reloj checador
        </h2>
        <InfoHint label="Más información sobre el reloj checador" titulo="Reloj checador">
          Crea un punto de acceso con su ubicación (enlace de Google Maps) y
          su radio. El trabajador comparte su UBICACIÓN EN TIEMPO REAL desde
          WhatsApp —estando dentro del radio del punto— y escribe ENTRADA o
          SALIDA para registrar; sin ubicación en vivo vigente (más de 15
          minutos) el servidor responde con la guía en lugar de registrar.
          El mismo tipo en menos de 15 minutos cuenta como duplicado y hay al
          menos un minuto entre registros. La ubicación ayuda a comprobar
          dónde estaba el teléfono, pero no es una garantía de presencia: si
          un trabajador no puede compartirla, puedes registrarlo a mano con
          el botón «Registrar manualmente».
        </InfoHint>
      </div>

      <Tabs value={tab} onValueChange={(valor) => setTab(valor)} className="w-full">
        <TabsList variant="line" className="w-full">
          <TabsTrigger value="puntos">Puntos de acceso</TabsTrigger>
          <TabsTrigger value="bitacora">Bitácora</TabsTrigger>
        </TabsList>

        {/* ------------------------- Puntos de acceso ------------------------ */}
        <TabsContent value="puntos" className="flex flex-col gap-3">
          {esPropietario ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button size="lg" onClick={abrirNuevoPunto}>
                <PlusIcon aria-hidden="true" />
                Nuevo punto
              </Button>
            </div>
          ) : null}

          {puntosIniciales === null ? (
            <Alert variant="destructive">
              <AlertDescription className="flex items-center justify-between gap-2">
                No se pudo cargar la lista de puntos.
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void recargarPuntos()}
                >
                  Reintentar
                </Button>
              </AlertDescription>
            </Alert>
          ) : puntosCargando ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : puntosSeguros.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ClockIcon />
                </EmptyMedia>
                <EmptyTitle>Sin puntos de acceso</EmptyTitle>
                <EmptyDescription>
                  Crea el punto de la entrada (por ejemplo «Recepción») con su
                  enlace de Google Maps: el trabajador comparte su ubicación
                  en tiempo real por WhatsApp dentro del radio y escribe
                  ENTRADA o SALIDA para registrar.
                </EmptyDescription>
              </EmptyHeader>
              {esPropietario ? (
                <Button size="lg" onClick={abrirNuevoPunto}>
                  <PlusIcon aria-hidden="true" />
                  Nuevo punto
                </Button>
              ) : null}
            </Empty>
          ) : (
            <ul className="flex flex-col gap-2">
              {puntosSeguros.map((punto) => {
                const enlace =
                  punto.lat !== null && punto.lng !== null
                    ? enlaceMapaReloj(punto.lat, punto.lng)
                    : null
                return (
                  <li
                    key={punto.id}
                    className="flex flex-col gap-2 rounded-xl border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-medium break-words">
                          {punto.nombre}
                        </span>
                        {punto.activo ? (
                          <Badge variant="success-light">Activo</Badge>
                        ) : (
                          <Badge variant="warning-light">Inactivo</Badge>
                        )}
                        {punto.lat === null || punto.lng === null ? (
                          <Badge variant="warning-light">Falta ubicación</Badge>
                        ) : null}
                      </div>
                      <div className="text-muted-foreground text-sm">
                        Código <span className="font-mono">{punto.codigo}</span>
                        {" · "}Radio {punto.radioM} m
                        {enlace ? (
                          <>
                            {" · "}
                            <a
                              href={enlace}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
                            >
                              <MapPinIcon className="size-3.5" aria-hidden="true" />
                              Ver en mapa
                            </a>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {esPropietario ? (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Editar ${punto.nombre}`}
                          onClick={() => abrirEditarPunto(punto)}
                          className="relative after:absolute after:-inset-2 after:content-['']"
                        >
                          <PencilIcon aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </TabsContent>

        {/* ------------------------------ Bitácora --------------------------- */}
        <TabsContent value="bitacora" className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <InputGroup className="h-12 min-w-0 max-w-xs flex-1 rounded-full border-0 bg-muted">
              <InputGroupAddon align="inline-start" className="pl-3.5">
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="Buscar por nombre…"
                aria-label="Buscar registros por nombre"
                value={busqueda}
                onChange={(evento) => setBusqueda(evento.target.value)}
                className="h-full text-base"
              />
              {busqueda ? (
                <InputGroupAddon align="inline-end" className="mr-0 pr-2.5">
                  <InputGroupButton
                    size="icon-sm"
                    className="size-9 rounded-full"
                    aria-label="Limpiar búsqueda"
                    onClick={() => setBusqueda("")}
                  >
                    <XIcon aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>
              ) : null}
            </InputGroup>
            {esPropietario ? (
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <Button size="lg" variant="outline" onClick={abrirRegistroManual}>
                  <UserPlusIcon aria-hidden="true" />
                  <span className="hidden sm:inline">Registrar manualmente</span>
                  <span className="sm:hidden">Manual</span>
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  render={<a href={urlPdf} />}
                >
                  <DownloadIcon aria-hidden="true" />
                  PDF
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Switch
                id="reloj-solo-anomalias"
                checked={filtros.soloAnomalias}
                onCheckedChange={(valor) =>
                  setFiltros((previo) => ({ ...previo, soloAnomalias: valor === true }))
                }
              />
              <Label htmlFor="reloj-solo-anomalias" className="text-sm">
                Solo filas con anomalías
              </Label>
            </div>
            {esPropietario ? (
              <Button
                size="sm"
                variant="outline"
                disabled={verificandoCadena}
                onClick={() => void verificarCadenaAccion(null)}
              >
                <ShieldCheckIcon aria-hidden="true" />
                {verificandoCadena ? "Verificando…" : "Verificar cadena"}
              </Button>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <div className="flex flex-col gap-1">
              <Label htmlFor="reloj-desde" className="text-muted-foreground text-xs">
                Desde
              </Label>
              <Input
                id="reloj-desde"
                type="date"
                value={filtros.desde}
                onChange={(evento) =>
                  setFiltros((previo) => ({ ...previo, desde: evento.target.value }))
                }
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="reloj-hasta" className="text-muted-foreground text-xs">
                Hasta
              </Label>
              <Input
                id="reloj-hasta"
                type="date"
                value={filtros.hasta}
                onChange={(evento) =>
                  setFiltros((previo) => ({ ...previo, hasta: evento.target.value }))
                }
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label className="text-muted-foreground text-xs">Punto</Label>
              <Select
                value={filtros.punto}
                onValueChange={(valor) =>
                  setFiltros((previo) => ({ ...previo, punto: valor ?? "all" }))
                }
                items={[
                  { value: "all", label: "Todos" },
                  ...puntosSeguros.map((punto) => ({
                    value: punto.id,
                    label: punto.nombre,
                  })),
                ]}
              >
                <SelectTrigger aria-label="Filtrar por punto de acceso">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {puntosSeguros.map((punto) => (
                    <SelectItem key={punto.id} value={punto.id}>
                      {punto.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label className="text-muted-foreground text-xs">Método</Label>
              <Select
                value={filtros.metodo}
                onValueChange={(valor) =>
                  setFiltros((previo) => ({ ...previo, metodo: valor ?? "all" }))
                }
                items={[
                  { value: "all", label: "Todos" },
                  { value: "qr", label: "QR" },
                  { value: "ubicacion", label: "Ubicación" },
                  { value: "manual", label: "Manual" },
                  { value: "kiosco", label: "Kiosco" },
                ]}
              >
                <SelectTrigger aria-label="Filtrar por método">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="qr">QR</SelectItem>
                  <SelectItem value="ubicacion">Ubicación</SelectItem>
                  <SelectItem value="manual">Manual</SelectItem>
                  <SelectItem value="kiosco">Kiosco</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label className="text-muted-foreground text-xs">Tipo</Label>
              <Select
                value={filtros.tipo}
                onValueChange={(valor) =>
                  setFiltros((previo) => ({ ...previo, tipo: valor ?? "all" }))
                }
                items={[
                  { value: "all", label: "Todos" },
                  { value: "entrada", label: "Entrada" },
                  { value: "salida", label: "Salida" },
                ]}
              >
                <SelectTrigger aria-label="Filtrar por tipo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="entrada">Entrada</SelectItem>
                  <SelectItem value="salida">Salida</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {avisoTope ? (
            <Alert variant="warning">
              <AlertDescription>{avisoTope}</AlertDescription>
            </Alert>
          ) : null}

          {cargandoBitacora ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : errorBitacora ? (
            <Alert variant="destructive">
              <AlertDescription className="flex items-center justify-between gap-2">
                No se pudo cargar la bitácora.
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void cargarBitacora(filtrosRef.current, 0)}
                >
                  Reintentar
                </Button>
              </AlertDescription>
            </Alert>
          ) : filas.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ClockIcon />
                </EmptyMedia>
                <EmptyTitle>Sin registros</EmptyTitle>
                <EmptyDescription>
                  {enBusqueda
                    ? "Ningún registro coincide con los filtros actuales."
                    : esPropietario
                      ? "Cuando un trabajador comparta su ubicación en tiempo real por WhatsApp y escriba ENTRADA o SALIDA dentro del radio de un punto, el acceso aparecerá aquí."
                      : "Cuando compartas tu ubicación en tiempo real por WhatsApp y escribas ENTRADA o SALIDA dentro del radio de un punto, tus accesos aparecerán aquí."}
                </EmptyDescription>
              </EmptyHeader>
              {enBusqueda ? (
                <Button variant="outline" size="lg" onClick={limpiarFiltros}>
                  Limpiar filtros
                </Button>
              ) : null}
            </Empty>
          ) : (
            <>
              <p className="text-muted-foreground text-xs">
                {total !== null
                  ? `${total.toLocaleString("es-MX")} registro${total === 1 ? "" : "s"}${esPropietario ? "" : " tuyos"}`
                  : `${filas.length.toLocaleString("es-MX")} registro${filas.length === 1 ? "" : "s"}`}
              </p>
              <ul className="flex flex-col gap-2">
                {filas.map((fila) => {
                  const enlace = fila.enlaceMapa
                  const etiqueta =
                    fila.origenCoordenadas === "punto"
                      ? "punto de acceso"
                      : fila.origenCoordenadas === "trabajador"
                        ? "trabajador"
                        : null
                  const distancia =
                    fila.distanciaM !== null ? ` · a ${Math.round(fila.distanciaM)} m` : ""
                  const precision =
                    fila.precisionM !== null ? ` (±${Math.round(fila.precisionM)} m GPS)` : ""
  return (
                    <li
                      key={fila.id}
                      className="flex flex-col gap-1 rounded-xl border bg-card px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">
                          {fila.fechaCdmx} · {fila.horaCdmx}
                        </span>
                        <Badge
                          variant={
                            fila.metodo === "qr"
                              ? "info-light"
                              : fila.metodo === "manual"
                                ? "warning-light"
                                : fila.metodo === "kiosco"
                                  ? "primary-light"
                                  : "secondary"
                          }
                        >
                          {metodoEtiqueta(fila.metodo)}
                        </Badge>
                        {fila.tipo ? (
                          <Badge
                            variant={
                              fila.tipo === "entrada"
                                ? "success-light"
                                : "info-light"
                            }
                          >
                            {fila.tipo === "entrada" ? "Entrada" : "Salida"}
                          </Badge>
                        ) : null}
                        {fila.nivel !== null ? (
                          <Badge
                            variant={
                              fila.nivel === "blindado"
                                ? "success-light"
                                : "secondary"
                            }
                          >
                            {fila.nivel === "blindado" ? "Blindado" : fila.nivel}
                          </Badge>
                        ) : null}
                        {fila.fueraDeRadio ? (
                          <Badge variant="warning-light">Fuera de radio</Badge>
                        ) : null}
                        {fila.anomalias.length > 0 ? (
                          <Badge variant="warning-light">
                            Anomalías: {fila.anomalias.join(", ")}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="text-sm break-words">
                        {fila.usuario}
                        {fila.username ? (
                          <span className="text-muted-foreground"> · {fila.username}</span>
                        ) : null}
                      </div>
                      <div className="text-muted-foreground text-sm break-words">
                        {fila.puntoNombre ?? (fila.metodo === "ubicacion" ? "Ubicación libre" : "—")}
                        {fila.metodo === "qr" ? ` · folio ${fila.folio}` : ""}
                      </div>
                      {fila.motivoManual ? (
                        <div className="text-muted-foreground text-sm break-words">
                          Motivo: {fila.motivoManual}
                        </div>
                      ) : null}
                      <div className="text-muted-foreground text-sm">
                        {fila.telefonoVisible}
                        {enlace ? (
                          <>
                            {" · "}
                            <a
                              href={enlace}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary underline-offset-2 hover:underline"
                            >
                              {fila.lat !== null && fila.lng !== null
                                ? `${fila.lat.toFixed(4)}, ${fila.lng.toFixed(4)}`
                                : "Ver en mapa"}
                              {etiqueta ? ` (${etiqueta})` : ""}
                            </a>
                          </>
                        ) : null}
                        {distancia}
                        {precision}
                      </div>
                    </li>
                  )
                })}
              </ul>
              {filas.length < (total ?? filas.length) ? (
                <div className="flex justify-center">
                  <Button
                    variant="outline"
                    size="lg"
                    disabled={cargandoBitacora}
                    onClick={() => void cargarBitacora(filtrosRef.current, filas.length)}
                  >
                    {cargandoBitacora ? <Spinner aria-hidden="true" /> : null}
                    Mostrar más
                  </Button>
                </div>
              ) : null}

              {esPropietario && resultadoCadena ? (
                <Alert variant={resultadoCadena.ok ? "default" : "destructive"}>
                  <AlertDescription>{resultadoCadena.texto}</AlertDescription>
                </Alert>
              ) : null}
            </>
          )}
        </TabsContent>
      </Tabs>

      {/* --------------------------- Sheet del punto --------------------------- */}
      <Sheet
        open={sheetPunto}
        onOpenChange={(abierto) => {
          if (!abierto) setSheetPunto(false)
        }}
      >
        <SheetContent side="bottom" className="mx-auto max-w-lg gap-0 rounded-t-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>
              {puntoEditado ? "Editar punto" : "Nuevo punto de acceso"}
            </SheetTitle>
            <SheetDescription>
              {puntoEditado
                ? "Actualiza el nombre, la ubicación, el radio o el estado del punto."
                : "Nombra el punto (por ejemplo «Recepción») y pega su enlace de Google Maps."}
            </SheetDescription>
          </SheetHeader>

          <div className="flex max-h-[70dvh] flex-col gap-4 overflow-y-auto px-4 pb-2">
            {errorPunto ? (
              <Alert variant="destructive">
                <AlertDescription>{errorPunto.texto}</AlertDescription>
              </Alert>
            ) : null}
            <div className="flex flex-col gap-1">
              <Label htmlFor="reloj-punto-nombre">Nombre</Label>
              <Input
                id="reloj-punto-nombre"
                value={nombrePunto}
                maxLength={80}
                placeholder="Ej. Recepción"
                onChange={(evento) => setNombrePunto(evento.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex w-full items-center gap-1">
                <Label htmlFor="reloj-punto-enlace">Enlace de Google Maps</Label>
                <InfoHint
                  label="Más información sobre el enlace de Google Maps"
                  titulo="Enlace de Google Maps"
                >
                  Compartir → Copiar enlace en Google Maps: la latitud y
                  longitud se llenan solas; también puedes escribirlas abajo.
                  Son OBLIGATORIAS para activar el punto: la geocerca (radio)
                  decide si el trabajador está en el lugar al escribir
                  ENTRADA o SALIDA. Sin coordenadas el punto solo puede
                  guardarse inactivo (queda con el aviso «Falta ubicación»).
                </InfoHint>
              </div>
              <div className="relative">
                <Input
                  id="reloj-punto-enlace"
                  inputMode="url"
                  autoComplete="off"
                  placeholder="Pega aquí el enlace compartido de Maps"
                  value={enlaceMapa}
                  onChange={(evento) => alCambiarEnlace(evento.target.value)}
                  className="pr-9"
                />
                {extrayendoMapa ? (
                  <Spinner className="text-muted-foreground absolute top-1/2 right-3 size-4 -translate-y-1/2" />
                ) : null}
              </div>
              {avisoEnlace ? (
                <p
                  role="status"
                  className={
                    avisoEnlace.tipo === "ok"
                      ? "text-success-foreground text-xs"
                      : "text-destructive text-xs"
                  }
                >
                  {avisoEnlace.texto}
                </p>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="reloj-punto-lat">Latitud</Label>
                <Input
                  id="reloj-punto-lat"
                  inputMode="decimal"
                  placeholder="Ej. 19.432608"
                  value={latPunto}
                  onChange={(evento) => setLatPunto(evento.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="reloj-punto-lng">Longitud</Label>
                <Input
                  id="reloj-punto-lng"
                  inputMode="decimal"
                  placeholder="Ej. -99.133209"
                  value={lngPunto}
                  onChange={(evento) => setLngPunto(evento.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex w-full items-center gap-1">
                <Label htmlFor="reloj-punto-radio">Radio en metros</Label>
                <InfoHint
                  label="Más información sobre el radio en metros"
                  titulo="Radio en metros"
                >
                  Distancia máxima del punto para validar al trabajador (10 a
                  5000 m); la precisión del GPS suma tolerancia hasta 100 m.
                  Solo registran los trabajadores DENTRO del radio (con la
                  palabra ENTRADA o SALIDA y su ubicación en tiempo real).
                </InfoHint>
              </div>
              <Input
                id="reloj-punto-radio"
                inputMode="numeric"
                placeholder="150"
                value={radioPunto}
                onChange={(evento) => setRadioPunto(evento.target.value)}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <Label htmlFor="reloj-punto-activo">Punto activo</Label>
                <InfoHint
                  label="Más información sobre el punto activo"
                  titulo="Punto activo"
                >
                  Un punto inactivo no registra accesos y no aparece en el
                  registro manual. Para activarlo necesitas sus coordenadas:
                  sin ellas el punto queda guardado inactivo con el aviso
                  «Falta ubicación».
                </InfoHint>
              </div>
              <Switch
                id="reloj-punto-activo"
                checked={activoPunto}
                onCheckedChange={(valor) => setActivoPunto(valor === true)}
              />
            </div>
          </div>

          <SheetFooter className="flex-col gap-2">
            <Button
              size="lg"
              className="w-full"
              onClick={() => void guardarPunto()}
              disabled={guardandoPunto || nombrePunto.trim().length === 0}
            >
              {guardandoPunto ? (
                <>
                  <Spinner aria-hidden="true" />
                  Guardando…
                </>
              ) : puntoEditado ? (
                "Guardar cambios"
              ) : (
                "Crear punto"
              )}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* --------------------- Sheet de registro manual ----------------------- */}
      <Sheet
        open={sheetManual}
        onOpenChange={(abierto) => {
          if (!abierto) setSheetManual(false)
        }}
      >
        <SheetContent side="bottom" className="mx-auto max-w-lg gap-0 rounded-t-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>Registrar manualmente</SheetTitle>
            <SheetDescription>
              Para los casos sin GPS: deja constancia del acceso de un
              trabajador en un punto con el motivo de por qué se registra a
              mano.
            </SheetDescription>
          </SheetHeader>

          <div className="flex max-h-[70dvh] flex-col gap-4 overflow-y-auto px-4 pb-2">
            {errorManual ? (
              <Alert variant="destructive">
                <AlertDescription>{errorManual.texto}</AlertDescription>
              </Alert>
            ) : null}
            <div className="flex flex-col gap-1">
              <Label htmlFor="reloj-manual-trabajador">Trabajador</Label>
              <Select
                value={trabajadorId === "" ? null : trabajadorId}
                onValueChange={(valor) => setTrabajadorId(valor ?? "")}
                items={(trabajadores ?? []).map((t) => ({
                  value: t.id,
                  label: t.nombre ? `${t.nombre} (${t.username})` : t.username,
                }))}
              >
                <SelectTrigger id="reloj-manual-trabajador" aria-label="Elegir trabajador">
                  <SelectValue
                    placeholder={
                      trabajadoresCargando ? "Cargando…" : "Elegir trabajador…"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {(trabajadores ?? []).map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.nombre ? `${t.nombre} (${t.username})` : t.username}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {trabajadores !== null && trabajadores.length === 0 ? (
                <span className="text-destructive text-xs">
                  Ninguna cuenta del negocio tiene WhatsApp registrado.
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="reloj-manual-punto">Punto de acceso</Label>
              <Select
                value={puntoManualId === "" ? null : puntoManualId}
                onValueChange={(valor) => setPuntoManualId(valor ?? "")}
                items={puntosActivosManual.map((punto) => ({
                  value: punto.id,
                  label: punto.nombre,
                }))}
              >
                <SelectTrigger id="reloj-manual-punto" aria-label="Elegir punto de acceso">
                  <SelectValue placeholder="Elegir punto…" />
                </SelectTrigger>
                <SelectContent>
                  {puntosActivosManual.map((punto) => (
                    <SelectItem key={punto.id} value={punto.id}>
                      {punto.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="reloj-manual-tipo">Tipo</Label>
              <Select
                value={tipoManual}
                onValueChange={(valor) => setTipoManual(valor === "salida" ? "salida" : "entrada")}
                items={[
                  { value: "entrada", label: "Entrada" },
                  { value: "salida", label: "Salida" },
                ]}
              >
                <SelectTrigger id="reloj-manual-tipo" aria-label="Elegir tipo de registro">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="entrada">Entrada</SelectItem>
                  <SelectItem value="salida">Salida</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="reloj-manual-motivo">Motivo (obligatorio)</Label>
              <Textarea
                id="reloj-manual-motivo"
                value={motivoManual}
                maxLength={200}
                rows={3}
                placeholder="Ej. Se le olvidó el teléfono; lo confirma el encargado de turno."
                onChange={(evento) => setMotivoManual(evento.target.value)}
              />
              <span className="text-muted-foreground text-xs">
                {motivoManual.trim().length}/200
              </span>
            </div>
          </div>

          <SheetFooter className="flex-col gap-2">
            <Button
              size="lg"
              className="w-full"
              onClick={() => void guardarRegistroManual()}
              disabled={
                guardandoManual ||
                trabajadoresCargando ||
                trabajadorId === "" ||
                puntoManualId === "" ||
                motivoManual.trim().length === 0
              }
            >
              {guardandoManual ? (
                <>
                  <Spinner aria-hidden="true" />
                  Registrando…
                </>
              ) : (
                "Registrar acceso"
              )}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  )
}
