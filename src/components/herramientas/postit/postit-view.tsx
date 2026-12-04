"use client"

import * as React from "react"

import { toast } from "sonner"
import {
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import {
  componerPostItHtml,
  fechaMetaPostIt,
  POSTIT_CONTENIDO_MAX,
  POSTIT_DATO_MAX,
  POSTIT_TITULO_MAX,
  validarPostItDatos,
  type PostItDatos,
} from "@/lib/postit"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Frame, FrameDescription, FrameFooter, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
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
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"

import { enviarPostItAction } from "@/app/actions/postit"

/**
 * Módulo Post-it (`/modulos/post-it`): el propietario compone un mensaje
 * sobre el template `assets/post-it.html`, lo previsualiza EN VIVO (iframe
 * con la misma composición que usa el servidor para la captura JPEG),
 * elige destinatarios entre las cuentas con WhatsApp registrado y envía el
 * broadcast — una imagen por WhatsApp con caption «Post-it · título». La
 * entrega real la hace la cola `wa_outbox` (reintentos + fallback a texto);
 * el panel sondea su estado tras el envío.
 */

export interface PostItContacto {
  id: string
  username: string
  nombre: string | null
  whatsappPhone: string
}

export interface PostItEnvioVista {
  id: string
  destinatario: string | null
  phone: string
  title: string
  status: "pending" | "sending" | "sent" | "failed"
  createdAt: string
  sentAt: string | null
  lastError: string | null
}

interface PostItViewProps {
  contactos: PostItContacto[]
  cargaFallida: boolean
  envios: PostItEnvioVista[]
  templateHtml: string | null
  anchoPx: number
  whatsappConfigured: boolean
}

const ESTADO_ENVIO: Record<
  PostItEnvioVista["status"],
  { label: string; variant: "success-light" | "info-light" | "warning-light" | "destructive-light" }
> = {
  sent: { label: "Enviado", variant: "success-light" },
  sending: { label: "Enviando", variant: "info-light" },
  pending: { label: "En cola", variant: "warning-light" },
  failed: { label: "Falló", variant: "destructive-light" },
}

/** Fecha corta determinista (CDMX fija): misma en servidor y cliente. */
const FECHA_OPCIONES = {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Mexico_City",
} as const
const formatoFecha = new Intl.DateTimeFormat("es-MX", FECHA_OPCIONES)

function normalizar(valor: string): string {
  return valor
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
}

export function PostItView({
  contactos,
  cargaFallida,
  envios: enviosIniciales,
  templateHtml,
  anchoPx,
  whatsappConfigured,
}: PostItViewProps) {
  const [titulo, setTitulo] = React.useState("")
  const [dato, setDato] = React.useState("")
  const [contenido, setContenido] = React.useState("")
  const [seleccion, setSeleccion] = React.useState<Set<string>>(() => new Set())
  const [busqueda, setBusqueda] = React.useState("")
  const [enviando, setEnviando] = React.useState(false)
  const [confirmarAbierto, setConfirmarAbierto] = React.useState(false)

  const [contactosActuales, setContactosActuales] = React.useState(contactos)
  const [cargaContactosFallida, setCargaContactosFallida] = React.useState(cargaFallida)
  const [cargandoContactos, setCargandoContactos] = React.useState(false)

  const [envios, setEnvios] = React.useState(enviosIniciales)
  const [pollUntil, setPollUntil] = React.useState<number | null>(null)

  // Adopción del snapshot del servidor en RENDER (patrón del repo: sin
  // effects por react-hooks/set-state-in-effect).
  const [serverContactos, setServerContactos] = React.useState(contactos)
  const [serverEnvios, setServerEnvios] = React.useState(enviosIniciales)
  if (contactos !== serverContactos) {
    setServerContactos(contactos)
    setContactosActuales(contactos)
    setCargaContactosFallida(cargaFallida)
  }
  if (enviosIniciales !== serverEnvios) {
    setServerEnvios(enviosIniciales)
    setEnvios(enviosIniciales)
  }

  const datos: PostItDatos = React.useMemo(
    () => ({ titulo, dato, contenido }),
    [titulo, dato, contenido]
  )
  const validacion = validarPostItDatos(datos)
  const hayContenido = Boolean(
    datos.titulo.trim() || datos.dato.trim() || datos.contenido.trim()
  )

  const srcDoc = React.useMemo(() => {
    if (!templateHtml || !hayContenido) return null
    return componerPostItHtml(templateHtml, datos, fechaMetaPostIt())
  }, [templateHtml, datos, hayContenido])

  const contactosFiltrados = React.useMemo(() => {
    const q = normalizar(busqueda.trim())
    if (q.length < 2) return contactosActuales
    return contactosActuales.filter((c) =>
      normalizar(`${c.nombre ?? ""} ${c.username} ${c.whatsappPhone}`).includes(q)
    )
  }, [busqueda, contactosActuales])

  const seleccionados = React.useMemo(
    () => contactosActuales.filter((c) => seleccion.has(c.id)),
    [contactosActuales, seleccion]
  )

  const puedeEnviar =
    !enviando && validacion.error === null && seleccionados.length > 0 && templateHtml !== null

  // ---------- vista previa: escala al ancho del contenedor ----------
  const wrapperRef = React.useRef<HTMLDivElement>(null)
  const [escala, setEscala] = React.useState(1)
  const [altoDoc, setAltoDoc] = React.useState(0)

  React.useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      setEscala(Math.min(1, el.clientWidth / anchoPx))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [anchoPx])

  const medirIframe = React.useCallback(() => {
    const iframe = wrapperRef.current?.querySelector("iframe")
    const doc = iframe?.contentDocument
    if (!doc) return
    const alto = doc.documentElement.scrollHeight
    if (alto > 0) setAltoDoc(alto)
  }, [])

  // ---------- envíos: recarga y sondeo ----------
  const cargarEnvios = React.useCallback(async () => {
    try {
      const response = await fetch("/api/postit/envios", { cache: "no-store" })
      const payload = (await response.json()) as { data?: PostItEnvioVista[] }
      if (response.ok && Array.isArray(payload.data)) {
        setEnvios(payload.data)
        return payload.data
      }
    } catch {
      // El siguiente ciclo reintenta.
    }
    return null
  }, [])

  React.useEffect(() => {
    if (pollUntil === null) return
    const interval = setInterval(async () => {
      if (Date.now() >= pollUntil) {
        setPollUntil(null)
        return
      }
      const data = await cargarEnvios()
      if (data && !data.some((e) => e.status === "pending" || e.status === "sending")) {
        setPollUntil(null)
      }
    }, 3_000)
    return () => clearInterval(interval)
  }, [pollUntil, cargarEnvios])

  const recargarContactos = React.useCallback(async () => {
    setCargandoContactos(true)
    try {
      const response = await fetch("/api/postit/contactos", { cache: "no-store" })
      const payload = (await response.json()) as { data?: PostItContacto[] }
      if (response.ok && Array.isArray(payload.data)) {
        setContactosActuales(payload.data)
        setCargaContactosFallida(false)
      } else {
        setCargaContactosFallida(true)
      }
    } catch {
      setCargaContactosFallida(true)
    } finally {
      setCargandoContactos(false)
    }
  }, [])

  const toggleSeleccion = (id: string, activo: boolean) => {
    setSeleccion((prev) => {
      const next = new Set(prev)
      if (activo) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const enviar = async () => {
    if (!puedeEnviar) return
    setEnviando(true)
    try {
      const resultado = await enviarPostItAction({
        titulo: datos.titulo,
        dato: datos.dato,
        contenido: datos.contenido,
        destinatarioIds: seleccionados.map((c) => c.id),
      })
      if (resultado.error) {
        toast.error(resultado.error)
        return
      }
      toast.success(
        `Post-it en cola para ${resultado.enviados.length} destinatario(s).`
      )
      for (const omitido of resultado.omitidos) {
        toast.info(`${omitido.username}: omitido (${omitido.motivo}).`)
      }
      setConfirmarAbierto(false)
      await cargarEnvios()
      setPollUntil(Date.now() + 90_000)
    } catch {
      toast.error("No se pudo enviar el post-it; inténtalo de nuevo.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Post-it</h2>
        <p className="text-sm text-muted-foreground">
          Escribe un mensaje, elige destinatarios y llega como imagen de WhatsApp — el post-it amarillo que todos reconocen.
        </p>
      </div>

      {!whatsappConfigured ? (
        <Alert>
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>
            El canal de WhatsApp no está configurado: los envíos quedarán en cola hasta que se vincule el número (Módulos → WhatsApp).
          </AlertDescription>
        </Alert>
      ) : null}

      {templateHtml === null ? (
        <Alert>
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>
            El template <code>assets/post-it.html</code> no está disponible en el servidor: no se puede componer ni enviar.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_minmax(280px,420px)]">
        {/* ---------- Mensaje + destinatarios ---------- */}
        <div className="flex min-w-0 flex-col gap-4">
          <Frame>
            <FramePanel>
              <FrameHeader>
                <FrameTitle>Mensaje</FrameTitle>
                <FrameDescription>
                  El renglón en blanco dentro del mensaje separa párrafos. El pie del post-it lleva la fecha del día.
                </FrameDescription>
              </FrameHeader>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="postit-titulo">Título (opcional)</Label>
                  <Input
                    id="postit-titulo"
                    placeholder="Ej. Mantenimiento el domingo"
                    value={titulo}
                    maxLength={POSTIT_TITULO_MAX}
                    onChange={(event) => setTitulo(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="postit-dato">Cifra destacada (opcional)</Label>
                  <Input
                    id="postit-dato"
                    placeholder="Ej. $1,250.00"
                    value={dato}
                    maxLength={POSTIT_DATO_MAX}
                    onChange={(event) => setDato(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="postit-contenido">Mensaje</Label>
                  <Textarea
                    id="postit-contenido"
                    placeholder={"Escribe el mensaje del post-it…\n\nDeja un renglón vacío para separar párrafos."}
                    value={contenido}
                    maxLength={POSTIT_CONTENIDO_MAX}
                    onChange={(event) => setContenido(event.target.value)}
                    rows={6}
                    className="text-base"
                  />
                  <span className="text-xs text-muted-foreground">
                    {contenido.length}/{POSTIT_CONTENIDO_MAX}
                  </span>
                </div>
                {validacion.error ? (
                  <p className="text-sm text-destructive">{validacion.error}</p>
                ) : null}
              </div>
            </FramePanel>
          </Frame>

          <Frame>
            <FramePanel>
              <FrameHeader>
                <FrameTitle>Destinatarios</FrameTitle>
                <FrameDescription>
                  Cuentas del panel con WhatsApp registrado. {contactosActuales.length} disponible(s).
                </FrameDescription>
              </FrameHeader>
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <InputGroup className="h-12 min-w-0 flex-1 rounded-full border-0 bg-muted">
                    <InputGroupAddon align="inline-start" className="pl-3.5">
                      <SearchIcon aria-hidden="true" />
                    </InputGroupAddon>
                    <InputGroupInput
                      aria-label="Buscar destinatarios"
                      placeholder="Buscar por nombre o número…"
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
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="relative after:content-[''] after:absolute after:-inset-2"
                    onClick={() => void recargarContactos()}
                    disabled={cargandoContactos}
                    aria-label="Actualizar destinatarios"
                  >
                    {cargandoContactos ? <Spinner /> : <RefreshCwIcon aria-hidden="true" />}
                  </Button>
                </div>

                {cargaContactosFallida ? (
                  <Alert>
                    <TriangleAlertIcon aria-hidden="true" />
                    <AlertDescription>
                      No se pudieron cargar los destinatarios.{" "}
                      <button
                        type="button"
                        className="font-medium underline underline-offset-2"
                        onClick={() => void recargarContactos()}
                      >
                        Reintentar
                      </button>
                    </AlertDescription>
                  </Alert>
                ) : contactosFiltrados.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    {busqueda.trim().length >= 2
                      ? "Sin coincidencias con la búsqueda."
                      : "Ninguna cuenta tiene WhatsApp registrado todavía (se captura en el Perfil o en Usuarios)."}
                  </p>
                ) : (
                  <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-lg border">
                    {contactosFiltrados.map((c) => (
                      <li key={c.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
                          <Checkbox
                            checked={seleccion.has(c.id)}
                            onCheckedChange={(checked) => toggleSeleccion(c.id, checked === true)}
                            aria-label={`Enviar a ${c.nombre ?? c.username}`}
                          />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm font-medium">
                              {c.nombre ?? c.username}
                            </span>
                            <span className="truncate text-xs text-muted-foreground">
                              {c.nombre ? `${c.username} · ` : ""}
                              {c.whatsappPhone}
                            </span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}

                {seleccionados.length > 0 ? (
                  <p className="text-sm font-medium">
                    {seleccionados.length} seleccionado(s)
                  </p>
                ) : null}
              </div>
            </FramePanel>
          </Frame>
        </div>

        {/* ---------- Vista previa ---------- */}
        <Frame className="self-start lg:sticky lg:top-4">
          <FramePanel>
            <FrameHeader>
              <FrameTitle>Vista previa</FrameTitle>
              <FrameDescription>
                Así llega la imagen por WhatsApp.
              </FrameDescription>
            </FrameHeader>
            {srcDoc ? (
              <div
                ref={wrapperRef}
                className="overflow-hidden"
                // Alto del CONTENEDOR = alto del documento escalado: el iframe
                // conserva su layout natural (anchoPx × altoDoc) y `scale`
                // encoge el dibujo desde arriba-izquierda — sin huecos.
                style={{ height: (altoDoc > 0 ? altoDoc : 480) * escala }}
              >
                <iframe
                  title="Vista previa del post-it"
                  srcDoc={srcDoc}
                  onLoad={medirIframe}
                  className="border-0"
                  style={{
                    width: anchoPx,
                    height: altoDoc > 0 ? altoDoc : 480,
                    transform: `scale(${escala})`,
                    transformOrigin: "top left",
                  }}
                />
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Escribe el mensaje para ver el post-it.
              </p>
            )}
          </FramePanel>
          <FrameFooter>
            <Button
              className="w-full"
              disabled={!puedeEnviar}
              onClick={() => setConfirmarAbierto(true)}
            >
              {enviando ? <Spinner /> : <SendIcon aria-hidden="true" />}
              Enviar a {seleccionados.length} destinatario(s)
            </Button>
          </FrameFooter>
        </Frame>
      </div>

      {/* ---------- Envíos recientes ---------- */}
      <Frame>
        <FramePanel>
          <FrameHeader className="flex-row items-center justify-between">
            <div className="flex flex-col gap-0">
              <FrameTitle>Envíos recientes</FrameTitle>
              <FrameDescription>
                Estado de entrega por destinatario (la cola reintenta hasta 5 veces).
              </FrameDescription>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              className="relative after:content-[''] after:absolute after:-inset-2"
              onClick={() => void cargarEnvios()}
              aria-label="Actualizar envíos"
            >
              <RefreshCwIcon aria-hidden="true" />
            </Button>
          </FrameHeader>
          {envios.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aún no hay envíos de Post-it.
            </p>
          ) : (
            <ul className="flex flex-col divide-y">
              {envios.map((e) => {
                const estado = ESTADO_ENVIO[e.status] ?? ESTADO_ENVIO.pending
                return (
                  <li key={e.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {e.destinatario ?? e.phone}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatoFecha.format(new Date(e.createdAt))}
                    </span>
                    <Badge variant={estado.variant}>{estado.label}</Badge>
                    {e.status === "failed" && e.lastError ? (
                      <span className="text-xs text-destructive sm:max-w-48 sm:truncate" title={e.lastError}>
                        {e.lastError}
                      </span>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </FramePanel>
      </Frame>

      <AlertDialog open={confirmarAbierto} onOpenChange={setConfirmarAbierto}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enviar post-it</AlertDialogTitle>
            <AlertDialogDescription>
              Se enviará la imagen por WhatsApp a {seleccionados.length} destinatario(s):{" "}
              {seleccionados
                .slice(0, 5)
                .map((c) => c.nombre ?? c.username)
                .join(", ")}
              {seleccionados.length > 5 ? " y más…" : ""}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={enviando}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={enviando || !puedeEnviar}
              onClick={(event) => {
                event.preventDefault()
                void enviar()
              }}
            >
              {enviando ? <Spinner /> : null}
              Enviar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
