"use client"

import * as React from "react"

import { toast } from "sonner"
import {
  CameraIcon,
  CheckCircle2Icon,
  LocateFixedIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  RELOJ_SELFIE_MAX_BYTES,
  TEXTO_CONSENTIMIENTO,
  TEXTO_DISPOSITIVO_NO_RECONOCIDO,
  TEXTO_ENLACE_VENCIDO,
  fechaHoraCdmx,
  paqueteCanonico,
  textoCapturaConfirmada,
  textoFueraDeRango,
} from "@/lib/reloj-checador"

/*
 * Captura BLINDADA del registro de acceso (enlace efímero de un solo uso):
 * consentimiento → llave del dispositivo (WebCrypto + IndexedDB) → GPS del
 * navegador → cámara frontal en vivo → «Confirmar» firma el paquete
 * canónico y envía selfie + firma. Sin cámara/ubicación/almacenamiento
 * persistente (navegador interno de WhatsApp) guía a abrir en Chrome o
 * Safari: NO enrola y NO captura a medias.
 */

interface SesionCaptura {
  enlaceId: string
  puntoNombre: string
  sesionToken: string
  sesionExpiraAt: string
  reto: string
  retoExpiraAt: string
  consentimientoPendiente: boolean
  dispositivoEnrolado: boolean
}

type Estado =
  | { fase: "cargando" }
  | { fase: "vencido" }
  | { fase: "error"; mensaje: string }
  | { fase: "consentimiento"; sesion: SesionCaptura }
  | { fase: "captura"; sesion: SesionCaptura }
  | { fase: "confirmando"; sesion: SesionCaptura }
  | {
      fase: "confirmado"
      folio: string
      horaCdmx: string
      dispositivoNuevo: boolean
    }
  | { fase: "bloqueado" }
  | { fase: "fuera_de_rango"; mensaje: string }

const LLAVE_DB = "reloj-checador"
const LLAVE_STORE = "llaves"
const LLAVE_ID = "dispositivo"

async function abrirBd(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const pedido = indexedDB.open(LLAVE_DB, 1)
    pedido.onupgradeneeded = () => {
      const db = pedido.result
      if (!db.objectStoreNames.contains(LLAVE_STORE)) {
        db.createObjectStore(LLAVE_STORE)
      }
    }
    pedido.onsuccess = () => resolve(pedido.result)
    pedido.onerror = () => reject(pedido.error ?? new Error("indexedDB"))
  })
}

export async function cargarLlave(): Promise<{
  privada: CryptoKey
  publicaJwk: JsonWebKey
} | null> {
  const db = await abrirBd()
  try {
    const tx = db.transaction(LLAVE_STORE, "readonly")
    const pedido = tx.objectStore(LLAVE_STORE).get(LLAVE_ID)
    const resultado = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      pedido.onsuccess = () => resolve(pedido.result as CryptoKey | undefined)
      pedido.onerror = () => reject(pedido.error)
    })
    if (!(resultado instanceof CryptoKey)) return null
    // Prueba de persistencia: la llave debe SERVIR en esta sesión; si el
    // navegador no la guarda (modo privado), NO enrola.
    const firma = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      resultado,
      new TextEncoder().encode("prueba-de-persistencia")
    )
    if (firma.byteLength === 0) return null
    // La pública se re-deriva en cada confirmación para el enrolamiento.
    const publicaJwk = await exportarPublicaDe()
    return { privada: resultado, publicaJwk }
  } finally {
    db.close()
  }
}

/** JWK pública correspondiente a la llave guardada (misma pareja). */
async function exportarPublicaDe(): Promise<JsonWebKey> {
  // La pareja se guarda COMPLETA en IndexedDB: la pública viaja junto a la
  // privada bajo la misma llave.
  const db = await abrirBd()
  try {
    const tx = db.transaction(LLAVE_STORE, "readonly")
    const pedido = tx.objectStore(LLAVE_STORE).get(`${LLAVE_ID}-pub`)
    const resultado = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      pedido.onsuccess = () => resolve(pedido.result as CryptoKey | undefined)
      pedido.onerror = () => reject(pedido.error)
    })
    if (!(resultado instanceof CryptoKey)) throw new Error("sin_publica")
    return (await crypto.subtle.exportKey("jwk", resultado)) as JsonWebKey
  } finally {
    db.close()
  }
}

export async function crearLlave(): Promise<{
  privada: CryptoKey
  publicaJwk: JsonWebKey
}> {
  const pareja = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  )
  const db = await abrirBd()
  try {
    const tx = db.transaction(LLAVE_STORE, "readwrite")
    tx.objectStore(LLAVE_STORE).put(pareja.privateKey, LLAVE_ID)
    tx.objectStore(LLAVE_STORE).put(pareja.publicKey, `${LLAVE_ID}-pub`)
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
  // Prueba de persistencia: reabrir en una conexión nueva y firmar.
  const reabierta = await cargarLlave()
  if (!reabierta) throw new Error("sin_persistencia")
  return { privada: reabierta.privada, publicaJwk: reabierta.publicaJwk }
}

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const vista =
    bytes instanceof Uint8Array
      ? new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes)
  let binario = ""
  for (const byte of vista) binario += String.fromCharCode(byte)
  return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)
  )
  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

export interface HuellaGps {
  lat: number
  lng: number
  accuracy: number | null
  altitude: number | null
}

/** GPS del navegador: posición estable o la mejor disponible en 12 s. */
export function esperarGps(): Promise<HuellaGps> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("sin_geolocalizacion"))
      return
    }
    let mejor: HuellaGps | null = null
    const id = navigator.geolocation.watchPosition(
      (posicion) => {
        const candidata: HuellaGps = {
          lat: posicion.coords.latitude,
          lng: posicion.coords.longitude,
          accuracy: Number.isFinite(posicion.coords.accuracy) ? posicion.coords.accuracy : null,
          altitude: Number.isFinite(posicion.coords.altitude ?? NaN)
            ? (posicion.coords.altitude as number)
            : null,
        }
        if (
          mejor === null ||
          (candidata.accuracy ?? 9999) < (mejor.accuracy ?? 9999)
        ) {
          mejor = candidata
        }
        if (mejor.accuracy !== null && mejor.accuracy <= 25) {
          navigator.geolocation.clearWatch(id)
          resolve(mejor)
        }
      },
      (error) => {
        navigator.geolocation.clearWatch(id)
        reject(new Error(error.code === 1 ? "permiso_ubicacion" : "sin_ubicacion"))
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }
    )
    window.setTimeout(() => {
      if (mejor !== null) {
        resolve(mejor)
      } else {
        navigator.geolocation.clearWatch(id)
        reject(new Error("sin_ubicacion"))
      }
    }, 12_000)
  })
}

/** Selfie JPEG ≈80 KB desde la cámara en vivo (reduce y comprime). */
export async function selfieDesdeVideo(video: HTMLVideoElement): Promise<Uint8Array> {
  const ladoMax = 720
  const escala = Math.min(1, ladoMax / Math.max(video.videoWidth, video.videoHeight))
  const ancho = Math.max(1, Math.round(video.videoWidth * escala))
  const alto = Math.max(1, Math.round(video.videoHeight * escala))
  const lienzo = document.createElement("canvas")
  lienzo.width = ancho
  lienzo.height = alto
  const contexto = lienzo.getContext("2d")
  if (!contexto) throw new Error("sin_canvas")
  contexto.drawImage(video, 0, 0, ancho, alto)
  let calidad = 0.7
  let bytes: Uint8Array = new Uint8Array()
  for (let intento = 0; intento < 6; intento++) {
    const blob = await new Promise<Blob | null>((resolve) =>
      lienzo.toBlob((resultado) => resolve(resultado), "image/jpeg", calidad)
    )
    if (!blob) throw new Error("sin_selfie")
    bytes = new Uint8Array(await blob.arrayBuffer())
    if (bytes.length <= RELOJ_SELFIE_MAX_BYTES) break
    calidad = Math.max(0.3, calidad - 0.12)
  }
  return bytes
}

export function huellaDeNavegador(): string {
  const partes = [
    navigator.userAgent.slice(0, 120),
    navigator.language ?? "",
    `${screen.width}x${screen.height}x${screen.colorDepth ?? ""}`,
    new Date().getTimezoneOffset(),
  ]
  return partes.join("|").slice(0, 200)
}

export function CapturaBlindada({ token }: { token: string }) {
  const [estado, setEstado] = React.useState<Estado>({ fase: "cargando" })
  const [acepto, setAcepto] = React.useState(false)
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const streamRef = React.useRef<MediaStream | null>(null)
  const inputSelfieRef = React.useRef<HTMLInputElement | null>(null)
  const [camaraEstado, setCamaraEstado] = React.useState<
    "inactiva" | "iniciando" | "activa" | "respaldo"
  >("inactiva")
  const [gps, setGps] = React.useState<HuellaGps | null>(null)
  const [gpsError, setGpsError] = React.useState<string | null>(null)
  const [camaraError, setCamaraError] = React.useState<string | null>(null)
  const [ocupado, setOcupado] = React.useState(false)

  const detenerCamara = React.useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setCamaraEstado("inactiva")
  }, [])

  const iniciarCamara = React.useCallback(async () => {
    setCamaraError(null)
    setCamaraEstado("iniciando")
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 720 } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => undefined)
      }
      setCamaraEstado("activa")
    } catch {
      detenerCamara()
      setCamaraEstado("respaldo")
    }
  }, [detenerCamara])

  // Sesión viva al volver a la pestaña (el usuario cambió de app para dar
  // permisos): re-consulta el reto con su sesión guardada.
  const cargarReto = React.useCallback(
    async (sesionPrevia: string | null) => {
      // Sin setState inicial: el estado ya nace en "cargando" y el efecto
      // no debe encadenar renders (regla react-hooks/set-state-in-effect).
      try {
        const params = new URLSearchParams({ token })
        if (sesionPrevia) params.set("sesion", sesionPrevia)
        const res = await fetch(
          `/api/reloj-checador/enlace/reto?${params.toString()}`,
          { cache: "no-store" }
        )
        const json = (await res.json()) as {
          ok: boolean
          data?: { estado: string; sesion?: SesionCaptura }
          error?: { message?: string }
        }
        if (!res.ok || !json.ok) {
          setEstado({
            fase: "error",
            mensaje: json.error?.message ?? "Este enlace no está disponible.",
          })
          return
        }
        if (json.data?.estado === "vencido") {
          setEstado({ fase: "vencido" })
          return
        }
        const sesion = json.data?.sesion
        if (!sesion || sesion.sesionToken.length === 0) {
          setEstado({ fase: "error", mensaje: "Este enlace no está disponible." })
          return
        }
        try {
          window.sessionStorage.setItem(`reloj-sesion-${token}`, sesion.sesionToken)
        } catch {
          // sessionStorage bloqueado: el flujo sigue (sin recarga).
        }
        setEstado(
          sesion.consentimientoPendiente
            ? { fase: "consentimiento", sesion }
            : { fase: "captura", sesion }
        )
      } catch {
        setEstado({
          fase: "error",
          mensaje: "No se pudo abrir el enlace; revisa tu conexión.",
        })
      }
    },
    [token]
  )

  React.useEffect(() => {
    const previa = (() => {
      try {
        return window.sessionStorage.getItem(`reloj-sesion-${token}`)
      } catch {
        return null
      }
    })()
    // Diferido: los setState de cargarReto ocurren en microtarea (regla
    // react-hooks/set-state-in-effect).
    void Promise.resolve().then(() => cargarReto(previa))
    return () => detenerCamara()
  }, [token, cargarReto, detenerCamara])

  // Cámara + GPS al entrar en captura; GPS se re-intenta al confirmar.
  React.useEffect(() => {
    if (estado.fase !== "captura" && estado.fase !== "consentimiento") return
    // Diferido: los setState ocurren en microtarea, no en el cuerpo del
    // efecto (regla react-hooks/set-state-in-effect).
    const gpsPromise = Promise.resolve().then(() => esperarGps())
    gpsPromise
      .then((huella) => {
        setGps(huella)
        setGpsError(null)
      })
      .catch((error: unknown) => {
        setGps(null)
        setGpsError(
          error instanceof Error && error.message === "permiso_ubicacion"
            ? "Permiso de ubicación denegado: actívalo en los ajustes del navegador."
            : "No se pudo leer tu ubicación; activa el GPS e inténtalo de nuevo."
        )
      })
    if (estado.fase === "captura") {
      void Promise.resolve().then(() => iniciarCamara())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado.fase])

  const confirmar = async () => {
    if (estado.fase !== "captura" && estado.fase !== "consentimiento") return
    const sesion = estado.sesion
    if (estado.fase === "consentimiento" && !acepto) return
    setOcupado(true)
    setEstado({ fase: "confirmando", sesion })
    detenerCamara()
    try {
      // 1. Llave del dispositivo (crear solo si falta; TOCU en el servidor).
      let llave = await cargarLlave()
      if (!llave) {
        llave = await crearLlave()
      }

      // 2. GPS (reintento si no hay lectura fresca).
      let huellaGps = gps
      if (!huellaGps) {
        huellaGps = await esperarGps()
        setGps(huellaGps)
      }

      // 3. Selfie: cámara en vivo o el respaldo `<input capture>`.
      let bytes: Uint8Array
      if (camaraEstado === "activa" && videoRef.current) {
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
          // Si el usuario cancela el selector, resolvemos en 60 s.
          window.setTimeout(() => resolve(input.files?.[0] ?? null), 60_000)
        })
        if (!archivo) {
          setEstado({ fase: "captura", sesion })
          void iniciarCamara()
          setOcupado(false)
          return
        }
        bytes = new Uint8Array(await archivo.arrayBuffer())
      }

      // 4. Paquete canónico + firma del dispositivo.
      const selfieSha = await sha256HexBytes(bytes)
      const paquete = {
        reto: sesion.reto,
        ts: Date.now(),
        lat: huellaGps.lat,
        lng: huellaGps.lng,
        accuracy: huellaGps.accuracy,
        altitude: huellaGps.altitude,
        selfieSha256: selfieSha,
      }
      const canonico = paqueteCanonico(paquete)
      const firma = base64url(
        await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          llave.privada,
          new TextEncoder().encode(canonico)
        )
      )

      // 5. Envío multipart.
      const forma = new FormData()
      forma.set("token", token)
      forma.set("sesion", sesion.sesionToken)
      forma.set("paquete", canonico)
      forma.set("firma", firma)
      if (!sesion.dispositivoEnrolado) {
        forma.set("jwk", JSON.stringify(llave.publicaJwk))
      }
      forma.set("huella", huellaDeNavegador())
      forma.set(
        "consentimiento",
        estado.fase === "consentimiento" && acepto ? "1" : "0"
      )
      forma.set(
        "selfie",
        new Blob([bytes as BlobPart], { type: "image/jpeg" }),
        "selfie.jpg"
      )
      const res = await fetch("/api/reloj-checador/enlace/confirmar", {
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
          dispositivoNuevo?: boolean
          distanciaM?: number
          radioM?: number
          punto?: string
        }
        error?: { message?: string }
      }
      if (!res.ok || !json.ok) {
        setEstado({
          fase: "error",
          mensaje: json.error?.message ?? "No se pudo confirmar; inténtalo de nuevo.",
        })
        return
      }
      const data = json.data
      if (data?.estado === "vencido") {
        setEstado({ fase: "vencido" })
        return
      }
      if (data?.estado === "sesion_invalida") {
        setEstado({ fase: "vencido" })
        return
      }
      if (data?.estado === "bloqueado") {
        setEstado({ fase: "bloqueado" })
        return
      }
      if (data?.estado === "fuera_de_rango") {
        setEstado({
          fase: "fuera_de_rango",
          mensaje: textoFueraDeRango(
            Number(data.distanciaM ?? 0),
            data.punto ?? sesion.puntoNombre,
            Number(data.radioM ?? 0)
          ),
        })
        return
      }
      if (data?.estado === "muy_pronto" || data?.estado === "ya_registrado") {
        setEstado({
          fase: "error",
          mensaje:
            data.estado === "muy_pronto"
              ? "Acabas de registrar tu acceso. Espera un minuto antes de registrar de nuevo."
              : "Ya habías registrado tu acceso con este código.",
        })
        return
      }
      if (data?.estado === "registrado" && data.folio) {
        const hora = data.registradoAt
          ? fechaHoraCdmx(data.registradoAt)
          : fechaHoraCdmx(new Date().toISOString())
        setEstado({
          fase: "confirmado",
          folio: data.folio,
          horaCdmx: hora,
          dispositivoNuevo: data.dispositivoNuevo === true,
        })
        if (data.dispositivoNuevo === true) {
          toast.info(
            "Se autorizó este dispositivo para tu registro de acceso."
          )
        }
        return
      }
      setEstado({ fase: "error", mensaje: "Respuesta inesperada; inténtalo de nuevo." })
    } catch (error) {
      const mensaje =
        error instanceof Error && error.message === "sin_persistencia"
          ? "Este navegador no guarda la identificación del dispositivo (modo privado). Abre el enlace en Chrome o Safari."
          : error instanceof Error && error.message === "sin_geolocalizacion"
            ? "Este navegador no permite ubicación. Abre el enlace en Chrome o Safari."
            : error instanceof Error && error.message === "sin_ubicacion"
              ? gpsError ?? "No se pudo leer tu ubicación; activa el GPS."
              : "No se pudo completar la captura; inténtalo de nuevo."
      setEstado({ fase: "error", mensaje })
    } finally {
      setOcupado(false)
    }
  }

  /* ------------------------------- render -------------------------------- */

  if (estado.fase === "cargando") {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 py-16 text-muted-foreground">
        <Spinner aria-hidden="true" />
        Preparando la captura…
      </div>
    )
  }

  if (estado.fase === "vencido") {
    return (
      <AvisoSimple
        icono={<XCircleIcon className="text-destructive size-8" aria-hidden="true" />}
        titulo="Este enlace ya no está vigente"
        texto={TEXTO_ENLACE_VENCIDO}
      />
    )
  }

  if (estado.fase === "error") {
    return (
      <AvisoSimple
        icono={<XCircleIcon className="text-destructive size-8" aria-hidden="true" />}
        titulo="No se pudo completar"
        texto={estado.mensaje}
      />
    )
  }

  if (estado.fase === "bloqueado") {
    return (
      <AvisoSimple
        icono={<ShieldCheckIcon className="text-destructive size-8" aria-hidden="true" />}
        titulo="Registro bloqueado por seguridad"
        texto={TEXTO_DISPOSITIVO_NO_RECONOCIDO}
      />
    )
  }

  if (estado.fase === "fuera_de_rango") {
    return (
      <AvisoSimple
        icono={<LocateFixedIcon className="text-warning-foreground size-8" aria-hidden="true" />}
        titulo="Estás lejos del punto de acceso"
        texto={estado.mensaje}
      />
    )
  }

  if (estado.fase === "confirmado") {
    return (
      <AvisoSimple
        icono={<CheckCircle2Icon className="text-success-foreground size-10" aria-hidden="true" />}
        titulo="Acceso registrado"
        texto={textoCapturaConfirmada({
          folio: estado.folio,
          horaCdmx: estado.horaCdmx,
        })}
        pie={
          estado.dispositivoNuevo
            ? "Este dispositivo quedó autorizado para tu próximo registro."
            : null
        }
      />
    )
  }

  const sesion = estado.sesion
  const sinCapacidades =
    typeof navigator !== "undefined" &&
    (!navigator.mediaDevices?.getUserMedia || !navigator.geolocation)

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex items-center gap-2">
        <ShieldCheckIcon className="text-success-foreground size-6" aria-hidden="true" />
        <h1 className="text-xl font-semibold tracking-tight">
          Registro de acceso
        </h1>
        <Badge variant="success-light">{sesion.puntoNombre}</Badge>
      </div>

      {sinCapacidades ? (
        <Alert variant="warning">
          <AlertDescription>
            Este navegador no permite cámara o ubicación (por ejemplo, el
            navegador interno de WhatsApp). Abre este enlace en Chrome
            (Android) o Safari (iPhone) para completar tu registro.
          </AlertDescription>
        </Alert>
      ) : null}

      {estado.fase === "consentimiento" ? (
        <div className="flex flex-col gap-4 rounded-xl border bg-card px-4 py-4">
          <p className="text-sm leading-relaxed">{TEXTO_CONSENTIMIENTO}</p>
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="captura-consentimiento" className="text-sm font-medium">
              Entiendo y acepto
            </Label>
            <Switch
              id="captura-consentimiento"
              checked={acepto}
              onCheckedChange={(valor) => setAcepto(valor === true)}
            />
          </div>
          <Button
            size="lg"
            className="w-full"
            disabled={!acepto || ocupado}
            onClick={() => void confirmar()}
          >
            Continuar con la captura
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col items-center gap-2">
            <div className="relative w-full overflow-hidden rounded-xl border bg-muted">
              {camaraEstado === "activa" ? (
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="aspect-[3/4] w-full object-cover"
                  aria-label="Vista previa de la cámara frontal"
                />
              ) : camaraEstado === "iniciando" ? (
                <div className="flex aspect-[3/4] w-full items-center justify-center text-muted-foreground">
                  <Spinner aria-hidden="true" />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void iniciarCamara()}
                  className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 text-muted-foreground transition-colors hover:bg-accent"
                >
                  <CameraIcon className="size-8" aria-hidden="true" />
                  <span className="text-sm">
                    {camaraEstado === "respaldo"
                      ? "Toma la foto con la cámara"
                      : "Iniciar cámara"}
                  </span>
                </button>
              )}
            </div>
            <p className="text-muted-foreground text-sm">
              Tu selfie se usa solo como evidencia de este registro.
            </p>
            {camaraError ? (
              <p className="text-destructive text-sm">{camaraError}</p>
            ) : null}
          </div>

          <div className="flex items-center gap-2 text-muted-foreground text-sm">
            <LocateFixedIcon
              className={gps !== null ? "text-success-foreground size-4" : "size-4"}
              aria-hidden="true"
            />
            {gps !== null ? (
              <span>
                Ubicación lista (±{Math.round(gps.accuracy ?? 0)} m)
              </span>
            ) : gpsError ? (
              <span className="text-destructive">{gpsError}</span>
            ) : (
              <span>Leyendo tu ubicación…</span>
            )}
          </div>

          <Button
            size="lg"
            className="w-full"
            disabled={
              ocupado ||
              gps === null ||
              sinCapacidades ||
              (camaraEstado !== "activa" && camaraEstado !== "respaldo")
            }
            onClick={() => void confirmar()}
          >
            {ocupado ? (
              <>
                <Spinner aria-hidden="true" />
                Confirmando…
              </>
            ) : (
              <>
                <ShieldCheckIcon aria-hidden="true" />
                Confirmar registro
              </>
            )}
          </Button>
          <p className="text-muted-foreground text-xs">
            Se firma con este dispositivo, tu ubicación GPS y la selfie; el
            registro queda protegido contra alteraciones.
          </p>
        </div>
      )}

      {/* Respaldo de cámara: el selector nativo captura selfie sin getUserMedia. */}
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
  )
}

function AvisoSimple(input: {
  icono: React.ReactNode
  titulo: string
  texto: string
  pie?: string | null
}) {
  return (
    <div className="flex flex-1 flex-col items-center gap-3 py-12 text-center">
      {input.icono}
      <h1 className="text-xl font-semibold tracking-tight">{input.titulo}</h1>
      <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
        {input.texto}
      </p>
      {input.pie ? (
        <p className="max-w-sm text-muted-foreground text-xs">{input.pie}</p>
      ) : null}
    </div>
  )
}
