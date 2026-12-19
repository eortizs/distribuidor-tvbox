/**
 * SEÑALES SQL del detector de renovaciones atascadas (`mp_orders`).
 *
 * Sin imports y sin efectos secundarios: solo el texto de la consulta y el
 * armado de sus parámetros, para que lo compartan el servicio
 * (src/server/mercadopago/renewal-stuck.ts) y el verificador SQL
 * (scripts/verify-renewal-stuck.mjs) sin arrastrar la capa de servidor.
 *
 * La consulta NO decide: entrega, por cada orden `paid` de renovación
 * (`months > 0`; los abonos `months = 0` tienen otro cauce), la cronología de
 * su bitácora `mp_order_events` y el estado de reintentos del renglón. La
 * regla vive UNA sola vez en `clasificarAtasco` (src/lib/renewal-stuck.ts).
 *
 * La cronología se deriva de la bitácora append-only en vez de mantener
 * columnas de estado en el camino caliente: nada que limpiar en las ramas de
 * éxito, reintento y fallo. Índice (order_id, id): las consultas por orden son
 * puntos de índice, y las órdenes `paid` sin resolver son pocas (estado
 * transitorio de minutos).
 */

export const SQL_SENALES_ATASCO = `
SELECT o.id, o.user_name, o.months, o.bonus_months, o.amount, o.currency,
       o.method, o.buyer_user_id, u.username AS buyer_username,
       o.renewal_retry_count, o.renewal_next_retry_at,
       o.renewal_stuck_alerted_at, o.renewal_baseline_expires_at,
       o.renewal_key_attempts, o.created_at, o.updated_at, o.error,
       s.primer_intento_at, s.ultimo_evento, s.ultimo_evento_at,
       s.en_curso_desde, s.intentos_en_curso,
       r.id AS otra_orden_renovada_id, r.renewed_at AS otra_orden_renovada_at
  FROM mp_orders o
  LEFT JOIN users u ON u.id = o.buyer_user_id
  CROSS JOIN LATERAL (
    -- Cronología de la bitácora de la orden. «frontera» = último evento que NO
    -- es ni inicio de intento ni «en curso»: todo lo posterior es la racha
    -- actual de «en curso» (cada intento deja renewal_started y, si el panel
    -- sigue reportándola colgada, renewal_in_progress 30 s después).
    --
    -- El aviso del propio detector («renewal_stuck_alerted») es OBSERVACIONAL:
    -- lo de fuera del «último evento» y de la frontera para que escribirlo no
    -- cambie el diagnóstico que lo originó (si no, tras avisar el «último
    -- evento» dejaría de ser «en curso» y la racha volvería a empezar).
    SELECT min(e.created_at) AS primer_intento_at,
           (SELECT e2.event
              FROM mp_order_events e2
             WHERE e2.order_id = o.id AND e2.event <> 'renewal_stuck_alerted'
             ORDER BY e2.id DESC LIMIT 1) AS ultimo_evento,
           (SELECT e2.created_at
              FROM mp_order_events e2
             WHERE e2.order_id = o.id AND e2.event <> 'renewal_stuck_alerted'
             ORDER BY e2.id DESC LIMIT 1) AS ultimo_evento_at,
           min(e.created_at) FILTER (
             WHERE e.event = 'renewal_in_progress' AND e.id > f.frontera
           ) AS en_curso_desde,
           count(*) FILTER (
             WHERE e.event = 'renewal_in_progress' AND e.id > f.frontera
           ) AS intentos_en_curso
      FROM mp_order_events e
     CROSS JOIN LATERAL (
           SELECT COALESCE((
                  SELECT e3.id
                    FROM mp_order_events e3
                   WHERE e3.order_id = o.id
                     AND e3.event NOT IN ('renewal_started', 'renewal_in_progress',
                                          'renewal_stuck_alerted')
                   ORDER BY e3.id DESC LIMIT 1), 0) AS frontera
         ) f
     WHERE e.order_id = o.id
  ) s
  LEFT JOIN LATERAL (
    -- Otra orden del MISMO cliente renovada después de crearse esta: el
    -- vencimiento del panel puede deberse a ella, no a esta orden.
    SELECT r.id, r.renewed_at
      FROM mp_orders r
     WHERE r.user_name = o.user_name
       AND r.id <> o.id
       AND r.status = 'renewed'
       AND r.renewed_at >= o.created_at
     ORDER BY r.renewed_at DESC
     LIMIT 1
  ) r ON TRUE
 WHERE o.status = 'paid'
   AND o.months > 0
   AND ($2::boolean = FALSE OR o.renewal_stuck_alerted_at IS NOT NULL)
   AND ($2::boolean
        OR o.renewal_stuck_alerted_at IS NULL
        OR o.renewal_stuck_alerted_at <= now() - ($1::double precision * interval '1 second'))
 ORDER BY COALESCE(s.primer_intento_at, o.updated_at) ASC
 LIMIT $3::int`

export interface ParamsSenalesAtasco {
  /**
   * Ventana de reaviso en segundos: con `soloAvisadas = false` solo entran las
   * órdenes sin aviso o cuyo último aviso es más viejo que esta ventana.
   */
  reavisoSegundos: number
  /** `true` = todas las órdenes avisadas que siguen `paid` (listado del admin). */
  soloAvisadas: boolean
  limite: number
}

export function paramsSenalesAtasco(input: ParamsSenalesAtasco): unknown[] {
  return [
    Math.max(0, input.reavisoSegundos),
    input.soloAvisadas,
    Math.max(1, Math.trunc(input.limite)),
  ]
}
