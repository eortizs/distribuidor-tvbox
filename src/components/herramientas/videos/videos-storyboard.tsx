"use client"

import * as React from "react"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CircleAlertIcon,
  ClapperboardIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import {
  ESTILOS_MUSICA,
  ESTILOS_SUBTITULOS,
  ESTILOS_VISUALES,
  FORMATOS_VIDEO,
  POSICIONES_SUBTITULOS,
  SFX_OPCIONES,
  STORYBOARD_DESCRIPCION_MAX,
  STORYBOARD_DIALOGO_MAX,
  STORYBOARD_DURACION_MAX,
  STORYBOARD_DURACION_MIN,
  STORYBOARD_ESCENAS_MAX,
  STORYBOARD_NOMBRE_MAX,
  STORYBOARD_OTRO_MAX,
  STORYBOARD_TEXTO_MAX,
  STORYBOARD_TITULO_MAX,
  TIPOS_VIDEO,
  VALOR_OTRO,
  MODOS_DIALOGO,
  normalizarStoryboard,
  segundosPorEscena,
  type ErrorCampo,
  type EscenaStoryboard,
} from "@/lib/video-storyboard"
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { InfoHint } from "@/components/herramientas/videos/info-hint"

/* ── Forma del formulario ─────────────────────────────────────────────── */

interface StoryboardForm {
  titulo: string
  tipo: string
  tipoOtro: string
  estilo: string
  estiloOtro: string
  formato: string
  /** Segundos, tal como se escriben en el campo. */
  duracion: string
  vozModelo: string
  vozId: string
  /** True cuando el usuario captura un Voice ID fuera de la lista del modelo. */
  vozPersonalizada: boolean
  musicaModelo: string
  musicaEstilo: string
  musicaEstiloOtro: string
  subtitulos: string
  subtitulosOtro: string
  subtitulosPosicion: string
  escenas: EscenaStoryboard[]
}

interface ModeloUi {
  id: string
  titulo: string
  descripcion: string
}

interface CatalogoUi {
  voz: ModeloUi[]
  musica: ModeloUi[]
  origen: "fal" | "respaldo"
  consultadoAt: string | null
}

interface VocesUi {
  valores: string[] | null
  valorPorDefecto: string | null
}

type EstadoCarga = "cargando" | "listo" | "error"

/** Id fijo de la primera escena: el inicializador corre también en el servidor. */
const ESCENA_INICIAL = "escena-inicial"

/** Objeto estable para las escenas sin errores (conserva el memo del editor). */
const SIN_ERRORES: Readonly<Record<string, string>> = {}

/** Nombre puesto por el formulario («Escena 3»), no por el usuario. */
function esNombreAutomatico(nombre: string): boolean {
  return /^Escena \d+$/.test(nombre)
}

/** Tras mover o eliminar, las escenas con nombre automático siguen su posición. */
function renumerarAutomaticas(escenas: EscenaStoryboard[]): EscenaStoryboard[] {
  return escenas.map((escena, indice) =>
    esNombreAutomatico(escena.nombre)
      ? { ...escena, nombre: `Escena ${indice + 1}` }
      : escena
  )
}

const IDS_CAMPOS: Record<string, string> = {
  titulo: "sb-titulo",
  tipo: "sb-tipo",
  tipoOtro: "sb-tipo-otro",
  estilo: "sb-estilo",
  estiloOtro: "sb-estilo-otro",
  formato: "sb-formato",
  duracion: "sb-duracion",
  vozModelo: "sb-voz-modelo",
  vozId: "sb-voz-id",
  musicaModelo: "sb-musica-modelo",
  musicaEstilo: "sb-musica-estilo",
  musicaEstiloOtro: "sb-musica-estilo-otro",
  subtitulos: "sb-subtitulos",
  subtitulosOtro: "sb-subtitulos-otro",
  subtitulosPosicion: "sb-subtitulos-posicion",
  escenas: "sb-escenas",
}

const ERRORES_ENVIO: Record<string, string> = {
  turno_en_curso:
    "Ya tienes un turno en curso; espera a que termine o cancélalo.",
  limite_turnos:
    "Alcanzaste el límite de turnos por hora; intenta más tarde.",
  presupuesto_agotado:
    "Alcanzaste tu presupuesto de los últimos 30 días.",
  agente_no_configurado:
    "El agente de videos no está configurado en el servidor.",
  modelo_no_disponible:
    "Ese modelo ya no está disponible; vuelve a cargar el formulario.",
}

function formularioInicial(): StoryboardForm {
  return {
    titulo: "",
    tipo: "explainer",
    tipoOtro: "",
    estilo: "animacion-3d",
    estiloOtro: "",
    formato: "16:9",
    duracion: "30",
    vozModelo: "",
    vozId: "",
    vozPersonalizada: false,
    musicaModelo: "",
    musicaEstilo: "upbeat",
    musicaEstiloOtro: "",
    subtitulos: "karaoke",
    subtitulosOtro: "",
    subtitulosPosicion: "abajo",
    escenas: [
      {
        id: ESCENA_INICIAL,
        nombre: "Escena 1",
        descripcion: "",
        dialogo: "",
        dialogoModo: "voz",
        texto: "",
        sfx: "ninguno",
        sfxOtro: "",
      },
    ],
  }
}

/* ── Campos de apoyo ──────────────────────────────────────────────────── */

interface CampoSelectProps {
  id: string
  etiqueta: string
  valor: string
  alCambiar: (valor: string) => void
  opciones: Array<{ valor: string; etiqueta: string }>
  placeholder?: string
  descripcion?: React.ReactNode
  /** Explicación del campo: vive detrás del icono Info. */
  info?: React.ReactNode
  error?: string
  deshabilitado?: boolean
}

/** Select con etiqueta arriba, descripción y error (composición de Field). */
function CampoSelect({
  id,
  etiqueta,
  valor,
  alCambiar,
  opciones,
  placeholder,
  descripcion,
  info,
  error,
  deshabilitado,
}: CampoSelectProps) {
  return (
    <Field>
      <div className="flex w-full items-center gap-1">
        <FieldLabel htmlFor={id}>{etiqueta}</FieldLabel>
        {info ? (
          <InfoHint
            label={`Más información sobre ${etiqueta.toLowerCase()}`}
            titulo={etiqueta}
          >
            {info}
          </InfoHint>
        ) : null}
      </div>
      <Select
        items={opciones.map((opcion) => ({
          value: opcion.valor,
          label: opcion.etiqueta,
        }))}
        value={valor}
        onValueChange={(nuevo) => alCambiar(nuevo ?? "")}
        disabled={deshabilitado}
      >
        <SelectTrigger
          id={id}
          className="w-full data-[size=default]:h-11"
          aria-invalid={error ? true : undefined}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {opciones.map((opcion) => (
            <SelectItem key={opcion.valor} value={opcion.valor}>
              {opcion.etiqueta}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {descripcion ? <FieldDescription>{descripcion}</FieldDescription> : null}
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
  )
}

interface CampoTextoProps {
  id: string
  etiqueta: string
  valor: string
  alCambiar: (valor: string) => void
  max: number
  multilinea?: boolean
  placeholder?: string
  descripcion?: React.ReactNode
  /** Explicación del campo: vive detrás del icono Info. */
  info?: React.ReactNode
  infoTitulo?: string
  error?: string
  requerido?: boolean
  /** Oculta el contador (campos numéricos cortos). */
  sinContador?: boolean
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]
}

/** Input o Textarea con contador de caracteres y error. */
function CampoTexto({
  id,
  etiqueta,
  valor,
  alCambiar,
  max,
  multilinea,
  placeholder,
  descripcion,
  info,
  infoTitulo,
  error,
  requerido,
  sinContador,
  inputMode,
}: CampoTextoProps) {
  const comun = {
    id,
    value: valor,
    maxLength: max,
    placeholder,
    "aria-invalid": error ? true : undefined,
    onChange: (evento: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      alCambiar(evento.target.value),
  }
  return (
    <Field>
      <div className="flex w-full items-center justify-between gap-3">
        <span className="flex items-center gap-1">
          <FieldLabel htmlFor={id}>{etiqueta}</FieldLabel>
          {info ? (
            <InfoHint
              label={`Más información sobre ${etiqueta.toLowerCase()}`}
              titulo={infoTitulo ?? etiqueta}
            >
              {info}
            </InfoHint>
          ) : null}
        </span>
        {sinContador ? null : (
          <span className="text-muted-foreground text-xs tabular-nums">
            {valor.length}/{max}
          </span>
        )}
      </div>
      {multilinea ? (
        <Textarea
          {...comun}
          className="min-h-24 max-h-64"
          aria-required={requerido || undefined}
        />
      ) : (
        <Input
          {...comun}
          inputMode={inputMode}
          className="h-11"
          aria-required={requerido || undefined}
        />
      )}
      {descripcion ? <FieldDescription>{descripcion}</FieldDescription> : null}
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
  )
}

/** Grupo de campos con título, burbuja de información y nombre accesible. */
function Seccion({
  id,
  titulo,
  explicacion,
  children,
}: {
  id: string
  titulo: string
  explicacion: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <FieldSet aria-labelledby={id} className="gap-5">
      <div className="mb-1.5 flex items-center gap-1">
        <h3 id={id} className="text-lg font-semibold">
          {titulo}
        </h3>
        <InfoHint label={`Más información sobre ${titulo.toLowerCase()}`} titulo={titulo}>
          {explicacion}
        </InfoHint>
      </div>
      {children}
    </FieldSet>
  )
}

/* ── Escena ───────────────────────────────────────────────────────────── */

interface EscenaEditorProps {
  escena: EscenaStoryboard
  indice: number
  total: number
  /** Errores de esta escena por campo; el mismo objeto hasta que cambian. */
  errores: Readonly<Record<string, string>>
  alCambiar: (id: string, cambios: Partial<EscenaStoryboard>) => void
  alMover: (id: string, delta: number) => void
}

const EscenaEditor = React.memo(function EscenaEditor({
  escena,
  indice,
  total,
  errores,
  alCambiar,
  alMover,
}: EscenaEditorProps) {
  const cambiar = (cambios: Partial<EscenaStoryboard>) =>
    alCambiar(escena.id, cambios)
  const idDe = (campo: string) => `sb-escena-${escena.id}-${campo}`

  return (
    <div className="flex flex-col gap-4 pt-1">
      <CampoTexto
        id={idDe("nombre")}
        etiqueta="Nombre"
        valor={escena.nombre}
        alCambiar={(valor) => cambiar({ nombre: valor })}
        max={STORYBOARD_NOMBRE_MAX}
        placeholder="Ej. La taza de café"
        error={errores.nombre}
        requerido
      />
      <CampoTexto
        id={idDe("descripcion")}
        etiqueta="Descripción"
        valor={escena.descripcion}
        alCambiar={(valor) => cambiar({ descripcion: valor })}
        max={STORYBOARD_DESCRIPCION_MAX}
        multilinea
        placeholder="Qué se ve y qué pasa"
        info="Acción y aspecto visual: personajes, lugar, luz y cámara."
        error={errores.descripcion}
        requerido
      />
      <Field>
        <div className="flex w-full items-center justify-between gap-2">
          <ToggleGroup
            variant="outline"
            size="lg"
            value={[escena.dialogoModo]}
            onValueChange={(grupo) => {
              // Radio fijo: volver a pulsar la pastilla activa no la suelta.
              const modo = grupo[0] === "dialogo" || grupo[0] === "voz" ? grupo[0] : escena.dialogoModo
              if (modo !== escena.dialogoModo) cambiar({ dialogoModo: modo })
            }}
            aria-label="¿Quién dice el texto de la escena?"
          >
            {MODOS_DIALOGO.map((modo) => (
              <ToggleGroupItem
                key={modo.valor}
                value={modo.valor}
                className="rounded-full"
              >
                {modo.etiqueta}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <span className="text-muted-foreground flex items-center gap-1 text-xs tabular-nums">
            {escena.dialogo.length}/{STORYBOARD_DIALOGO_MAX}
            <InfoHint
              label="Más información sobre el diálogo y la voz en off"
              titulo={escena.dialogoModo === "dialogo" ? "Diálogo" : "Voz en off"}
            >
              {escena.dialogoModo === "dialogo"
                ? "Lo dice un personaje dentro de la escena, tal como está escrito. Déjalo vacío si la escena no lleva voz."
                : "Lo dice el narrador fuera de cámara, tal como está escrito. Déjalo vacío si la escena no lleva voz."}
            </InfoHint>
          </span>
        </div>
        <Textarea
          id={idDe("dialogo")}
          value={escena.dialogo}
          maxLength={STORYBOARD_DIALOGO_MAX}
          placeholder={
            escena.dialogoModo === "dialogo"
              ? "Lo que dice el personaje"
              : "Lo que dice el narrador"
          }
          aria-label={
            escena.dialogoModo === "dialogo"
              ? "Diálogo de la escena"
              : "Voz en off de la escena"
          }
          aria-invalid={errores.dialogo ? true : undefined}
          onChange={(evento) => cambiar({ dialogo: evento.target.value })}
          className="min-h-24 max-h-64"
        />
        {errores.dialogo ? <FieldError>{errores.dialogo}</FieldError> : null}
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <CampoTexto
          id={idDe("texto")}
          etiqueta="Texto en pantalla"
          valor={escena.texto}
          alCambiar={(valor) => cambiar({ texto: valor })}
          max={STORYBOARD_TEXTO_MAX}
          placeholder="Ej. 100% mexicano"
          info="Frase corta que aparece sobre el video."
          error={errores.texto}
        />
        <div className="flex flex-col gap-4">
          <CampoSelect
            id={idDe("sfx")}
            etiqueta="SFX"
            valor={escena.sfx}
            alCambiar={(valor) =>
              cambiar(valor === VALOR_OTRO ? { sfx: valor } : { sfx: valor, sfxOtro: "" })
            }
            opciones={SFX_OPCIONES}
            info="Efecto de sonido de la escena."
            error={errores.sfx}
          />
          {escena.sfx === VALOR_OTRO ? (
            <CampoTexto
              id={idDe("sfxOtro")}
              etiqueta="Especifica el efecto"
              valor={escena.sfxOtro}
              alCambiar={(valor) => cambiar({ sfxOtro: valor })}
              max={STORYBOARD_OTRO_MAX}
              placeholder="Ej. trueno lejano"
              error={errores.sfxOtro}
              requerido
            />
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span className="text-muted-foreground text-xs tabular-nums">
          Escena {indice + 1} de {total}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={indice === 0}
            onClick={() => alMover(escena.id, -1)}
            aria-label={`Subir la escena ${indice + 1}`}
          >
            <ArrowUpIcon data-icon="inline-start" aria-hidden="true" />
            Subir
          </Button>
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={indice === total - 1}
            onClick={() => alMover(escena.id, 1)}
            aria-label={`Bajar la escena ${indice + 1}`}
          >
            <ArrowDownIcon data-icon="inline-start" aria-hidden="true" />
            Bajar
          </Button>
        </div>
      </div>
    </div>
  )
})

/* ── Formulario ───────────────────────────────────────────────────────── */

interface VideosStoryboardProps {
  configurado: boolean
  confirmarAntes: boolean
  onConfirmarChange: (valor: boolean) => void
  /** El turno se creó: se abre su conversación en la pestaña Conversación. */
  onTurnoCreado: (conversationId: string) => void
  /** Hay un turno en curso y el usuario quiere verlo. */
  onVerConversacion: () => void
}

/**
 * Formulario Storyboard: el usuario llena los campos de su historia y al
 * enviarlo se crea una conversación nueva con el brief compilado para fal
 * Agent. Móvil primero: una columna, controles de 44 px de alto y las
 * escenas en un acordeón; el pie con la acción primaria queda fijo.
 */
export function VideosStoryboard({
  configurado,
  confirmarAntes,
  onConfirmarChange,
  onTurnoCreado,
  onVerConversacion,
}: VideosStoryboardProps) {
  const [form, setForm] = React.useState<StoryboardForm>(formularioInicial)
  const [catalogo, setCatalogo] = React.useState<CatalogoUi | null>(null)
  const [catalogoEstado, setCatalogoEstado] = React.useState<EstadoCarga>("cargando")
  const [recargaCatalogo, setRecargaCatalogo] = React.useState(0)
  const [voces, setVoces] = React.useState<{
    modelo: string
    data: VocesUi | null
    fallo: boolean
  } | null>(null)
  const [abiertas, setAbiertas] = React.useState<string[]>([ESCENA_INICIAL])
  const [errores, setErrores] = React.useState<ErrorCampo[]>([])
  const [focoEn, setFocoEn] = React.useState<string | null>(null)
  const [errorEnvio, setErrorEnvio] = React.useState<{
    mensaje: string
    codigo?: string
  } | null>(null)
  const [enviando, setEnviando] = React.useState(false)
  const [escenaAEliminar, setEscenaAEliminar] = React.useState<string | null>(null)
  const [confirmarLimpiar, setConfirmarLimpiar] = React.useState(false)

  /* ── Catálogo de modelos de fal ─────────────────────────────────── */

  React.useEffect(() => {
    const controlador = new AbortController()
    fetch("/api/videos/storyboard/modelos", {
      cache: "no-store",
      signal: controlador.signal,
    })
      .then(async (respuesta) => {
        const cuerpo = (await respuesta.json()) as {
          ok: boolean
          data?: CatalogoUi
        }
        if (!respuesta.ok || !cuerpo.ok || !cuerpo.data) {
          throw new Error("carga_fallida")
        }
        setCatalogo(cuerpo.data)
        setCatalogoEstado("listo")
        // Primer modelo recomendado como default si el usuario no eligió.
        setForm((prev) => {
          const vozModelo = prev.vozModelo || cuerpo.data?.voz[0]?.id || ""
          const musicaModelo =
            prev.musicaModelo || cuerpo.data?.musica[0]?.id || ""
          return prev.vozModelo === vozModelo && prev.musicaModelo === musicaModelo
            ? prev
            : { ...prev, vozModelo, musicaModelo }
        })
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setCatalogoEstado("error")
      })
    return () => controlador.abort()
  }, [recargaCatalogo])

  // Las voces del modelo elegido: lista desplegable cuando el endpoint las
  // publica, campo de texto (Voice ID) cuando no.
  const modeloVoz = form.vozModelo
  React.useEffect(() => {
    if (!modeloVoz) return
    let cancelado = false
    fetch(`/api/videos/storyboard/voces?modelo=${encodeURIComponent(modeloVoz)}`)
      .then(async (respuesta) => {
        const cuerpo = (await respuesta.json()) as {
          ok: boolean
          data?: VocesUi
        }
        if (!respuesta.ok || !cuerpo.ok || !cuerpo.data) {
          throw new Error("carga_fallida")
        }
        if (cancelado) return
        setVoces({ modelo: modeloVoz, data: cuerpo.data, fallo: false })
        // Con lista de voces y sin elección, la voz por defecto del modelo.
        const defecto = cuerpo.data.valorPorDefecto
        if (defecto) {
          setForm((prev) =>
            prev.vozModelo === modeloVoz && !prev.vozId && !prev.vozPersonalizada
              ? { ...prev, vozId: defecto }
              : prev
          )
        }
      })
      .catch(() => {
        if (!cancelado) setVoces({ modelo: modeloVoz, data: null, fallo: true })
      })
    return () => {
      cancelado = true
    }
  }, [modeloVoz])

  const vocesDelModelo =
    voces && voces.modelo === form.vozModelo ? voces.data : undefined
  const cargandoVoces = form.vozModelo !== "" && vocesDelModelo === undefined

  /* ── Errores y foco ─────────────────────────────────────────────── */

  const erroresPorEscena = React.useMemo(() => {
    const mapa = new Map<number, Record<string, string>>()
    for (const error of errores) {
      const coincidencia = /^escenas\.(\d+)\.(.+)$/.exec(error.campo)
      if (!coincidencia) continue
      const indice = Number(coincidencia[1])
      const actual = mapa.get(indice) ?? {}
      actual[coincidencia[2]] = error.mensaje
      mapa.set(indice, actual)
    }
    return mapa
  }, [errores])

  const errorDe = (campo: string): string | undefined =>
    errores.find((error) => error.campo === campo)?.mensaje

  // Lleva el foco al primer campo con error (la escena que lo contiene ya
  // está abierta cuando esto corre).
  React.useEffect(() => {
    if (!focoEn) return
    const elemento = document.getElementById(focoEn)
    elemento?.scrollIntoView({ block: "center" })
    elemento?.focus({ preventScroll: true })
  }, [focoEn])

  function idDeError(campo: string): string | null {
    const coincidencia = /^escenas\.(\d+)\.(.+)$/.exec(campo)
    if (coincidencia) {
      const escena = form.escenas[Number(coincidencia[1])]
      return escena ? `sb-escena-${escena.id}-${coincidencia[2]}` : null
    }
    if (campo === "vozId" && form.vozPersonalizada) return "sb-voz-id-otra"
    return IDS_CAMPOS[campo] ?? null
  }

  const limpiarErrores = () =>
    setErrores((prev) => (prev.length > 0 ? [] : prev))

  /* ── Acciones sobre el formulario ───────────────────────────────── */

  const cambiarCampo = (cambios: Partial<StoryboardForm>) => {
    limpiarErrores()
    setErrorEnvio(null)
    setForm((prev) => ({ ...prev, ...cambios }))
  }

  const cambiarEscena = React.useCallback(
    (id: string, cambios: Partial<EscenaStoryboard>) => {
      limpiarErrores()
      setForm((prev) => ({
        ...prev,
        escenas: prev.escenas.map((escena) =>
          escena.id === id ? { ...escena, ...cambios } : escena
        ),
      }))
    },
    []
  )

  const moverEscena = React.useCallback((id: string, delta: number) => {
    setForm((prev) => {
      const indice = prev.escenas.findIndex((escena) => escena.id === id)
      const destino = indice + delta
      if (indice < 0 || destino < 0 || destino >= prev.escenas.length) return prev
      const escenas = [...prev.escenas]
      ;[escenas[indice], escenas[destino]] = [escenas[destino], escenas[indice]]
      return { ...prev, escenas: renumerarAutomaticas(escenas) }
    })
  }, [])

  function agregarEscena() {
    if (form.escenas.length >= STORYBOARD_ESCENAS_MAX) return
    limpiarErrores()
    const id = crypto.randomUUID()
    setForm((prev) => ({
      ...prev,
      escenas: [
        ...prev.escenas,
        {
          id,
          nombre: `Escena ${prev.escenas.length + 1}`,
          descripcion: "",
          dialogo: "",
          dialogoModo: "voz",
          texto: "",
          sfx: "ninguno",
          sfxOtro: "",
        },
      ],
    }))
    // La escena nueva nace abierta y a la vista.
    setAbiertas((prev) => [...prev, id])
    window.setTimeout(() => {
      document
        .getElementById(`sb-escena-${id}-nombre`)
        ?.scrollIntoView({ block: "center" })
    }, 50)
  }

  function eliminarEscena() {
    if (!escenaAEliminar) return
    const id = escenaAEliminar
    limpiarErrores()
    setEscenaAEliminar(null)
    setAbiertas((prev) => prev.filter((valor) => valor !== id))
    setForm((prev) => {
      const escenas = prev.escenas.filter((escena) => escena.id !== id)
      if (escenas.length === prev.escenas.length) return prev
      // Se renumeran las que seguían con nombre automático.
      return { ...prev, escenas: renumerarAutomaticas(escenas) }
    })
  }

  async function enviar() {
    if (enviando) return
    setErrorEnvio(null)

    const { storyboard, errores: hallados } = normalizarStoryboard(form)
    if (!storyboard) {
      setErrores(hallados)
      // Abre las escenas con error para que su campo sea visible.
      const conError = new Set(
        hallados
          .map((error) => /^escenas\.(\d+)\./.exec(error.campo)?.[1])
          .filter((valor): valor is string => valor !== undefined)
      )
      if (conError.size > 0) {
        setAbiertas((prev) => [
          ...prev,
          ...form.escenas
            .filter((_, indice) => conError.has(String(indice)))
            .map((escena) => escena.id)
            .filter((id) => !prev.includes(id)),
        ])
      }
      setFocoEn(null)
      window.setTimeout(() => setFocoEn(idDeError(hallados[0].campo)), 50)
      return
    }

    setEnviando(true)
    try {
      const respuesta = await fetch("/api/videos/storyboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          storyboard: form,
          confirmBeforeGenerating: confirmarAntes,
        }),
      })
      const cuerpo = (await respuesta.json()) as {
        ok: boolean
        data?: { conversationId: string }
        error?: { code?: string; message?: string }
      }
      if (!respuesta.ok || !cuerpo.ok || !cuerpo.data) {
        setErrorEnvio({
          mensaje:
            (cuerpo.error?.code && ERRORES_ENVIO[cuerpo.error.code]) ??
            cuerpo.error?.message ??
            "No se pudo enviar el storyboard.",
          codigo: cuerpo.error?.code,
        })
        return
      }
      toast.success("Storyboard enviado. Sigue al agente en Conversación.")
      onTurnoCreado(cuerpo.data.conversationId)
    } catch {
      setErrorEnvio({ mensaje: "No se pudo enviar el storyboard; revisa tu conexión." })
    } finally {
      setEnviando(false)
    }
  }

  /* ── Derivados de presentación ──────────────────────────────────── */

  const opcionesVoz =
    catalogo?.voz.map((modelo) => ({ valor: modelo.id, etiqueta: modelo.titulo })) ?? []
  const opcionesMusica =
    catalogo?.musica.map((modelo) => ({ valor: modelo.id, etiqueta: modelo.titulo })) ?? []
  const catalogoListo = catalogoEstado === "listo" && catalogo !== null

  // `Number("")` es 0: el campo vacío se trata como sin dato.
  const segundos = form.duracion.trim() === "" ? Number.NaN : Number(form.duracion)
  const porEscena = Number.isFinite(segundos)
    ? segundos / Math.max(1, form.escenas.length)
    : Number.NaN
  const duracionCorta =
    Number.isFinite(porEscena) && porEscena < 2 && form.escenas.length > 0

  const listaVoces = vocesDelModelo?.valores ?? null
  const vozDefecto = vocesDelModelo?.valorPorDefecto ?? null

  return (
    <Card className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 gap-0 overflow-hidden py-0">
      <CardHeader className="border-b px-4 py-3">
        <CardTitle className="flex items-center gap-1 text-xl font-semibold">
          Storyboard
          <InfoHint label="Más información sobre el storyboard" titulo="Storyboard">
            Llena los campos de tu historia y el agente de fal produce el
            video: un clip por escena, con la voz en off, la música y los
            subtítulos que elijas. Se crea una conversación nueva y sigues el
            avance en la pestaña Conversación. Lo que escribas viaja a fal.ai.
          </InfoHint>
        </CardTitle>
      </CardHeader>

      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(evento) => {
          evento.preventDefault()
          void enviar()
        }}
      >
        <CardContent className="min-h-0 flex-1 overflow-y-auto py-4">
          <div className="flex flex-col gap-8">
            <Seccion
              id="sb-seccion-produccion"
              titulo="Producción"
              explicacion="Datos generales del video: de qué trata, cómo se ve y cuánto dura."
            >
              <CampoTexto
                id="sb-titulo"
                etiqueta="Título"
                valor={form.titulo}
                alCambiar={(valor) => cambiarCampo({ titulo: valor })}
                max={STORYBOARD_TITULO_MAX}
                placeholder="Ej. El café de la abuela"
                error={errorDe("titulo")}
                requerido
              />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <CampoSelect
                  id="sb-tipo"
                  etiqueta="Tipo de video"
                  valor={form.tipo}
                  alCambiar={(valor) => cambiarCampo({ tipo: valor })}
                  opciones={TIPOS_VIDEO}
                  error={errorDe("tipo")}
                />
                <CampoSelect
                  id="sb-estilo"
                  etiqueta="Estilo"
                  valor={form.estilo}
                  alCambiar={(valor) => cambiarCampo({ estilo: valor })}
                  opciones={ESTILOS_VISUALES}
                  error={errorDe("estilo")}
                />
              </div>
              {form.tipo === VALOR_OTRO ? (
                <CampoTexto
                  id="sb-tipo-otro"
                  etiqueta="Especifica el tipo de video"
                  valor={form.tipoOtro}
                  alCambiar={(valor) => cambiarCampo({ tipoOtro: valor })}
                  max={STORYBOARD_OTRO_MAX}
                  placeholder="Ej. Video de cumpleaños"
                  error={errorDe("tipoOtro")}
                  requerido
                />
              ) : null}
              {form.estilo === VALOR_OTRO ? (
                <CampoTexto
                  id="sb-estilo-otro"
                  etiqueta="Especifica el estilo"
                  valor={form.estiloOtro}
                  alCambiar={(valor) => cambiarCampo({ estiloOtro: valor })}
                  max={STORYBOARD_OTRO_MAX}
                  placeholder="Ej. Stop motion"
                  error={errorDe("estiloOtro")}
                  requerido
                />
              ) : null}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <CampoSelect
                  id="sb-formato"
                  etiqueta="Formato"
                  valor={form.formato}
                  alCambiar={(valor) => cambiarCampo({ formato: valor })}
                  opciones={FORMATOS_VIDEO}
                  error={errorDe("formato")}
                />
                <CampoTexto
                  id="sb-duracion"
                  etiqueta="Duración (segundos)"
                  valor={form.duracion}
                  alCambiar={(valor) =>
                    cambiarCampo({ duracion: valor.replace(/\D/g, "").slice(0, 3) })
                  }
                  max={3}
                  sinContador
                  inputMode="numeric"
                  placeholder={`${STORYBOARD_DURACION_MIN}–${STORYBOARD_DURACION_MAX}`}
                  descripcion={
                    Number.isFinite(porEscena) ? (
                      <>
                        ≈ {segundosPorEscena(segundos, form.escenas.length)} s por
                        escena
                        {duracionCorta
                          ? ". Queda menos de 2 s por escena: considera alargar el video o quitar escenas."
                          : ""}
                      </>
                    ) : (
                      `Entre ${STORYBOARD_DURACION_MIN} y ${STORYBOARD_DURACION_MAX} segundos en total.`
                    )
                  }
                  error={errorDe("duracion")}
                  requerido
                />
              </div>
            </Seccion>

            <Seccion
              id="sb-seccion-audio"
              titulo="Audio"
              explicacion="Los modelos son los endpoints de fal.ai que el agente usa para la voz y la música. Deja el Voice ID vacío para usar la voz por defecto del modelo."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <CampoSelect
                  id="sb-voz-modelo"
                  etiqueta="Modelo de voz en off"
                  valor={form.vozModelo}
                  alCambiar={(valor) =>
                    cambiarCampo({
                      vozModelo: valor,
                      vozId: "",
                      vozPersonalizada: false,
                    })
                  }
                  opciones={opcionesVoz}
                  placeholder={
                    catalogoEstado === "cargando" ? "Cargando modelos…" : "Selecciona un modelo"
                  }
                  descripcion={
                    catalogoEstado === "error" ? (
                      <span className="flex flex-wrap items-center gap-2">
                        No se pudieron cargar los modelos.
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto p-0"
                          onClick={() => {
                            setCatalogoEstado("cargando")
                            setRecargaCatalogo((token) => token + 1)
                          }}
                        >
                          Reintentar
                        </Button>
                      </span>
                    ) : null
                  }
                  info={
                    <span className="flex flex-col gap-1">
                      <span>Endpoint de fal.ai que genera la voz del narrador.</span>
                      {form.vozModelo ? (
                        <span className="font-mono text-xs break-all">{form.vozModelo}</span>
                      ) : null}
                    </span>
                  }
                  error={errorDe("vozModelo")}
                  deshabilitado={!catalogoListo}
                />
                <CampoSelect
                  id="sb-musica-modelo"
                  etiqueta="Modelo de música de fondo"
                  valor={form.musicaModelo}
                  alCambiar={(valor) => cambiarCampo({ musicaModelo: valor })}
                  opciones={opcionesMusica}
                  placeholder={
                    catalogoEstado === "cargando" ? "Cargando modelos…" : "Selecciona un modelo"
                  }
                  descripcion={
                    catalogoEstado === "error" ? "No se pudieron cargar los modelos." : null
                  }
                  info={
                    catalogoEstado === "error" ? (
                      "No se pudieron cargar los modelos."
                    ) : (
                      <span className="flex flex-col gap-1">
                        <span>Endpoint de fal.ai que compone la música instrumental.</span>
                        {form.musicaModelo ? (
                          <span className="font-mono text-xs break-all">{form.musicaModelo}</span>
                        ) : null}
                      </span>
                    )
                  }
                  error={errorDe("musicaModelo")}
                  deshabilitado={!catalogoListo}
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {cargandoVoces ? (
                  <Field>
                    <div className="flex w-full items-center gap-1">
                      <FieldLabel htmlFor="sb-voz-id">Voice ID</FieldLabel>
                      <InfoHint
                        label="Más información sobre el voice id"
                        titulo="Voice ID"
                      >
                        Voz con la que el narrador lee todas las escenas.
                      </InfoHint>
                    </div>
                    <Input
                      id="sb-voz-id"
                      className="h-11"
                      disabled
                      readOnly
                      placeholder="Cargando voces…"
                    />
                  </Field>
                ) : listaVoces ? (
                  <CampoSelect
                    id="sb-voz-id"
                    etiqueta="Voice ID"
                    valor={form.vozPersonalizada ? VALOR_OTRO : form.vozId}
                    alCambiar={(valor) =>
                      cambiarCampo(
                        valor === VALOR_OTRO
                          ? { vozPersonalizada: true, vozId: "" }
                          : { vozPersonalizada: false, vozId: valor }
                      )
                    }
                    opciones={[
                      ...listaVoces.map((voz) => ({ valor: voz, etiqueta: voz })),
                      { valor: VALOR_OTRO, etiqueta: "Otra (especificar)" },
                    ]}
                    placeholder="Voz por defecto del modelo"
                    info="Voz con la que el narrador lee todas las escenas. «Otra (especificar)» acepta cualquier Voice ID del modelo."
                    error={form.vozPersonalizada ? undefined : errorDe("vozId")}
                  />
                ) : (
                  <CampoTexto
                    id="sb-voz-id"
                    etiqueta="Voice ID"
                    valor={form.vozId}
                    alCambiar={(valor) => cambiarCampo({ vozId: valor })}
                    max={80}
                    placeholder={vozDefecto ? `Ej. ${vozDefecto}` : "Ej. Rachel"}
                    info="Identificador de la voz del modelo. Vacío usa su voz por defecto."
                    error={errorDe("vozId")}
                  />
                )}
                <CampoSelect
                  id="sb-musica-estilo"
                  etiqueta="Estilo de la música"
                  valor={form.musicaEstilo}
                  alCambiar={(valor) => cambiarCampo({ musicaEstilo: valor })}
                  opciones={ESTILOS_MUSICA}
                  error={errorDe("musicaEstilo")}
                />
              </div>
              {form.vozPersonalizada && listaVoces ? (
                <CampoTexto
                  id="sb-voz-id-otra"
                  etiqueta="Voice ID (otra)"
                  valor={form.vozId}
                  alCambiar={(valor) => cambiarCampo({ vozId: valor })}
                  max={80}
                  placeholder="Ej. Brian"
                  error={errorDe("vozId")}
                />
              ) : null}
              {form.musicaEstilo === VALOR_OTRO ? (
                <CampoTexto
                  id="sb-musica-estilo-otro"
                  etiqueta="Especifica el estilo"
                  valor={form.musicaEstiloOtro}
                  alCambiar={(valor) => cambiarCampo({ musicaEstiloOtro: valor })}
                  max={STORYBOARD_OTRO_MAX}
                  placeholder="Ej. Mariachi"
                  error={errorDe("musicaEstiloOtro")}
                  requerido
                />
              ) : null}
            </Seccion>

            <Seccion
              id="sb-seccion-subtitulos"
              titulo="Subtítulos"
              explicacion="Los subtítulos siguen la voz en off con los tiempos reales de cada palabra."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <CampoSelect
                  id="sb-subtitulos"
                  etiqueta="Estilo de subtítulos"
                  valor={form.subtitulos}
                  alCambiar={(valor) => cambiarCampo({ subtitulos: valor })}
                  opciones={ESTILOS_SUBTITULOS}
                  error={errorDe("subtitulos")}
                />
                <CampoSelect
                  id="sb-subtitulos-posicion"
                  etiqueta="Posición de los subtítulos"
                  valor={form.subtitulosPosicion}
                  alCambiar={(valor) => cambiarCampo({ subtitulosPosicion: valor })}
                  opciones={POSICIONES_SUBTITULOS}
                  error={errorDe("subtitulosPosicion")}
                />
              </div>
              {form.subtitulos === VALOR_OTRO ? (
                <CampoTexto
                  id="sb-subtitulos-otro"
                  etiqueta="Especifica el estilo de subtítulos"
                  valor={form.subtitulosOtro}
                  alCambiar={(valor) => cambiarCampo({ subtitulosOtro: valor })}
                  max={STORYBOARD_OTRO_MAX}
                  placeholder="Ej. Letra mayúscula amarilla"
                  error={errorDe("subtitulosOtro")}
                  requerido
                />
              ) : null}
            </Seccion>

            <Seccion
              id="sb-seccion-escenas"
              titulo="Escenas"
              explicacion="Cada escena es un clip del video, en el orden en que las acomodes. El narrador lee el diálogo de cada una y el texto en pantalla aparece sobre su clip."
            >
              <div id="sb-escenas" className="scroll-mt-4 rounded-xl border px-3">
                {form.escenas.length === 0 ? (
                  <p className="text-muted-foreground py-6 text-center text-sm">
                    Agrega tu primera escena.
                  </p>
                ) : (
                  <Accordion
                    multiple
                    value={abiertas}
                    onValueChange={(valor) =>
                      setAbiertas(Array.isArray(valor) ? [...valor] : [])
                    }
                  >
                    {form.escenas.map((escena, indice) => {
                      const erroresEscena = erroresPorEscena.get(indice)
                      return (
                        <AccordionItem key={escena.id} value={escena.id}>
                          <div className="flex items-center gap-1">
                            <div className="min-w-0 flex-1">
                              <AccordionTrigger
                                className="py-3 hover:no-underline"
                                aria-label={`Escena ${indice + 1}: ${escena.nombre || "sin nombre"}`}
                              >
                                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                  <span className="flex items-center gap-1.5">
                                    {esNombreAutomatico(escena.nombre) &&
                                    escena.nombre === `Escena ${indice + 1}` ? null : (
                                      <span className="text-muted-foreground text-xs">
                                        Escena {indice + 1}
                                      </span>
                                    )}
                                    {erroresEscena ? (
                                      <Badge variant="destructive-light" size="sm">
                                        Revisar
                                      </Badge>
                                    ) : null}
                                  </span>
                                  <span className="truncate font-medium">
                                    {escena.nombre || "Sin nombre"}
                                  </span>
                                </span>
                              </AccordionTrigger>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="relative shrink-0 after:absolute after:content-[''] after:-inset-2"
                              aria-label={`Eliminar la escena ${indice + 1}`}
                              disabled={form.escenas.length === 1}
                              onClick={() => setEscenaAEliminar(escena.id)}
                            >
                              <Trash2Icon aria-hidden="true" className="text-muted-foreground" />
                            </Button>
                          </div>
                          <AccordionContent className="pb-4">
                            <EscenaEditor
                              escena={escena}
                              indice={indice}
                              total={form.escenas.length}
                              errores={erroresEscena ?? SIN_ERRORES}
                              alCambiar={cambiarEscena}
                              alMover={moverEscena}
                            />
                          </AccordionContent>
                        </AccordionItem>
                      )
                    })}
                  </Accordion>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="w-full sm:w-auto sm:self-start"
                  disabled={form.escenas.length >= STORYBOARD_ESCENAS_MAX}
                  onClick={agregarEscena}
                >
                  <PlusIcon data-icon="inline-start" aria-hidden="true" />
                  Agregar escena
                </Button>
                <p className="text-muted-foreground text-xs">
                  {form.escenas.length} de {STORYBOARD_ESCENAS_MAX} escenas
                </p>
              </div>
            </Seccion>
          </div>
        </CardContent>

        <CardFooter className="shrink-0 flex-col items-stretch gap-3 py-4">
          {!configurado ? (
            <Alert>
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>El agente de videos no está configurado</AlertTitle>
              <AlertDescription>
                Falta la clave del agente en el servidor. Contacta al
                administrador para habilitar el módulo.
              </AlertDescription>
            </Alert>
          ) : null}
          {errores.length > 0 ? (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>Completa los campos marcados</AlertTitle>
              <AlertDescription>
                {`Hay ${errores.length} ${
                  errores.length === 1 ? "campo pendiente" : "campos pendientes"
                }; te llevamos al primero.`}
              </AlertDescription>
            </Alert>
          ) : null}
          {errorEnvio ? (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>No se pudo enviar el storyboard</AlertTitle>
              <AlertDescription className="flex flex-col gap-2">
                <span>{errorEnvio.mensaje}</span>
                {errorEnvio.codigo === "turno_en_curso" ? (
                  <div>
                    <Button type="button" variant="outline" size="sm" onClick={onVerConversacion}>
                      Ir a la conversación
                    </Button>
                  </div>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <Label
              htmlFor="videos-confirmar-storyboard"
              className="text-muted-foreground text-xs font-normal"
            >
              Pedir confirmación antes de generar
            </Label>
            <Switch
              id="videos-confirmar-storyboard"
              size="sm"
              checked={confirmarAntes}
              onCheckedChange={(valor) => onConfirmarChange(valor === true)}
            />
          </div>
          {/* Móvil: la acción primaria queda al final (zona del pulgar). */}
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="ghost"
              size="lg"
              disabled={enviando}
              onClick={() => setConfirmarLimpiar(true)}
            >
              Limpiar formulario
            </Button>
            <Button
              type="submit"
              size="lg"
              className="w-full sm:w-auto"
              disabled={enviando || !configurado}
            >
              {enviando ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <ClapperboardIcon data-icon="inline-start" aria-hidden="true" />
              )}
              Crear video
            </Button>
          </div>
        </CardFooter>
      </form>

      <AlertDialog
        open={escenaAEliminar !== null}
        onOpenChange={(abierto) => {
          if (!abierto) setEscenaAEliminar(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2Icon aria-hidden="true" />
            </AlertDialogMedia>
            <AlertDialogTitle>¿Eliminar esta escena?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borra con su descripción, diálogo, texto y efecto de sonido.
              Las demás escenas conservan su lugar. Esta acción no se puede
              deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" size="sm" onClick={eliminarEscena}>
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmarLimpiar} onOpenChange={setConfirmarLimpiar}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2Icon aria-hidden="true" />
            </AlertDialogMedia>
            <AlertDialogTitle>¿Limpiar el formulario?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borran todos los campos y las escenas del storyboard. El
              video que ya hayas creado no se afecta.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => {
                setForm(formularioInicial())
                setAbiertas([ESCENA_INICIAL])
                setErrores([])
                setErrorEnvio(null)
              }}
            >
              Limpiar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
