/**
 * Smoke E2E del STORYBOARD de Videos contra producción (bajo demanda).
 *
 * Crea una sesión temporal del propietario del tenant legado y recorre las
 * rutas REALES del build desplegado: catálogo de modelos de fal, voces,
 * validación del formulario, creación de un turno por Storyboard (se CANCELA
 * de inmediato, antes de que el runner lo envíe a fal: nada se genera ni se
 * gasta), re-envío idempotente, el turno de chat libre tras la refactorización
 * compartida y la página. Al terminar BORRA todos los fixtures.
 *
 *   node scripts/smoke-video-storyboard.mjs
 *
 * Exit 0 = todo verde. No toca fal: los turnos se cancelan sin envío.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { Client } from "pg"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const env = readFileSync(path.join(root, ".env"), "utf8")
for (const key of ["DATABASE_URL_ADMIN", "DATABASE_URL", "LEGACY_TENANT_ID"]) {
  const line = env.split("\n").find((row) => row.startsWith(`${key}=`))
  if (line) process.env[key] ??= line.slice(`${key}=`.length).trim()
}
const adminUrl = process.env.DATABASE_URL_ADMIN
const LEGACY = process.env.LEGACY_TENANT_ID || "8e83b5cc-9f43-28b2-a8f3-2882fef090a8"
const BASE = process.env.SMOKE_BASE_URL || "https://distribuidor-tvbox.people-ia.com"

const VOZ = "fal-ai/elevenlabs/tts/turbo-v2.5"
const MUSICA = "fal-ai/elevenlabs/music"
const MUSICA_VERIFICADA = [
  "fal-ai/elevenlabs/music",
  "fal-ai/minimax-music/v2",
  "fal-ai/lyria2",
  "fal-ai/minimax-music/v1.5",
  "fal-ai/ace-step/prompt-to-audio",
]

const failures = []
let pasadas = 0
function ok(nombre, condicion, detalle = "") {
  if (condicion) {
    pasadas += 1
    console.log(`  ✓ ${nombre}`)
  } else {
    failures.push(nombre)
    console.error(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`)
  }
}

const owner = new Client({ connectionString: adminUrl })
await owner.connect()

const token = randomBytes(32).toString("base64url")
const tokenHash = createHash("sha256").update(token).digest("hex")
const sessionId = randomUUID()

let userId = null
let sessionCreada = false
const turnosCreados = []
const conversacionesCreadas = []

function storyboardPrueba(extra = {}) {
  return {
    titulo: "ZZSMOKE Storyboard",
    tipo: "explainer",
    tipoOtro: "",
    estilo: "animacion-3d",
    estiloOtro: "",
    formato: "9:16",
    duracion: "30",
    vozModelo: VOZ,
    vozId: "Brian",
    vozPersonalizada: false,
    musicaModelo: MUSICA,
    musicaEstilo: "epica",
    musicaEstiloOtro: "",
    subtitulos: "karaoke",
    subtitulosOtro: "",
    subtitulosPosicion: "abajo",
    escenas: [
      {
        id: "s1",
        nombre: "La taza",
        descripcion: "Una taza humea sobre una mesa de madera.",
        dialogo: "Cada mañana empieza con el aroma del café.",
        texto: "El café de la abuela",
        sfx: "naturaleza",
        sfxOtro: "",
      },
      {
        id: "s2",
        nombre: "El grano",
        descripcion: "Granos tostados caen sobre un molinillo.",
        dialogo: "Tostado en comal, molido a mano.",
        dialogoModo: "dialogo",
        texto: "",
        sfx: "otro",
        sfxOtro: "trueno lejano",
      },
    ],
    ...extra,
  }
}

try {
  const usuario = await owner.query(
    `SELECT id::text FROM users
      WHERE tenant_id = $1::uuid AND role = 'propietario'
      ORDER BY created_at ASC LIMIT 1`,
    [LEGACY]
  )
  userId = usuario.rows[0]?.id
  if (!userId) throw new Error("No hay propietario en el tenant legado")

  await owner.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, tenant_id)
     VALUES ($1::uuid, $2::uuid, $3, now() + interval '20 minutes', $4::uuid)`,
    [sessionId, userId, tokenHash, LEGACY]
  )
  sessionCreada = true

  const cookie = `reseller_session=${token}`
  const api = async (ruta, init = {}, conSesion = true) => {
    const response = await fetch(`${BASE}${ruta}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(conSesion ? { Cookie: cookie } : {}),
        ...(init.headers ?? {}),
      },
    })
    const body = await response.json().catch(() => null)
    return { status: response.status, body }
  }

  /* ------------------------------ sin sesión ----------------------------- */
  console.log("Sin sesión:")
  {
    const r = await api("/api/videos/storyboard/modelos", {}, false)
    ok("modelos → 401 sin sesión", r.status === 401, `fue ${r.status}`)
    const p = await api(
      "/api/videos/storyboard",
      { method: "POST", body: JSON.stringify({ requestId: randomUUID(), storyboard: {} }) },
      false
    )
    ok("POST storyboard → 401 sin sesión", p.status === 401, `fue ${p.status}`)
  }

  /* ------------------------------ catálogo ------------------------------- */
  console.log("Catálogo de audio:")
  let geminiDisponible = false
  {
    const r = await api("/api/videos/storyboard/modelos")
    ok("modelos → 200", r.status === 200 && r.body?.ok === true, `fue ${r.status}`)
    const d = r.body?.data
    ok("trae modelos de voz y de música", Array.isArray(d?.voz) && d.voz.length >= 5 && Array.isArray(d?.musica))
    ok("el primer modelo de voz es el recomendado", d?.voz?.[0]?.id === VOZ, d?.voz?.[0]?.id)
    ok("ninguna voz clona ni diseña", (d?.voz ?? []).every((m) => !/(voice-clone|voice-design)/.test(m.id)))
    ok("ninguna voz vive solo en text-to-audio (fal las rechaza)", (d?.voz ?? []).every((m) => !/(kokoro|eleven-v3$|seed-tts)/.test(m.id)))
    ok("la música es la lista verificada", JSON.stringify((d?.musica ?? []).map((m) => m.id)) === JSON.stringify(MUSICA_VERIFICADA))
    ok("origen fal o respaldo, con título en cada modelo", ["fal", "respaldo"].includes(d?.origen) && (d?.voz ?? []).every((m) => m.titulo))
    geminiDisponible = (d?.voz ?? []).some((m) => m.id === "google/gemini-3.8-flash-tts")
  }
  {
    const r = await api(`/api/videos/storyboard/voces?modelo=${encodeURIComponent(VOZ)}`)
    ok("voces de Turbo v2.5 → 200 con presets de ElevenLabs", r.status === 200 && r.body?.data?.valores?.includes("Brian") && r.body?.data?.valores?.includes("Rachel"), JSON.stringify(r.body?.data)?.slice(0, 200))
    ok("y su voz por defecto", r.body?.data?.valorPorDefecto === "Rachel", r.body?.data?.valorPorDefecto)
    if (geminiDisponible) {
      const g = await api("/api/videos/storyboard/voces?modelo=google/gemini-3.8-flash-tts")
      ok("Gemini enumera sus voces (Kore) con default", g.status === 200 && Array.isArray(g.body?.data?.valores) && g.body.data.valores.includes("Kore") && g.body.data.valorPorDefecto === "Kore", JSON.stringify(g.body?.data)?.slice(0, 200))
    }
    const m = await api("/api/videos/storyboard/voces?modelo=mi%20modelo")
    ok("modelo mal formado → 422", m.status === 422 && m.body?.error?.code === "modelo_invalido", `fue ${m.status}`)
  }

  /* ----------------------------- validación ------------------------------ */
  console.log("Validación del Storyboard:")
  {
    const r = await api("/api/videos/storyboard", {
      method: "POST",
      body: JSON.stringify({ requestId: randomUUID(), storyboard: {} }),
    })
    ok("formulario vacío → 422 storyboard_invalido", r.status === 422 && r.body?.error?.code === "storyboard_invalido", `fue ${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`)
    ok("con la lista de errores por campo", Array.isArray(r.body?.error?.details?.errores) && r.body.error.details.errores.some((e) => e.campo === "titulo"))
    const i = await api("/api/videos/storyboard", {
      method: "POST",
      body: JSON.stringify({ requestId: "no-es-uuid", storyboard: storyboardPrueba() }),
    })
    ok(
      "requestId inválido → 422 entrada_invalida",
      i.status === 422 && i.body?.error?.code === "entrada_invalido",
      `fue ${i.status} ${JSON.stringify(i.body)?.slice(0, 160)}`
    )
    const x = await api("/api/videos/storyboard", {
      method: "POST",
      body: JSON.stringify({
        requestId: randomUUID(),
        storyboard: storyboardPrueba({ vozModelo: "fal-ai/kokoro/spanish" }),
      }),
    })
    ok("modelo de voz fuera del catálogo → 422 modelo_no_disponible", x.status === 422 && x.body?.error?.code === "modelo_no_disponible", `fue ${x.status} ${JSON.stringify(x.body)?.slice(0, 160)}`)
    const e = await api("/api/videos/storyboard", {
      method: "POST",
      body: JSON.stringify({
        requestId: randomUUID(),
        storyboard: storyboardPrueba({ escenas: [{ id: "s1", nombre: "", descripcion: "", sfx: "laser" }] }),
      }),
    })
    ok("escena incompleta → 422 con su campo", e.status === 422 && e.body?.error?.details?.errores?.some((c) => c.campo === "escenas.0.nombre"))
  }

  /* ------------------------------- creación ------------------------------ */
  console.log("Creación del turno:")
  const requestId = randomUUID()
  let conversationId = null
  let turnoId = null
  {
    const r = await api("/api/videos/storyboard", {
      method: "POST",
      body: JSON.stringify({ requestId, storyboard: storyboardPrueba() }),
    })
    ok("válido → 202 en cola", r.status === 202 && r.body?.ok === true && r.body?.data?.turno?.status === "queued", `fue ${r.status} ${JSON.stringify(r.body)?.slice(0, 200)}`)
    turnoId = r.body?.data?.turno?.id ?? null
    conversationId = r.body?.data?.conversationId ?? null
    if (turnoId) turnosCreados.push(turnoId)
    if (conversationId) conversacionesCreadas.push(conversationId)
    ok("conversación nueva y resumen del storyboard en el turno", Boolean(conversationId) && r.body?.data?.replayed === false && r.body?.data?.turno?.storyboard?.titulo === "ZZSMOKE Storyboard" && r.body.data.turno.storyboard.escenas === 2 && r.body.data.turno.storyboard.formato === "9:16")
    // Cancelación INMEDIATA (sin envío a fal): el runner la ve cancelada.
    const c = await api(`/api/videos/turns/${turnoId}/cancel`, { method: "POST" })
    ok("cancelado al instante", c.status === 200 && c.body?.data?.turno?.status === "cancelled", `fue ${c.status} ${JSON.stringify(c.body)?.slice(0, 160)}`)

    const fila = await owner.query(
      `SELECT input_text, input_settings, status, fal_response_id,
              confirm_before_generating
         FROM video_agent_turns WHERE id = $1::uuid`,
      [turnoId]
    )
    const f = fila.rows[0]
    const a = f?.input_settings?.ajustes
    ok("el brief quedó como texto del turno", typeof f?.input_text === "string" && f.input_text.startsWith("Storyboard: ZZSMOKE Storyboard") && f.input_text.includes("ESCENA 2: El grano") && f.input_text.includes("• SFX: trueno lejano") && f.input_text.includes("• Diálogo (lo dice un personaje de la escena): «Tostado en comal, molido a mano.»") && f.input_text.includes("• Voz en off (la dice el narrador): «Cada mañana empieza con el aroma del café.»"))
    ok("formato fijado como preferencia", a?.preferences?.aspect_ratio === "9:16", JSON.stringify(a?.preferences))
    ok("voz fijada con su campo", a?.groups?.["text-to-speech"]?.model === VOZ && a.groups["text-to-speech"]?.fields?.voice?.value === "Brian" && a.groups["text-to-speech"].fields.voice.sourceEndpointId === VOZ)
    ok("música fijada", a?.groups?.music?.model === MUSICA && a?.preferredModels?.music === MUSICA && a.preferredModels["text-to-speech"] === VOZ)
    ok("resumen guardado y confirmación encendida", f?.input_settings?.storyboard?.escenas === 2 && f?.confirm_before_generating === true)
    ok("nunca llegó a fal", f?.fal_response_id === null && f?.status === "cancelled", `${f?.status} ${f?.fal_response_id}`)
  }

  /* -------------------------------- replay ------------------------------- */
  {
    const r = await api("/api/videos/storyboard", {
      method: "POST",
      body: JSON.stringify({ requestId, storyboard: storyboardPrueba() }),
    })
    ok("re-envío → 200 replayed con el turno ORIGINAL", r.status === 200 && r.body?.data?.replayed === true && r.body?.data?.turno?.id === turnoId, `fue ${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`)
    const n = await owner.query(`SELECT count(*)::int AS n FROM video_agent_turns WHERE user_id = $1::uuid AND request_id = $2`, [userId, requestId])
    ok("sin fila duplicada", n.rows[0].n === 1, `${n.rows[0].n}`)
  }

  /* --------------------------- lectura del chat -------------------------- */
  {
    const r = await api("/api/videos/conversations")
    ok(
      "la conversación aparece en el historial",
      r.status === 200 &&
        (r.body?.data?.conversaciones ?? []).some(
          (c) => c.id === conversationId && c.title.startsWith("Storyboard: ZZSMOKE")
        ),
      `fue ${r.status} ${JSON.stringify(r.body)?.slice(0, 200)}`
    )
    const t = await api(`/api/videos/conversations/${conversationId}`)
    ok(
      "el chat entrega el turno con su resumen",
      t.status === 200 &&
        (t.body?.data?.turnos ?? []).some(
          (x) => x.id === turnoId && x.storyboard?.titulo === "ZZSMOKE Storyboard" && x.status === "cancelled"
        ),
      `fue ${t.status} ${JSON.stringify(t.body)?.slice(0, 200)}`
    )
  }

  /* ------------------------- chat libre (refactor) ----------------------- */
  console.log("Chat libre tras extraer la creación compartida:")
  {
    const rid = randomUUID()
    const r = await api("/api/videos/turns", {
      method: "POST",
      body: JSON.stringify({ requestId: rid, text: "ZZSMOKE turno de chat (se cancela)" }),
    })
    ok("texto → 202 en cola", r.status === 202 && r.body?.data?.turno?.status === "queued", `fue ${r.status} ${JSON.stringify(r.body)?.slice(0, 200)}`)
    const id = r.body?.data?.turno?.id
    const conv = r.body?.data?.conversationId
    if (id) turnosCreados.push(id)
    if (conv) conversacionesCreadas.push(conv)
    const c = await api(`/api/videos/turns/${id}/cancel`, { method: "POST" })
    ok("cancelado sin envío a fal", c.status === 200 && c.body?.data?.turno?.status === "cancelled")
    const fila = await owner.query(`SELECT input_settings, fal_response_id FROM video_agent_turns WHERE id = $1::uuid`, [id])
    ok("sin ajustes y sin llegada a fal", fila.rows[0]?.input_settings === null && fila.rows[0]?.fal_response_id === null)
    const m = await api("/api/videos/turns", { method: "POST", body: JSON.stringify({ requestId: randomUUID(), text: "" }) })
    ok("texto vacío → 422 entrada_invalida", m.status === 422 && m.body?.error?.code === "entrada_invalida")
    const rp = await api("/api/videos/turns", { method: "POST", body: JSON.stringify({ requestId: rid, text: "ZZSMOKE turno de chat (se cancela)" }) })
    ok("re-envío → 200 replayed", rp.status === 200 && rp.body?.data?.replayed === true && rp.body?.data?.turno?.id === id)
  }

  /* -------------------------------- página ------------------------------- */
  console.log("Página:")
  {
    const response = await fetch(`${BASE}/modulos/videos`, { headers: { Cookie: cookie } })
    const html = await response.text()
    ok("/modulos/videos → 200", response.status === 200, `fue ${response.status}`)
    const espera = ["Storyboard", "Crear video", "Agregar escena", "Título", "Tipo de video", "Voice ID", "Estilo de la música", "Posición de los subtítulos", "Voz en off", "Diálogo", "Texto en pantalla"]
    for (const texto of espera) ok(`HTML contiene «${texto}»`, html.includes(texto))
    ok("la página exige sesión", (await fetch(`${BASE}/modulos/videos`, { redirect: "manual" })).status === 307)
  }
} catch (error) {
  failures.push("excepción")
  console.error("  ✗ excepción:", error instanceof Error ? error.message : String(error))
} finally {
  /* ------------------------------- limpieza ------------------------------ */
  console.log("Limpieza:")
  for (const id of turnosCreados) {
    await owner.query(`DELETE FROM video_agent_turns WHERE id = $1::uuid`, [id])
  }
  for (const id of conversacionesCreadas) {
    await owner.query(`DELETE FROM video_agent_conversations WHERE id = $1::uuid`, [id])
  }
  if (sessionCreada) {
    await owner.query(`DELETE FROM sessions WHERE id = $1::uuid`, [sessionId])
  }
  const residuo = await owner.query(
    `SELECT
       (SELECT count(*) FROM video_agent_turns WHERE user_id = $1::uuid AND input_text LIKE 'Storyboard: ZZSMOKE%') AS turnos_sb,
       (SELECT count(*) FROM video_agent_turns WHERE user_id = $1::uuid AND input_text LIKE 'ZZSMOKE turno de chat%') AS turnos_chat,
       (SELECT count(*) FROM video_agent_conversations WHERE user_id = $1::uuid AND (title LIKE 'Storyboard: ZZSMOKE%' OR title LIKE 'ZZSMOKE turno%')) AS conversaciones,
       (SELECT count(*) FROM sessions WHERE id = $2::uuid) AS sesiones`,
    [userId, sessionId]
  )
  const r = residuo.rows[0]
  ok("0 fixtures residuales", Object.values(r).every((n) => Number(n) === 0), JSON.stringify(r))
  await owner.end()
}

console.log(`\n${pasadas} aserciones OK, ${failures.length} fallos`)
if (failures.length > 0) {
  console.error("FALLOS:", failures.join(" | "))
  process.exit(1)
}
