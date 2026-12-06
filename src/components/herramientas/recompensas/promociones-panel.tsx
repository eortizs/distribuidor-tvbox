"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  PackageIcon,
  PencilIcon,
  PercentIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"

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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { normalizarTexto, type Articulo } from "@/lib/articulos"
import { cantidadTexto } from "@/lib/nota-digital"
import { paymentOrderMoney } from "@/lib/links-pago"
import {
  PROMOCION_TIPOS,
  aplicarPromocion,
  estadoPromocion,
  motivoPromocionEtiqueta,
  precioListaDeCombo,
  textoCupo,
  textoVigencia,
  validarComboInput,
  validarPromocionInput,
  type Combo,
  type MotivoPromocion,
  type PromocionArticulo,
} from "@/lib/promociones"

/*
 * Pestaña «Promociones» del módulo Recompensas: promociones por artículo
 * (2x1 / 3x2) y combos/paquetes, con cupo de unidades («los siguientes 100»)
 * y vigencia («hasta …»). El estado de cada uno se CALCULA con
 * `estadoPromocion` — el dueño solo configura.
 *
 * La lista se adopta del snapshot de la RSC en render (el refresh de
 * realtime del módulo ya llega por el provider) y cada mutación actualiza
 * la fila local con la respuesta del servidor + `router.refresh()`.
 */

type Respuesta = {
  ok?: boolean
  data?: unknown
  error?: { code?: string; message?: string; details?: unknown }
} | null

async function leerRespuesta(response: Response): Promise<Respuesta> {
  try {
    return (await response.json()) as NonNullable<Respuesta>
  } catch {
    return null
  }
}

function textoDeError(body: Respuesta, fallback: string): string {
  return body?.error?.message ?? fallback
}

const BADGE_MOTIVO: Record<
  MotivoPromocion,
  "success-light" | "secondary" | "warning-light"
> = {
  ok: "success-light",
  pausada: "secondary",
  articulo_archivado: "secondary",
  fuera_de_vigencia: "secondary",
  cupo_agotado: "warning-light",
}

function fechaCorta(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number)
  if (!y || !m || !d) return iso
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)))
}

function vigenciaTexto(promo: { desde: string | null; hasta: string | null }): string {
  return textoVigencia(promo, fechaCorta)
}

/* ------------------------------ borrador ---------------------------------- */

type BorradorPromocion = {
  id: string | null
  articuloId: string
  articuloNombre: string
  articuloSku: string
  tipo: string
  unidadesMax: string
  desde: string
  hasta: string
  activa: boolean
  version: number | null
}

type ItemComboBorrador = {
  articuloId: string
  nombre: string
  sku: string
  precioUnitario: number
  cantidad: number
}

type BorradorCombo = {
  id: string | null
  nombre: string
  descripcion: string
  items: ItemComboBorrador[]
  precio: string
  unidadesMax: string
  desde: string
  hasta: string
  activo: boolean
  version: number | null
}

export function PromocionesPanel({
  promociones,
  combos,
  hoyIso,
  esPropietario,
  catalogo,
  asegurarCatalogo,
}: {
  promociones: PromocionArticulo[]
  combos: Combo[]
  hoyIso: string | null
  esPropietario: boolean
  /** Catálogo para los pickers (bajo demanda); null = sin cargar. */
  catalogo: Articulo[] | null
  /** Carga el catálogo si falta y lo devuelve. */
  asegurarCatalogo: () => Promise<Articulo[]>
}) {
  const router = useRouter()

  // Adopción EN RENDER del snapshot del servidor (sin effects).
  const [servidor, setServidor] = React.useState({ promociones, combos })
  const [promos, setPromos] = React.useState(promociones)
  const [listaCombos, setListaCombos] = React.useState(combos)
  if (
    servidor.promociones !== promociones ||
    servidor.combos !== combos
  ) {
    setServidor({ promociones, combos })
    setPromos(promociones)
    setListaCombos(combos)
  }

  /* --------------------------- sheet promoción ---------------------------- */

  const [sheetPromo, setSheetPromo] = React.useState(false)
  const [borradorPromo, setBorradorPromo] =
    React.useState<BorradorPromocion | null>(null)
  const [busquedaPromo, setBusquedaPromo] = React.useState("")
  const [guardandoPromo, setGuardandoPromo] = React.useState(false)

  /* ----------------------------- sheet combo ------------------------------ */

  const [sheetCombo, setSheetCombo] = React.useState(false)
  const [borradorCombo, setBorradorCombo] = React.useState<BorradorCombo | null>(
    null
  )
  const [busquedaCombo, setBusquedaCombo] = React.useState("")
  const [guardandoCombo, setGuardandoCombo] = React.useState(false)

  /* ------------------------------ pickers --------------------------------- */

  const indice = React.useMemo(
    () =>
      (catalogo ?? []).map((articulo) => ({
        articulo,
        clave: normalizarTexto(
          `${articulo.nombre} ${articulo.sku} ${articulo.categoria ?? ""}`
        ),
      })),
    [catalogo]
  )

  const resultados = React.useCallback(
    (termino: string, excluir: (articulo: Articulo) => boolean) => {
      const aguja = normalizarTexto(termino.trim())
      if (aguja.length < 2) return []
      return indice
        .filter((item) => item.clave.includes(aguja) && !excluir(item.articulo))
        .map((item) => item.articulo)
        .slice(0, 20)
    },
    [indice]
  )

  const resultadosPromo = React.useMemo(
    () =>
      resultados(
        busquedaPromo,
        (articulo) =>
          promos.some((promo) => promo.articuloId === articulo.id) &&
          articulo.id !== borradorPromo?.articuloId
      ),
    [resultados, busquedaPromo, promos, borradorPromo?.articuloId]
  )

  const resultadosCombo = React.useMemo(
    () =>
      resultados(
        busquedaCombo,
        (articulo) =>
          borradorCombo?.items.some((item) => item.articuloId === articulo.id) ??
          false
      ),
    [resultados, busquedaCombo, borradorCombo?.items]
  )

  /* --------------------------- acciones: promo --------------------------- */

  const abrirNuevaPromo = React.useCallback(() => {
    setBorradorPromo({
      id: null,
      articuloId: "",
      articuloNombre: "",
      articuloSku: "",
      tipo: "2x1",
      unidadesMax: "",
      desde: "",
      hasta: "",
      activa: true,
      version: null,
    })
    setBusquedaPromo("")
    setSheetPromo(true)
    void asegurarCatalogo()
  }, [asegurarCatalogo])

  const abrirEdicionPromo = React.useCallback((promo: PromocionArticulo) => {
    setBorradorPromo({
      id: promo.id,
      articuloId: promo.articuloId,
      articuloNombre: promo.nombre,
      articuloSku: promo.sku,
      tipo: promo.etiqueta,
      unidadesMax: promo.unidadesMax === null ? "" : String(promo.unidadesMax),
      desde: promo.desde ?? "",
      hasta: promo.hasta ?? "",
      activa: promo.activa,
      version: promo.version,
    })
    setBusquedaPromo("")
    setSheetPromo(true)
    void asegurarCatalogo()
  }, [asegurarCatalogo])

  const cerrarSheetPromo = React.useCallback(() => {
    if (guardandoPromo) return
    setSheetPromo(false)
    setBorradorPromo(null)
    setBusquedaPromo("")
  }, [guardandoPromo])

  const guardarPromo = React.useCallback(async () => {
    if (!borradorPromo || guardandoPromo || !esPropietario) return
    const validacion = validarPromocionInput({
      articuloId: borradorPromo.articuloId,
      tipo: borradorPromo.tipo,
      unidadesMax: borradorPromo.unidadesMax,
      desde: borradorPromo.desde || null,
      hasta: borradorPromo.hasta || null,
      activa: borradorPromo.activa,
    })
    if (!validacion.ok) {
      toast.error(validacion.error)
      return
    }
    setGuardandoPromo(true)
    try {
      const esEdicion = borradorPromo.id !== null
      const response = await fetch(
        esEdicion
          ? `/api/recompensas/promociones/${borradorPromo.id}`
          : "/api/recompensas/promociones",
        {
          method: esEdicion ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            esEdicion
              ? { ...validacion.valor, version: borradorPromo.version }
              : validacion.valor
          ),
        }
      )
      const body = await leerRespuesta(response)
      if (response.status === 409) {
        toast.error(
          body?.error?.message ??
            "La promoción cambió en otro dispositivo. Recarga la página."
        )
        router.refresh()
        return
      }
      if (!response.ok || !body?.ok) {
        toast.error(
          textoDeError(body, "No se pudo guardar la promoción. Intenta de nuevo.")
        )
        return
      }
      const creada = body.data as PromocionArticulo
      setPromos((prev) =>
        esEdicion
          ? prev.map((item) => (item.id === creada.id ? creada : item))
          : [creada, ...prev]
      )
      setSheetPromo(false)
      setBorradorPromo(null)
      toast.success(esEdicion ? "Promoción actualizada" : "Promoción creada")
      router.refresh()
    } catch {
      toast.error("No se pudo guardar la promoción. Revisa tu conexión.")
    } finally {
      setGuardandoPromo(false)
    }
  }, [borradorPromo, esPropietario, guardandoPromo, router])

  /* --------------------------- acciones: combo --------------------------- */

  const abrirNuevoCombo = React.useCallback(() => {
    setBorradorCombo({
      id: null,
      nombre: "",
      descripcion: "",
      items: [],
      precio: "",
      unidadesMax: "",
      desde: "",
      hasta: "",
      activo: true,
      version: null,
    })
    setBusquedaCombo("")
    setSheetCombo(true)
    void asegurarCatalogo()
  }, [asegurarCatalogo])

  const abrirEdicionCombo = React.useCallback((combo: Combo) => {
    setBorradorCombo({
      id: combo.id,
      nombre: combo.nombre,
      descripcion: combo.descripcion ?? "",
      items: combo.items.map((item) => ({
        articuloId: item.articuloId,
        nombre: item.nombre,
        sku: item.sku,
        precioUnitario: item.precioUnitario,
        cantidad: item.cantidad,
      })),
      precio: String(combo.precio),
      unidadesMax: combo.unidadesMax === null ? "" : String(combo.unidadesMax),
      desde: combo.desde ?? "",
      hasta: combo.hasta ?? "",
      activo: combo.activo,
      version: combo.version,
    })
    setBusquedaCombo("")
    setSheetCombo(true)
    void asegurarCatalogo()
  }, [asegurarCatalogo])

  const cerrarSheetCombo = React.useCallback(() => {
    if (guardandoCombo) return
    setSheetCombo(false)
    setBorradorCombo(null)
    setBusquedaCombo("")
  }, [guardandoCombo])

  const agregarItemCombo = React.useCallback((articulo: Articulo) => {
    setBorradorCombo((prev) => {
      if (!prev) return prev
      if (prev.items.some((item) => item.articuloId === articulo.id)) return prev
      const items = [
        ...prev.items,
        {
          articuloId: articulo.id,
          nombre: articulo.nombre,
          sku: articulo.sku,
          precioUnitario: articulo.precioUnitario,
          cantidad: 1,
        },
      ]
      return { ...prev, items, precio: String(precioListaDeCombo(items)) }
    })
    setBusquedaCombo("")
  }, [])

  const cambiarCantidadCombo = React.useCallback(
    (articuloId: string, cantidad: number) => {
      setBorradorCombo((prev) => {
        if (!prev) return prev
        const items = prev.items
          .map((item) =>
            item.articuloId === articuloId
              ? { ...item, cantidad: Math.min(9999.999, Math.max(0, cantidad)) }
              : item
          )
          .filter((item) => item.cantidad > 0)
        return { ...prev, items }
      })
    },
    []
  )

  const guardarCombo = React.useCallback(async () => {
    if (!borradorCombo || guardandoCombo || !esPropietario) return
    const validacion = validarComboInput({
      nombre: borradorCombo.nombre,
      descripcion: borradorCombo.descripcion || null,
      items: borradorCombo.items.map((item) => ({
        articuloId: item.articuloId,
        cantidad: item.cantidad,
      })),
      precio: borradorCombo.precio,
      unidadesMax: borradorCombo.unidadesMax,
      desde: borradorCombo.desde || null,
      hasta: borradorCombo.hasta || null,
      activo: borradorCombo.activo,
    })
    if (!validacion.ok) {
      toast.error(validacion.error)
      return
    }
    setGuardandoCombo(true)
    try {
      const esEdicion = borradorCombo.id !== null
      const response = await fetch(
        esEdicion
          ? `/api/recompensas/combos/${borradorCombo.id}`
          : "/api/recompensas/combos",
        {
          method: esEdicion ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            esEdicion
              ? { ...validacion.valor, version: borradorCombo.version }
              : validacion.valor
          ),
        }
      )
      const body = await leerRespuesta(response)
      if (response.status === 409) {
        toast.error(
          body?.error?.message ??
            "El combo cambió en otro dispositivo. Recarga la página."
        )
        router.refresh()
        return
      }
      if (!response.ok || !body?.ok) {
        toast.error(
          textoDeError(body, "No se pudo guardar el combo. Intenta de nuevo.")
        )
        return
      }
      const creado = body.data as Combo
      setListaCombos((prev) =>
        esEdicion
          ? prev.map((item) => (item.id === creado.id ? creado : item))
          : [creado, ...prev]
      )
      setSheetCombo(false)
      setBorradorCombo(null)
      toast.success(esEdicion ? "Combo actualizado" : "Combo creado")
      router.refresh()
    } catch {
      toast.error("No se pudo guardar el combo. Revisa tu conexión.")
    } finally {
      setGuardandoCombo(false)
    }
  }, [borradorCombo, esPropietario, guardandoCombo, router])

  /* -------------------------------- render -------------------------------- */

  const precioListaBorrador = borradorCombo
    ? precioListaDeCombo(borradorCombo.items)
    : 0

  return (
    <div className="flex flex-col gap-5">
      {/* ========================= PROMOCIONES ========================= */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-col">
            <h3 className="text-base font-semibold">Promociones por artículo</h3>
            <p className="text-muted-foreground text-xs">
              2×1 o 3×2 con cupo de unidades y vigencia. Aplican al armar la
              comanda en Pedidos.
            </p>
          </div>
          {esPropietario ? (
            <Button size="sm" className="ml-auto shrink-0" onClick={abrirNuevaPromo}>
              <PlusIcon aria-hidden="true" />
              Nueva promoción
            </Button>
          ) : null}
        </div>

        {promos.length === 0 ? (
          <Empty className="border-0 py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PercentIcon />
              </EmptyMedia>
              <EmptyTitle>Sin promociones todavía</EmptyTitle>
              <EmptyDescription>
                {esPropietario
                  ? "Elige un artículo y asígnale 2×1 o 3×2. Puedes limitar cuántas unidades entran y hasta cuándo."
                  : "El propietario aún no define promociones."}
              </EmptyDescription>
            </EmptyHeader>
            {esPropietario ? (
              <Button onClick={abrirNuevaPromo}>
                <PlusIcon aria-hidden="true" />
                Nueva promoción
              </Button>
            ) : null}
          </Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {promos.map((promo) => {
              const estado = estadoPromocion(promo, {
                hoyIso: hoyIso ?? undefined,
                articuloActivo: promo.articuloActivo,
              })
              return (
                <li
                  key={promo.id}
                  className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
                    <PercentIcon className="size-4" aria-hidden="true" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium">
                        {promo.nombre}
                      </span>
                      <Badge variant="info-light" size="sm">
                        {promo.etiqueta}
                      </Badge>
                      <Badge variant={BADGE_MOTIVO[estado.motivo]} size="sm">
                        {motivoPromocionEtiqueta(estado.motivo)}
                      </Badge>
                    </div>
                    <span className="text-muted-foreground truncate text-xs">
                      {promo.sku} · {paymentOrderMoney(promo.precioUnitario)} ·{" "}
                      {textoCupo(promo, estado.unidadesRestantes)} ·{" "}
                      {vigenciaTexto(promo)}
                    </span>
                  </div>
                  {esPropietario ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Editar la promoción de ${promo.nombre}`}
                      className="relative after:content-[''] after:absolute after:-inset-2 shrink-0"
                      onClick={() => abrirEdicionPromo(promo)}
                    >
                      <PencilIcon aria-hidden="true" />
                    </Button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* ============================ COMBOS ============================ */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-col">
            <h3 className="text-base font-semibold">Combos y paquetes</h3>
            <p className="text-muted-foreground text-xs">
              Varios artículos a un precio fijo de paquete, con cupo y vigencia.
            </p>
          </div>
          {esPropietario ? (
            <Button size="sm" className="ml-auto shrink-0" onClick={abrirNuevoCombo}>
              <PlusIcon aria-hidden="true" />
              Nuevo combo
            </Button>
          ) : null}
        </div>

        {listaCombos.length === 0 ? (
          <Empty className="border-0 py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PackageIcon />
              </EmptyMedia>
              <EmptyTitle>Sin combos todavía</EmptyTitle>
              <EmptyDescription>
                {esPropietario
                  ? "Arma un paquete con los artículos que vendes juntos y dale un precio especial."
                  : "El propietario aún no define combos."}
              </EmptyDescription>
            </EmptyHeader>
            {esPropietario ? (
              <Button onClick={abrirNuevoCombo}>
                <PlusIcon aria-hidden="true" />
                Nuevo combo
              </Button>
            ) : null}
          </Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {listaCombos.map((combo) => {
              const estado = estadoPromocion(
                {
                  activa: combo.activo,
                  desde: combo.desde,
                  hasta: combo.hasta,
                  unidadesMax: combo.unidadesMax,
                  unidadesUsadas: combo.unidadesUsadas,
                },
                {
                  hoyIso: hoyIso ?? undefined,
                  articuloActivo: combo.items.every((item) => item.articuloActivo),
                }
              )
              return (
                <li
                  key={combo.id}
                  className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
                    <PackageIcon className="size-4" aria-hidden="true" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium">
                        {combo.nombre}
                      </span>
                      <Badge variant={BADGE_MOTIVO[estado.motivo]} size="sm">
                        {motivoPromocionEtiqueta(estado.motivo)}
                      </Badge>
                    </div>
                    <span className="text-muted-foreground line-clamp-2 text-xs">
                      {combo.items
                        .map((item) => `${item.cantidad}× ${item.nombre}`)
                        .join(" + ") || "Sin artículos"}
                      {" · "}
                      {paymentOrderMoney(combo.precio)}
                      {combo.ahorro > 0
                        ? ` (ahorra ${paymentOrderMoney(combo.ahorro)})`
                        : ""}
                      {" · "}
                      {textoCupo(combo, estado.unidadesRestantes)} ·{" "}
                      {vigenciaTexto(combo)}
                    </span>
                  </div>
                  {esPropietario ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Editar el combo ${combo.nombre}`}
                      className="relative after:content-[''] after:absolute after:-inset-2 shrink-0"
                      onClick={() => abrirEdicionCombo(combo)}
                    >
                      <PencilIcon aria-hidden="true" />
                    </Button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* ====================== SHEET: PROMOCIÓN ====================== */}
      <Sheet
        open={sheetPromo}
        onOpenChange={(abierto) => {
          if (!abierto) cerrarSheetPromo()
        }}
      >
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {borradorPromo?.id ? "Editar promoción" : "Nueva promoción"}
            </SheetTitle>
            <SheetDescription>
              Elige el artículo, el tipo y, si quieres, cuántas unidades entran
              y hasta cuándo.
            </SheetDescription>
          </SheetHeader>

          {borradorPromo ? (
            <div className="flex flex-col gap-4 px-4">
              {/* Artículo */}
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">Artículo</span>
                {borradorPromo.articuloId ? (
                  <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-medium">
                        {borradorPromo.articuloNombre}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {borradorPromo.articuloSku}
                      </span>
                    </div>
                    {borradorPromo.id === null ? (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Cambiar el artículo"
                        className="relative after:content-[''] after:absolute after:-inset-2"
                        onClick={() =>
                          setBorradorPromo((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  articuloId: "",
                                  articuloNombre: "",
                                  articuloSku: "",
                                }
                              : prev
                          )
                        }
                      >
                        <XIcon aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <InputGroup className="h-12 rounded-full border-0 bg-muted">
                      <InputGroupAddon align="inline-start" className="pl-3.5">
                        <SearchIcon aria-hidden="true" />
                      </InputGroupAddon>
                      <InputGroupInput
                        value={busquedaPromo}
                        onChange={(event) => setBusquedaPromo(event.target.value)}
                        placeholder="Busca por nombre o SKU"
                        aria-label="Buscar artículo para la promoción"
                        className="h-full text-base"
                      />
                    </InputGroup>
                    {busquedaPromo.trim().length >= 2 ? (
                      resultadosPromo.length === 0 ? (
                        <p className="text-muted-foreground px-1 text-xs">
                          Sin resultados (o el artículo ya tiene promoción).
                        </p>
                      ) : (
                        <ul className="flex max-h-52 flex-col overflow-y-auto rounded-lg border">
                          {resultadosPromo.map((articulo) => (
                            <li key={articulo.id}>
                              <button
                                type="button"
                                className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
                                onClick={() => {
                                  setBorradorPromo((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          articuloId: articulo.id,
                                          articuloNombre: articulo.nombre,
                                          articuloSku: articulo.sku,
                                        }
                                      : prev
                                  )
                                  setBusquedaPromo("")
                                }}
                              >
                                <span className="min-w-0 flex-1 truncate text-sm">
                                  {articulo.nombre}
                                </span>
                                <span className="text-muted-foreground shrink-0 text-xs">
                                  {articulo.sku} ·{" "}
                                  {paymentOrderMoney(articulo.precioUnitario)}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )
                    ) : null}
                  </>
                )}
              </div>

              {/* Tipo */}
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">Tipo de promoción</span>
                <div className="grid grid-cols-2 gap-2">
                  {PROMOCION_TIPOS.map((opcion) => (
                    <Button
                      key={opcion.id}
                      type="button"
                      size="lg"
                      variant={
                        borradorPromo.tipo === opcion.id ? "default" : "outline"
                      }
                      aria-pressed={borradorPromo.tipo === opcion.id}
                      onClick={() =>
                        setBorradorPromo((prev) =>
                          prev ? { ...prev, tipo: opcion.id } : prev
                        )
                      }
                    >
                      {opcion.titulo}
                    </Button>
                  ))}
                </div>
                <p className="text-muted-foreground text-xs">
                  {(() => {
                    const tipo = PROMOCION_TIPOS.find(
                      (opcion) => opcion.id === borradorPromo.tipo
                    )
                    if (!tipo) return null
                    // Vista previa con la MISMA regla del servidor.
                    const ejemplo = aplicarPromocion({
                      precioUnitario: 1,
                      cantidad: 4,
                      lleva: tipo.lleva,
                      paga: tipo.paga,
                      unidadesRestantes: null,
                    })
                    return `${tipo.descripcion}. Ejemplo: 4 artículos → el cliente paga ${cantidadTexto(
                      ejemplo.unidadesCobradas
                    )}.`
                  })()}
                </p>
              </div>

              {/* Cupo */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="promo-cupo" className="text-sm font-medium">
                  ¿Cuántas unidades entran? (opcional)
                </label>
                <Input
                  id="promo-cupo"
                  inputMode="decimal"
                  value={borradorPromo.unidadesMax}
                  onChange={(event) =>
                    setBorradorPromo((prev) =>
                      prev ? { ...prev, unidadesMax: event.target.value } : prev
                    )
                  }
                  placeholder="Sin límite"
                />
                <p className="text-muted-foreground text-xs">
                  Ej. 100 = «los siguientes 100 artículos entran al 2×1». Las
                  unidades que ya se vendieron con la promoción se descuentan
                  solas; si cancelas una nota, el cupo se devuelve.
                </p>
              </div>

              {/* Vigencia */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="promo-hasta" className="text-sm font-medium">
                  Vigencia hasta (opcional)
                </label>
                <Input
                  id="promo-hasta"
                  type="date"
                  value={borradorPromo.hasta}
                  onChange={(event) =>
                    setBorradorPromo((prev) =>
                      prev ? { ...prev, hasta: event.target.value } : prev
                    )
                  }
                />
                <label
                  htmlFor="promo-desde"
                  className="text-muted-foreground text-xs"
                >
                  Empieza el (opcional)
                </label>
                <Input
                  id="promo-desde"
                  type="date"
                  value={borradorPromo.desde}
                  onChange={(event) =>
                    setBorradorPromo((prev) =>
                      prev ? { ...prev, desde: event.target.value } : prev
                    )
                  }
                />
              </div>

              {/* Activa */}
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5">
                <div className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium">Promoción activa</span>
                  <span className="text-muted-foreground text-xs">
                    Apágala para pausarla sin perder su configuración.
                  </span>
                </div>
                <Switch
                  checked={borradorPromo.activa}
                  onCheckedChange={(checked) =>
                    setBorradorPromo((prev) =>
                      prev ? { ...prev, activa: checked } : prev
                    )
                  }
                  aria-label="Activar o pausar la promoción"
                />
              </div>
            </div>
          ) : null}

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              onClick={cerrarSheetPromo}
              disabled={guardandoPromo}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={() => void guardarPromo()}
              disabled={guardandoPromo || !borradorPromo?.articuloId}
            >
              {guardandoPromo ? (
                <>
                  <Spinner className="size-3.5" />
                  Guardando…
                </>
              ) : (
                "Guardar promoción"
              )}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* ======================== SHEET: COMBO ========================= */}
      <Sheet
        open={sheetCombo}
        onOpenChange={(abierto) => {
          if (!abierto) cerrarSheetCombo()
        }}
      >
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {borradorCombo?.id ? "Editar combo" : "Nuevo combo"}
            </SheetTitle>
            <SheetDescription>
              Elige los artículos del paquete y el precio por el que lo vendes.
            </SheetDescription>
          </SheetHeader>

          {borradorCombo ? (
            <div className="flex flex-col gap-4 px-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="combo-nombre" className="text-sm font-medium">
                  Nombre del combo
                </label>
                <Input
                  id="combo-nombre"
                  value={borradorCombo.nombre}
                  onChange={(event) =>
                    setBorradorCombo((prev) =>
                      prev ? { ...prev, nombre: event.target.value } : prev
                    )
                  }
                  placeholder="Ej. Combo familiar"
                />
              </div>

              {/* Artículos */}
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">Artículos del combo</span>
                {borradorCombo.items.length > 0 ? (
                  <ul className="flex flex-col gap-2">
                    {borradorCombo.items.map((item) => (
                      <li
                        key={item.articuloId}
                        className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2"
                      >
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm font-medium">
                            {item.nombre}
                          </span>
                          <span className="text-muted-foreground text-xs">
                            {paymentOrderMoney(item.precioUnitario)} c/u
                          </span>
                        </div>
                        <InputGroup className="w-32 shrink-0">
                          <InputGroupButton
                            aria-label={`Quitar una unidad de ${item.nombre}`}
                            onClick={() =>
                              cambiarCantidadCombo(
                                item.articuloId,
                                item.cantidad - 1
                              )
                            }
                          >
                            −
                          </InputGroupButton>
                          <InputGroupInput
                            inputMode="decimal"
                            aria-label={`Cantidad de ${item.nombre}`}
                            value={String(item.cantidad)}
                            onChange={(event) => {
                              const valor = Number(event.target.value)
                              if (Number.isFinite(valor)) {
                                cambiarCantidadCombo(item.articuloId, valor)
                              }
                            }}
                            className="text-center"
                          />
                          <InputGroupButton
                            aria-label={`Agregar una unidad de ${item.nombre}`}
                            onClick={() =>
                              cambiarCantidadCombo(
                                item.articuloId,
                                item.cantidad + 1
                              )
                            }
                          >
                            +
                          </InputGroupButton>
                        </InputGroup>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Quitar ${item.nombre} del combo`}
                          className="relative after:content-[''] after:absolute after:-inset-2 shrink-0"
                          onClick={() =>
                            cambiarCantidadCombo(item.articuloId, 0)
                          }
                        >
                          <Trash2Icon aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    Todavía no agregas artículos.
                  </p>
                )}

                <InputGroup className="h-12 rounded-full border-0 bg-muted">
                  <InputGroupAddon align="inline-start" className="pl-3.5">
                    <SearchIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    value={busquedaCombo}
                    onChange={(event) => setBusquedaCombo(event.target.value)}
                    placeholder="Buscar artículo para agregar"
                    aria-label="Buscar artículo para el combo"
                    className="h-full text-base"
                  />
                </InputGroup>
                {busquedaCombo.trim().length >= 2 ? (
                  resultadosCombo.length === 0 ? (
                    <p className="text-muted-foreground px-1 text-xs">
                      Sin resultados (o ya está en el combo).
                    </p>
                  ) : (
                    <ul className="flex max-h-52 flex-col overflow-y-auto rounded-lg border">
                      {resultadosCombo.map((articulo) => (
                        <li key={articulo.id}>
                          <button
                            type="button"
                            className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
                            onClick={() => agregarItemCombo(articulo)}
                          >
                            <span className="min-w-0 flex-1 truncate text-sm">
                              {articulo.nombre}
                            </span>
                            <span className="text-muted-foreground shrink-0 text-xs">
                              {articulo.sku} ·{" "}
                              {paymentOrderMoney(articulo.precioUnitario)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
              </div>

              {/* Precio */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="combo-precio" className="text-sm font-medium">
                  Precio del combo (MXN)
                </label>
                <Input
                  id="combo-precio"
                  inputMode="decimal"
                  value={borradorCombo.precio}
                  onChange={(event) =>
                    setBorradorCombo((prev) =>
                      prev ? { ...prev, precio: event.target.value } : prev
                    )
                  }
                  placeholder="Ej. 120"
                />
                <p className="text-muted-foreground text-xs">
                  Sueltos cuestan {paymentOrderMoney(precioListaBorrador)}.
                  {borradorCombo.precio.trim() !== "" &&
                  Number.isFinite(Number(borradorCombo.precio)) &&
                  precioListaBorrador - Number(borradorCombo.precio) > 0
                    ? ` El cliente ahorra ${paymentOrderMoney(
                        precioListaBorrador - Number(borradorCombo.precio)
                      )}.`
                    : ""}
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="combo-descripcion" className="text-sm font-medium">
                  Descripción (opcional)
                </label>
                <Input
                  id="combo-descripcion"
                  value={borradorCombo.descripcion}
                  onChange={(event) =>
                    setBorradorCombo((prev) =>
                      prev ? { ...prev, descripcion: event.target.value } : prev
                    )
                  }
                  placeholder="Ej. Incluye vasos"
                />
              </div>

              {/* Cupo y vigencia */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="combo-cupo" className="text-sm font-medium">
                  ¿Cuántos combos se pueden vender? (opcional)
                </label>
                <Input
                  id="combo-cupo"
                  inputMode="decimal"
                  value={borradorCombo.unidadesMax}
                  onChange={(event) =>
                    setBorradorCombo((prev) =>
                      prev ? { ...prev, unidadesMax: event.target.value } : prev
                    )
                  }
                  placeholder="Sin límite"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="combo-hasta" className="text-sm font-medium">
                  Vigencia hasta (opcional)
                </label>
                <Input
                  id="combo-hasta"
                  type="date"
                  value={borradorCombo.hasta}
                  onChange={(event) =>
                    setBorradorCombo((prev) =>
                      prev ? { ...prev, hasta: event.target.value } : prev
                    )
                  }
                />
                <label
                  htmlFor="combo-desde"
                  className="text-muted-foreground text-xs"
                >
                  Empieza el (opcional)
                </label>
                <Input
                  id="combo-desde"
                  type="date"
                  value={borradorCombo.desde}
                  onChange={(event) =>
                    setBorradorCombo((prev) =>
                      prev ? { ...prev, desde: event.target.value } : prev
                    )
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5">
                <div className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium">Combo activo</span>
                  <span className="text-muted-foreground text-xs">
                    Apágalo para pausarlo sin perder su configuración.
                  </span>
                </div>
                <Switch
                  checked={borradorCombo.activo}
                  onCheckedChange={(checked) =>
                    setBorradorCombo((prev) =>
                      prev ? { ...prev, activo: checked } : prev
                    )
                  }
                  aria-label="Activar o pausar el combo"
                />
              </div>
            </div>
          ) : null}

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              onClick={cerrarSheetCombo}
              disabled={guardandoCombo}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={() => void guardarCombo()}
              disabled={
                guardandoCombo ||
                !borradorCombo?.nombre.trim() ||
                (borradorCombo?.items.length ?? 0) === 0
              }
            >
              {guardandoCombo ? (
                <>
                  <Spinner className="size-3.5" />
                  Guardando…
                </>
              ) : (
                "Guardar combo"
              )}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  )
}
