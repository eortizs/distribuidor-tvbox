/**
 * Pruebas puras de hosts de tenant (src/server/tenant/hosts.ts) y de la
 * clasificación de módulos (src/lib/tenant-modules.ts). Corre con Node
 * directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-tenant-hosts.mjs
 */
import assert from "node:assert/strict"

import {
  afiliacionHostForSlug,
  afiliacionSlugDeHost,
  isValidTenantSlug,
  resolveTenantHost,
  tenantHostForSlug,
  RESERVED_TENANT_SLUGS,
} from "../src/server/tenant/hosts.ts"
import {
  modulesForKind,
  routeModuleForPath,
  sectionKeysForModules,
  tenantAllows,
} from "../src/lib/tenant-modules.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

function withEnv(env, fn) {
  const old = {}
  for (const [k, v] of Object.entries(env)) {
    old[k] = process.env[k]
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  try {
    fn()
  } finally {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

// --- Hosts: producción ------------------------------------------------------
withEnv({ NODE_ENV: "production", TENANT_HOST_ROUTING: undefined, HOST_SLUG_PREFIX: undefined }, () => {
  check("el dominio corto resuelve `short`", () => {
    assert.deepEqual(resolveTenantHost("spei.link"), { kind: "short" })
    assert.deepEqual(resolveTenantHost("spei.link:443"), { kind: "short" })
  })

  check("el host de plataforma resuelve `platform`", () => {
    assert.deepEqual(resolveTenantHost("platform.spei.link"), { kind: "platform" })
  })

  check("el host legado resuelve `legacy`", () => {
    assert.deepEqual(resolveTenantHost("distribuidor-tvbox.people-ia.com"), { kind: "legacy" })
  })

  check("subdominios de tenant con slug válido", () => {
    assert.deepEqual(resolveTenantHost("donpolo.spei.link"), { kind: "tenant", slug: "donpolo" })
    assert.deepEqual(resolveTenantHost("esmeralda.spei.link"), { kind: "tenant", slug: "esmeralda" })
  })

  check("slug inexistente o reservado es fail-closed (unknown)", () => {
    assert.deepEqual(resolveTenantHost("noexiste.spei.link"), { kind: "tenant", slug: "noexiste" })
    assert.deepEqual(resolveTenantHost("api.spei.link"), { kind: "unknown" })
    for (const reserved of RESERVED_TENANT_SLUGS) {
      if (reserved === "platform") {
        // El host de plataforma gana por encima del parseo de slug.
        assert.deepEqual(
          resolveTenantHost(`${reserved}.spei.link`),
          { kind: "platform" },
          reserved
        )
        continue
      }
      assert.deepEqual(
        resolveTenantHost(`${reserved}.spei.link`),
        { kind: "unknown" },
        reserved
      )
    }
  })

  check("hosts desconocidos en producción son unknown (fail-closed)", () => {
    assert.deepEqual(resolveTenantHost("otro.people-ia.com"), { kind: "unknown" })
    assert.deepEqual(resolveTenantHost("malformado"), { kind: "unknown" })
    assert.deepEqual(resolveTenantHost(""), { kind: "unknown" })
  })

  check("el sitio de marketing resuelve `marketing` (apex y www)", () => {
    assert.deepEqual(resolveTenantHost("people-rewards.com"), { kind: "marketing" })
    assert.deepEqual(resolveTenantHost("www.people-rewards.com"), { kind: "marketing" })
    assert.deepEqual(resolveTenantHost("people-rewards.com:443"), { kind: "marketing" })
    // Cualquier otra ruta del host NO existe: el proxy responde 404 neutro.
    assert.deepEqual(resolveTenantHost("login.people-rewards.com"), { kind: "unknown" })
  })

  check("el sitio de People Express resuelve `express` (apex y www)", () => {
    assert.deepEqual(resolveTenantHost("people-express.com"), { kind: "express" })
    assert.deepEqual(resolveTenantHost("www.people-express.com"), { kind: "express" })
    assert.deepEqual(resolveTenantHost("people-express.com:443"), { kind: "express" })
    // Un subdominio NO existe (solo apex y www): fail-closed.
    assert.deepEqual(resolveTenantHost("demo.people-express.com"), { kind: "unknown" })
  })

  check("el sitio de PeopleCheck resuelve `peoplecheck` (apex y www)", () => {
    assert.deepEqual(resolveTenantHost("peoplecheck.app"), { kind: "peoplecheck" })
    assert.deepEqual(resolveTenantHost("www.peoplecheck.app"), { kind: "peoplecheck" })
    assert.deepEqual(resolveTenantHost("peoplecheck.app:443"), { kind: "peoplecheck" })
    // Un subdominio NO existe (solo apex y www): fail-closed.
    assert.deepEqual(resolveTenantHost("pro.peoplecheck.app"), { kind: "unknown" })
    assert.deepEqual(resolveTenantHost("a.b.peoplecheck.app"), { kind: "unknown" })
  })

  check("el apex del QR de afiliación resuelve `rewards` (apex y www)", () => {
    assert.deepEqual(resolveTenantHost("recompensas.club"), { kind: "rewards" })
    assert.deepEqual(resolveTenantHost("www.recompensas.club"), { kind: "rewards" })
    assert.deepEqual(resolveTenantHost("recompensas.club:8443"), { kind: "rewards" })
  })

  check("subdominio de negocio del QR: rewards-tenant solo con slug válido", () => {
    assert.deepEqual(resolveTenantHost("tvbox.recompensas.club"), {
      kind: "rewards-tenant",
      slug: "tvbox",
    })
    assert.deepEqual(resolveTenantHost("esmeralda.recompensas.club"), {
      kind: "rewards-tenant",
      slug: "esmeralda",
    })
    // Reservados y slugs malformados: unknown (fail-closed). `www` es el
    // apex por diseño (gana antes del parseo de slug), como `platform` en
    // los tenants de spei.link.
    for (const reserved of RESERVED_TENANT_SLUGS) {
      if (reserved === "www") {
        assert.deepEqual(resolveTenantHost(`${reserved}.recompensas.club`), {
          kind: "rewards",
        }, reserved)
        continue
      }
      assert.deepEqual(
        resolveTenantHost(`${reserved}.recompensas.club`),
        { kind: "unknown" },
        reserved
      )
    }
    assert.deepEqual(resolveTenantHost("-arranque.recompensas.club"), { kind: "unknown" })
    assert.deepEqual(resolveTenantHost("Final-.recompensas.club"), { kind: "unknown" })
    // Multi-label: <a>.<b>.recompensas.club jamás es un negocio.
    assert.deepEqual(resolveTenantHost("a.b.recompensas.club"), { kind: "unknown" })
    // El apex no es un slug.
    assert.deepEqual(resolveTenantHost("recompensas.club"), { kind: "rewards" })
  })

  check("los hosts nuevos no alteran spei.link, plataforma, tenants ni legado", () => {
    assert.deepEqual(resolveTenantHost("spei.link"), { kind: "short" })
    assert.deepEqual(resolveTenantHost("platform.spei.link"), { kind: "platform" })
    assert.deepEqual(resolveTenantHost("distribuidor-tvbox.people-ia.com"), { kind: "legacy" })
    assert.deepEqual(resolveTenantHost("donpolo.spei.link"), { kind: "tenant", slug: "donpolo" })
    assert.deepEqual(resolveTenantHost("www.spei.link"), { kind: "unknown" })
    assert.deepEqual(resolveTenantHost("people-rewards.com"), { kind: "marketing" })
    assert.deepEqual(resolveTenantHost("people-express.com"), { kind: "express" })
    assert.deepEqual(resolveTenantHost("peoplecheck.app"), { kind: "peoplecheck" })
    assert.deepEqual(resolveTenantHost("recompensas.club"), { kind: "rewards" })
  })

  check("slugs válidos según la regla del catálogo", () => {
    assert.ok(isValidTenantSlug("donpolo"))
    assert.ok(isValidTenantSlug("a1b"))
    assert.ok(!isValidTenantSlug("-arranque"))
    assert.ok(!isValidTenantSlug("final-"))
    assert.ok(!isValidTenantSlug("A"))
    assert.ok(!isValidTenantSlug("a".repeat(31)))
    assert.ok(!isValidTenantSlug("api"))
  })

  check("host de tenant con prefijo vacío", () => {
    assert.equal(tenantHostForSlug("donpolo"), "donpolo.spei.link")
  })

  check("el host del QR de afiliación es ida y vuelta con su slug (prefijo vacío)", () => {
    assert.equal(afiliacionHostForSlug("esmeralda"), "esmeralda.recompensas.club")
    assert.equal(afiliacionSlugDeHost("esmeralda.recompensas.club"), "esmeralda")
    // Lo que NO es un negocio: apex, www, multi-label, reservado u otro dominio.
    for (const host of [
      "recompensas.club",
      "www.recompensas.club",
      "a.b.recompensas.club",
      "api.recompensas.club",
      "esmeralda.spei.link",
      "",
    ]) {
      assert.equal(afiliacionSlugDeHost(host), null, host)
    }
  })
})

// --- Hosts: staging con prefijo dev- ---------------------------------------
withEnv({ NODE_ENV: "production", HOST_SLUG_PREFIX: "dev-" }, () => {
  check("staging: dev-<slug> es tenant; <slug> pelado es unknown", () => {
    assert.deepEqual(resolveTenantHost("dev-donpolo.spei.link"), { kind: "tenant", slug: "donpolo" })
    assert.deepEqual(resolveTenantHost("donpolo.spei.link"), { kind: "unknown" })
  })

  check("staging: dev-tvbox es el legado de staging", () => {
    assert.deepEqual(resolveTenantHost("dev-tvbox.spei.link"), { kind: "legacy" })
  })

  check("staging: host de tenant lleva prefijo", () => {
    assert.equal(tenantHostForSlug("donpolo"), "dev-donpolo.spei.link")
  })

  check("staging: el QR de afiliación lleva el prefijo y su host resuelve de vuelta", () => {
    // El link que pinta el panel del negocio es el que el proxy resuelve.
    assert.equal(afiliacionHostForSlug("esmeralda"), "dev-esmeralda.recompensas.club")
    assert.deepEqual(resolveTenantHost(afiliacionHostForSlug("esmeralda")), {
      kind: "rewards-tenant",
      slug: "esmeralda",
    })
    // Un subdominio sin el prefijo no existe en staging.
    assert.deepEqual(resolveTenantHost("esmeralda.recompensas.club"), { kind: "unknown" })
    assert.equal(afiliacionSlugDeHost("esmeralda.recompensas.club"), null)
    // El apex del dominio no lleva prefijo.
    assert.deepEqual(resolveTenantHost("recompensas.club"), { kind: "rewards" })
  })
})

// --- Interruptor de emergencia ---------------------------------------------
withEnv({ TENANT_HOST_ROUTING: "off" }, () => {
  check("TENANT_HOST_ROUTING=off trata todo como legado", () => {
    assert.deepEqual(resolveTenantHost("donpolo.spei.link"), { kind: "legacy" })
    assert.deepEqual(resolveTenantHost("spei.link"), { kind: "legacy" })
  })

  check("con routing apagado, marketing, express, peoplecheck y QR siguen resolviéndose (no son tenancy)", () => {
    assert.deepEqual(resolveTenantHost("people-rewards.com"), { kind: "marketing" })
    assert.deepEqual(resolveTenantHost("people-express.com"), { kind: "express" })
    assert.deepEqual(resolveTenantHost("peoplecheck.app"), { kind: "peoplecheck" })
    assert.deepEqual(resolveTenantHost("tvbox.recompensas.club"), {
      kind: "rewards-tenant",
      slug: "tvbox",
    })
  })
})

// --- Host por variable de entorno -------------------------------------------
withEnv({ NODE_ENV: "production", PEOPLECHECK_BASE_URL: "https://otro.example" }, () => {
  check("PEOPLECHECK_BASE_URL personalizado deja de resolver peoplecheck.app", () => {
    assert.deepEqual(resolveTenantHost("peoplecheck.app"), { kind: "unknown" })
    assert.deepEqual(resolveTenantHost("otro.example"), { kind: "peoplecheck" })
    assert.deepEqual(resolveTenantHost("www.otro.example"), { kind: "peoplecheck" })
  })
})

// --- Módulos ----------------------------------------------------------------
check("el legado permite los tres módulos", () => {
  assert.deepEqual(modulesForKind("legacy"), ["core", "general", "flujo"])
})

check("un negocio solo núcleo", () => {
  assert.deepEqual(modulesForKind("business"), ["core"])
})

check("tenantAllows decide por lista de módulos", () => {
  assert.equal(tenantAllows(["core"], "core"), true)
  assert.equal(tenantAllows(["core"], "flujo"), false)
  assert.equal(tenantAllows(["core", "general"], "general"), true)
  assert.equal(tenantAllows(null, "flujo"), true)
})

check("clasificación de rutas por prefijo", () => {
  assert.equal(routeModuleForPath("/api/mercadopago/spei"), "core")
  assert.equal(routeModuleForPath("/api/whatsapp/state"), "core")
  assert.equal(routeModuleForPath("/users"), "core")
  assert.equal(routeModuleForPath("/perfil"), "core")
  assert.equal(routeModuleForPath("/api/flujotv/clients"), "flujo")
  assert.equal(routeModuleForPath("/clientes"), "core")
  assert.equal(routeModuleForPath("/api/transferencias/orders"), "flujo")
  assert.equal(routeModuleForPath("/api/notas"), "general")
  assert.equal(routeModuleForPath("/modulos/alertas"), "general")
  assert.equal(routeModuleForPath("/api/tickets"), "general")
})

check("el hub de Módulos es núcleo, pero sus módulos generales siguen bloqueados", () => {
  assert.equal(routeModuleForPath("/modulos"), "core")
  // El hub EXACTO no arrastra a sus hijos: en un negocio estos rebotan.
  assert.equal(routeModuleForPath("/modulos/alertas"), "general")
  assert.equal(routeModuleForPath("/modulos/imagenes"), "general")
  assert.equal(routeModuleForPath("/modulos/paquetes-flujotv"), "flujo")
  assert.equal(routeModuleForPath("/modulos/links-de-pago"), "core")
  // Un path que solo empieza como el hub no cuenta como el hub.
  assert.equal(routeModuleForPath("/modulosidad"), "general")
})

check("Abonar saldo clasifica como flujo, igual que su catálogo y su página", () => {
  assert.equal(routeModuleForPath("/modulos/abonar-saldo"), "flujo")
  assert.equal(routeModuleForPath("/modulos/saldo"), "flujo")
})

/** Las cinco secciones de la barra inferior, como las declara nav-config. */
const SECCIONES = [
  { key: "inicio", href: "/" },
  { key: "modulos", href: "/modulos" },
  { key: "clientes", href: "/clientes" },
  { key: "finanzas", href: "/finanzas/estado-de-cuenta" },
  { key: "soporte", href: "/soporte/asistente" },
]

check("un negocio solo ve los botones que puede abrir: Módulos y Clientes", () => {
  assert.deepEqual(sectionKeysForModules(SECCIONES, ["core"]), [
    "modulos",
    "clientes",
  ])
})

check("el legado y las cuentas sin tenant conservan las cinco secciones", () => {
  const cinco = SECCIONES.map((section) => section.key)
  assert.deepEqual(
    sectionKeysForModules(SECCIONES, ["core", "general", "flujo"]),
    cinco
  )
  assert.deepEqual(sectionKeysForModules(SECCIONES, null), cinco)
  assert.deepEqual(sectionKeysForModules(SECCIONES, undefined), cinco)
})

console.log(`\n${passed} pruebas de hosts de tenant pasaron.`)
