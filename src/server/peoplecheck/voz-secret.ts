import { timingSafeEqual } from "node:crypto"

/*
 * Autenticación interna del relay de voz de PeopleCheck: el relay (proceso
 * aparte en la misma máquina) presenta `x-peoplecheck-voz-secret` en los
 * endpoints privados del panel (`/api/peoplecheck/voz/delegacion` y
 * `/contexto`). Comparación en tiempo constante; sin secreto configurado no
 * hay petición válida.
 */
export const VOZ_SECRET_HEADER = "x-peoplecheck-voz-secret"

export function secretoVozValido(request: Request): boolean {
  const esperado = (process.env.PEOPLECHECK_VOICE_SECRET ?? "").trim()
  const recibido = request.headers.get(VOZ_SECRET_HEADER) ?? ""
  if (!esperado || !recibido) return false
  const a = Buffer.from(esperado, "utf8")
  const b = Buffer.from(recibido, "utf8")
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}
