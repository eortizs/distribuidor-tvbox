import { redirect } from "next/navigation"

/**
 * Apex de recompensas.club: página mínima neutra que redirige al sitio de
 * ventas (decisión por defecto del plan; una página propia sería un cambio
 * de una línea). El proxy solo reescribe aquí el apex; los negocios viven
 * en `<slug>.recompensas.club` (el shortener de afiliación) y el aviso de
 * privacidad del programa en `/privacidad`.
 */
export default function RecompensasApexRedirect() {
  redirect(
    process.env.PEOPLE_REWARDS_BASE_URL?.trim() || "https://people-rewards.com"
  )
}
