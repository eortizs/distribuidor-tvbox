"use client"

import * as React from "react"

import { toast } from "sonner"
import {
  CheckCircle2Icon,
  LocateFixedIcon,
  MonitorIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import {
  TEXTO_KIOSCO_CODIGO_ENVIADO,
  TEXTO_KIOSCO_NO_DISPONIBLE,
  fechaHoraCdmx,
  textoCapturaConfirmada,
  textoFueraDeRango,
} from "@/lib/reloj-checador"
import {
  cargarLlave,
  crearLlave,
  esperarGps,
  huellaDeNavegador,
  selfieDesdeVideo,
  sha256HexBytes,
  type HuellaGps,
} from "@/components/reloj-checador/captura-blindada"

/*
 * Pantalla del KIOSCO del reloj checador (enlace público atado a un punto):
 * nombre del trabajador (padrón activo) → PIN (o activación con el código
 * que llega por WhatsApp) → selfie en vivo + GPS → registro con cadena de
 * integridad. La sesión vive 3 min en el servidor (memoria).
 */

interface TrabajadorKiosco {
  id: string
  nombre: string
  tienePin: boolean
}

type Estado =
  | { fase: "cargando" }
  | { fase: "no_disponible" }
  | { fase: "elegir"; puntoNombre: string; trabajadores: TrabajadorKiosco[] }
  | { fase: "pin"; padronId: string; nombre: string; tienePin: boolean; codigoEnviado: boolean }
  | { fase: "captura"; sesionToken: string; nombre: string }
  | { fase: "confirmando"; sesionToken: string; nombre: string }
  | { fase: "confirmado"; folio: string; horaCdmx: string }
  | { fase: "fuera_de_rango"; mensaje: string }
  | { fase: "error"; mensaje: string }

export function KioscoCaptura({ token }: { token: string }) {
  const [estado, setEstado] = React.useState<Estado>({ fase: "cargando" })
  const [pin, setPin] = React.useState("")
  const [codigo, setCodigo] = React.useState("")
  const [pinNuevo, setPinNuevo] = React.useState("")
  const [ocupado, setOcupado] = React.useState(false)
  const [aviso, setAviso] = React.useState<string | null>(null)
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const streamRef = React.useRef<MediaStream | null>(null)
  const inputSelfieRef = React.useRef<HTMLInputElement | null>(null)
  const [camaraActiva, setCamaraActiva] = React.useState(false)
  const [gps, setGps] = React.useState<HuellaGps | null>(null)
  const [gpsError, setGpsError] = React.useState<string | null>(null)

  const detenerCamara = React.useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setCamaraActiva(false)
  }, [])

  const cargarTrabajadores = React.useCallback(async () => {
    setEstado({ fase: "cargando" })
    try {
      const res = await fetch(
        `/api/reloj-checador/kiosco/trabajadores?token=${encodeURIComponent(token)}`,
        { cache: "no-store" }
      )
      const json = (await res.json()) as {
        ok: boolean
        data?: { puntoNombre: string; trabajadores: TrabajadorKiosco[] }
      }
      if (!res.ok || !json.ok || !json.data) {
        setEstado({ fase: "no_disponible" })
        return
      }
      setEstado({
        fase: "elegir",
        puntoNombre: json.data.puntoNombre,
        trabajadores: json.data.trabajadores,
      })
    } catch {
      setEstado({
        fase: "error",
        mensaje: "No se pudo conectar con el kiosco; revisa la red.",
      })
    }
  }, [token])

  React.useEffect(() => {
    const timer = window.setTimeout(() => void cargarTrabajadores(), 0)
    return () => {
      window.clearTimeout(timer)
      detenerCamara()
    }
  }, [cargarTrabajadores, detenerCamara])

  // GPS y cámara al entrar en captura.
  React.useEffect(() => {
    if (estado.fase !== "captura") return
    const gpsPromise = Promise.resolve()
      .then(() => esperarGps())
      .then((huella) => {
        setGps(huella)
        setGpsError(null)
      })
      .catch(() => {
        setGps(null)
        setGpsError("No se pudo leer la ubicación de esta tableta; activa el GPS.")
      })
    void gpsPromise
    const camaraPromise = Promise.resolve()
      .then(async () => {
        const llave = await cargarLlave()
        if (!llave) await crearLlave().catch(() => undefined)
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 720 } },
          audio: false,
        })
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play().catch(() => undefined)
        }
        setCamaraActiva(true)
      })
      .catch(() => {
        setCamaraActiva(false)
        toast.error(
          "Cámara no disponible en este kiosco: usa el botón para tomar la foto."
        )
      })
    void camaraPromise
     
  }, [estado.fase])

  const pedirCodigo = async (padronId: string) => {
    setOcupado(true)
    setAviso(null)
    try {
      const res = await fetch("/api/reloj-checador/kiosco/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, padronId, accion: "solicitar" }),
      })
      const json = (await res.json()) as { ok: boolean; error?: { message?: string } }
      if (!res.ok || !json.ok) {
        setAviso(json.error?.message ?? "No se pudo enviar el código.")
        return
      }
      setEstado({
        fase: "pin",
        padronId,
        nombre: (estado as { nombre?: string }).nombre ?? "",
        tienePin: false,
        codigoEnviado: true,
      })
      toast.info(TEXTO_KIOSCO_CODIGO_ENVIADO)
    } finally {
      setOcupado(false)
    }
  }

  const activarPinAccion = async (padronId: string) => {
    if (!/^[0-9]{4,8}$/.test(pinNuevo)) {
      setAviso("El PIN debe tener entre 4 y 8 dígitos.")
      return
    }
    setOcupado(true)
    setAviso(null)
    try {
      const res = await fetch("/api/reloj-checador/kiosco/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          padronId,
          accion: "activar",
          codigo: codigo.replace(/\D+/g, ""),
          pinNuevo,
        }),
      })
      const json = (await res.json()) as { ok: boolean; error?: { message?: string } }
      if (!res.ok || !json.ok) {
        setAviso(json.error?.message ?? "No se pudo activar el PIN.")
        return
      }
      toast.success("PIN creado. Ya puedes registrar tu acceso.")
      // Con el PIN activo, volver al flujo de verificación.
      setPin(pinNuevo)
      await verificarPin(padronId)
    } finally {
      setOcupado(false)
    }
  }

  const verificarPin = async (padronId: string) => {
    setOcupado(true)
    setAviso(null)
    try {
      const res = await fetch("/api/reloj-checador/kiosco/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, padronId, accion: "verificar", pin }),
      })
      const json = (await res.json()) as {
        ok: boolean
        data?: { estado: string; sesionToken?: string; nombre?: string }
        error?: { message?: string }
      }
      if (!res.ok || !json.ok) {
        setAviso(json.error?.message ?? "PIN incorrecto.")
        return
      }
      if (json.data?.estado === "codigo_requerido") {
        setEstado({
          fase: "pin",
          padronId,
          nombre: seleccionNombre(padronId),
          tienePin: false,
          codigoEnviado: false,
        })
        return
      }
      const sesionToken = json.data?.sesionToken
      if (!sesionToken) {
        setAviso("Respuesta inesperada; inténtalo de nuevo.")
        return
      }
      setEstado({
        fase: "captura",
        sesionToken,
        nombre: json.data?.nombre ?? seleccionNombre(padronId),
      })
    } catch {
      setAviso("No se pudo verificar el PIN; revisa la red.")
    } finally {
      setOcupado(false)
    }
  }

  const seleccionNombre = (padronId: string): string => {
    if (estado.fase === "elegir") {
      return (
        estado.trabajadores.find((t) => t.id === padronId)?.nombre ?? ""
      )
    }
    return ""
  }

  const confirmar = async () => {
    if (estado.fase !== "captura") return
    setOcupado(true)
    setEstado({ fase: "confirmando", sesionToken: estado.sesionToken, nombre: estado.nombre })
    detenerCamara()
    try {
      const huellaGps = gps ?? (await esperarGps())
      setGps(huellaGps)
      let bytes: Uint8Array
      if (camaraActiva && videoRef.current) {
        bytes = await selfieDesdeVideo(videoRef.current)
      } else {
        const archivo = await new Promise<File | null>((resolve) => {
          const input = inputSelfieRef.current
          if (!input) return resolve(null)
          const alCambiar = () => {
            input.removeEventListener("change", alCambiar)
            resolve(input.files?.[0] ?? null)
          }
          input.addEventListener("change", alCambiar)
          input.click()
          window.setTimeout(() => resolve(input.files?.[0] ?? null), 60_000)
        })
        if (!archivo) {
          setEstado({ fase: "captura", sesionToken: estado.sesionToken, nombre: estado.nombre })
          setOcupado(false)
          return
        }
        bytes = new Uint8Array(await archivo.arrayBuffer())
      }
      const selfieSha = await sha256HexBytes(bytes)
      void selfieSha
      const forma = new FormData()
      forma.set("token", token)
      forma.set("sesion", estado.sesionToken)
      forma.set(
        "paquete",
        JSON.stringify({
          ts: Date.now(),
          lat: huellaGps.lat,
          lng: huellaGps.lng,
          accuracy: huellaGps.accuracy,
          altitude: huellaGps.altitude,
        })
      )
      forma.set("huella", huellaDeNavegador())
      forma.set(
        "selfie",
        new Blob([bytes as BlobPart], { type: "image/jpeg" }),
        "selfie.jpg"
      )
      const res = await fetch("/api/reloj-checador/kiosco/registrar", {
        method: "POST",
        body: forma,
      })
      const json = (await res.json()) as {
        ok: boolean
        data?: {
          estado: string
          folio?: string
          registradoAt?: string
          puntoNombre?: string
          distanciaM?: number
          radioM?: number
          punto?: string
        }
        error?: { message?: string }
      }
      if (!res.ok || !json.ok) {
        setEstado({ fase: "error", mensaje: json.error?.message ?? "No se pudo registrar." })
        return
      }
      const data = json.data
      if (data?.estado === "sesion_invalida") {
        setEstado({ fase: "error", mensaje: "La sesión del kiosco venció: elige tu nombre de nuevo." })
        void Promise.resolve().then(() => cargarTrabajadores())
        return
      }
      if (data?.estado === "fuera_de_rango") {
        setEstado({
          fase: "fuera_de_rango",
          mensaje: textoFueraDeRango(
            Number(data.distanciaM ?? 0),
            data.punto ?? "",
            Number(data.radioM ?? 0)
          ),
        })
        return
      }
      if (data?.estado === "muy_pronto") {
        setEstado({ fase: "error", mensaje: "Acabas de registrar tu acceso; espera un minuto." })
        return
      }
      if (data?.estado === "registrado" && data.folio) {
        setEstado({
          fase: "confirmado",
          folio: data.folio,
          horaCdmx: data.registradoAt
            ? fechaHoraCdmx(data.registradoAt)
            : fechaHoraCdmx(new Date().toISOString()),
        })
        return
      }
      setEstado({ fase: "error", mensaje: "Respuesta inesperada; inténtalo de nuevo." })
    } catch {
      setEstado({ fase: "error", mensaje: "No se pudo completar; inténtalo de nuevo." })
    } finally {
      setOcupado(false)
    }
  }

  /* ------------------------------- render -------------------------------- */

  if (estado.fase === "cargando") {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 py-16 text-muted-foreground">
        <Spinner aria-hidden="true" />
        Conectando con el kiosco…
      </div>
    )
  }

  if (estado.fase === "no_disponible") {
    return (
      <AvisoSimple
        icono={<MonitorIcon className="text-muted-foreground size-10" aria-hidden="true" />}
        titulo="Kiosco no disponible"
        texto={TEXTO_KIOSCO_NO_DISPONIBLE}
      />
    )
  }

  if (estado.fase === "error" || estado.fase === "fuera_de_rango") {
    return (
      <AvisoSimple
        icono={<XCircleIcon className="text-destructive size-8" aria-hidden="true" />}
        titulo={estado.fase === "fuera_de_rango" ? "Estás lejos del punto" : "No se pudo registrar"}
        texto={estado.mensaje}
        accion={{ etiqueta: "Intentar de nuevo", accion: () => void cargarTrabajadores() }}
      />
    )
  }

  if (estado.fase === "confirmado") {
    return (
      <AvisoSimple
        icono={<CheckCircle2Icon className="text-success-foreground size-10" aria-hidden="true" />}
        titulo="Acceso registrado"
        texto={textoCapturaConfirmada({ folio: estado.folio, horaCdmx: estado.horaCdmx })}
        accion={{ etiqueta: "Registrar a otra persona", accion: () => void cargarTrabajadores() }}
      />
    )
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex items-center gap-2">
        <MonitorIcon className="text-muted-foreground size-6" aria-hidden="true" />
        <h1 className="text-xl font-semibold tracking-tight">Kiosco de registro</h1>
        {estado.fase === "elegir" || estado.fase === "pin" || estado.fase === "captura" || estado.fase === "confirmando" ? (
          <Badge variant="secondary">
            {estado.fase === "elegir" ? estado.puntoNombre : ""}
          </Badge>
        ) : null}
      </div>

      {aviso ? (
        <Alert variant="destructive">
          <AlertDescription>{aviso}</AlertDescription>
        </Alert>
      ) : null}

      {estado.fase === "elegir" ? (
        estado.trabajadores.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            El encargado aún no ha dado de alta trabajadores en el registro de acceso.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {estado.trabajadores.map((trabajador) => (
              <Button
                key={trabajador.id}
                variant="outline"
                size="lg"
                className="h-14 justify-start"
                onClick={() => {
                  setPin("")
                  setCodigo("")
                  setPinNuevo("")
                  setAviso(null)
                  setEstado({
                    fase: "pin",
                    padronId: trabajador.id,
                    nombre: trabajador.nombre,
                    tienePin: trabajador.tienePin,
                    codigoEnviado: false,
                  })
                }}
              >
                <span className="truncate">{trabajador.nombre}</span>
              </Button>
            ))}
          </div>
        )
      ) : null}

      {estado.fase === "pin" ? (
        <div className="flex flex-col gap-4 rounded-xl border bg-card px-4 py-4">
          <p className="text-sm font-medium">Hola, {estado.nombre}.</p>
          {estado.tienePin ? (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor="kiosco-pin">Tu PIN</Label>
                <Input
                  id="kiosco-pin"
                  inputMode="numeric"
                  autoComplete="off"
                  value={pin}
                  onChange={(evento) => setPin(evento.target.value.replace(/\D+/g, "").slice(0, 8))}
                  placeholder="4–8 dígitos"
                />
              </div>
              <Button
                size="lg"
                className="w-full"
                disabled={ocupado || pin.length < 4}
                onClick={() => void verificarPin(estado.padronId)}
              >
                {ocupado ? (
                  <>
                    <Spinner aria-hidden="true" />
                    Verificando…
                  </>
                ) : (
                  "Continuar"
                )}
              </Button>
              <p className="text-muted-foreground text-xs">
                ¿Olvidaste tu PIN? Pide al encargado que lo restablezca desde
                el panel (Reloj checador → Trabajadores).
              </p>
            </>
          ) : estado.codigoEnviado ? (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor="kiosco-codigo">Código de WhatsApp</Label>
                <Input
                  id="kiosco-codigo"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={codigo}
                  onChange={(evento) => setCodigo(evento.target.value.replace(/\D+/g, "").slice(0, 6))}
                  placeholder="6 dígitos"
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="kiosco-pin-nuevo">Crea tu PIN (4–8 dígitos)</Label>
                <Input
                  id="kiosco-pin-nuevo"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={pinNuevo}
                  onChange={(evento) => setPinNuevo(evento.target.value.replace(/\D+/g, "").slice(0, 8))}
                  placeholder="4–8 dígitos"
                />
              </div>
              <Button
                size="lg"
                className="w-full"
                disabled={ocupado || codigo.length !== 6 || pinNuevo.length < 4}
                onClick={() => void activarPinAccion(estado.padronId)}
              >
                {ocupado ? (
                  <>
                    <Spinner aria-hidden="true" />
                    Activando…
                  </>
                ) : (
                  "Crear PIN y continuar"
                )}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={ocupado}
                onClick={() => void pedirCodigo(estado.padronId)}
              >
                Reenviar código
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm">
                Es tu primera vez en este kiosco: te enviaremos un código de 6
                dígitos a tu WhatsApp para crear tu PIN (solo tú lo conoces).
              </p>
              <Button
                size="lg"
                className="w-full"
                disabled={ocupado}
                onClick={() => void pedirCodigo(estado.padronId)}
              >
                {ocupado ? (
                  <>
                    <Spinner aria-hidden="true" />
                    Enviando…
                  </>
                ) : (
                  <>
                    <ShieldCheckIcon aria-hidden="true" />
                    Enviar código a mi WhatsApp
                  </>
                )}
              </Button>
            </>
          )}
        </div>
      ) : null}

      {estado.fase === "captura" || estado.fase === "confirmando" ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm font-medium">Hola, {estado.nombre}. Registra tu acceso.</p>
          <div className="relative w-full overflow-hidden rounded-xl border bg-muted">
            {camaraActiva ? (
              <video
                ref={videoRef}
                playsInline
                muted
                className="aspect-[3/4] w-full object-cover"
                aria-label="Vista previa de la cámara del kiosco"
              />
            ) : (
              <div className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 text-muted-foreground">
                <Spinner aria-hidden="true" />
                Preparando la cámara…
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 text-muted-foreground text-sm">
            <LocateFixedIcon
              className={gps !== null ? "text-success-foreground size-4" : "size-4"}
              aria-hidden="true"
            />
            {gps !== null ? `Ubicación lista (±${Math.round(gps.accuracy ?? 0)} m)` : gpsError ?? "Leyendo la ubicación…"}
          </div>
          <Button
            size="lg"
            className="w-full"
            disabled={ocupado || gps === null}
            onClick={() => void confirmar()}
          >
            {ocupado ? (
              <>
                <Spinner aria-hidden="true" />
                Registrando…
              </>
            ) : (
              "Registrar mi acceso"
            )}
          </Button>
          <input
            ref={inputSelfieRef}
            type="file"
            accept="image/*"
            capture="user"
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
          />
        </div>
      ) : null}
    </div>
  )
}

function AvisoSimple(input: {
  icono: React.ReactNode
  titulo: string
  texto: string
  accion?: { etiqueta: string; accion: () => void }
}) {
  return (
    <div className="flex flex-1 flex-col items-center gap-3 py-12 text-center">
      {input.icono}
      <h1 className="text-xl font-semibold tracking-tight">{input.titulo}</h1>
      <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
        {input.texto}
      </p>
      {input.accion ? (
        <Button variant="outline" size="lg" onClick={input.accion.accion}>
          {input.accion.etiqueta}
        </Button>
      ) : null}
    </div>
  )
}
