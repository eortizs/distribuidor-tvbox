import { Fragment, type ReactNode } from "react"

/**
 * Render mínimo y seguro del texto del asistente (sin HTML crudo): párrafos,
 * listas con guiones/números, **negritas** y rutas de peoplecheck.app como
 * enlaces táctiles. Pensado para leerse cómodo en pantallas de 320–430 px.
 */
function renderInline(texto: string): ReactNode[] {
  const patron =
    /(\*\*[^*]+\*\*|https?:\/\/[^\s)]*[A-Za-z0-9/_-]|(?:www\.)?peoplecheck\.app(?:\/[A-Za-z0-9/_-]+)?)/g
  const nodos: ReactNode[] = []
  let ultimo = 0
  let match: RegExpExecArray | null
  let clave = 0
  while ((match = patron.exec(texto)) !== null) {
    if (match.index > ultimo) {
      nodos.push(
        <Fragment key={`t-${clave++}`}>{texto.slice(ultimo, match.index)}</Fragment>
      )
    }
    const token = match[0]
    if (token.startsWith("**") && token.endsWith("**")) {
      nodos.push(
        <strong key={`b-${clave++}`} className="font-semibold text-[#13222C]">
          {token.slice(2, -2)}
        </strong>
      )
    } else {
      const href = /^https?:\/\//i.test(token) ? token : `https://${token}`
      nodos.push(
        <a
          key={`a-${clave++}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-[#0C77AC] underline underline-offset-2 break-words"
        >
          {token}
        </a>
      )
    }
    ultimo = match.index + token.length
  }
  if (ultimo < texto.length) {
    nodos.push(<Fragment key={`t-${clave++}`}>{texto.slice(ultimo)}</Fragment>)
  }
  return nodos
}

type Bloque =
  | { tipo: "parrafo"; lineas: string[] }
  | { tipo: "ul"; items: string[] }
  | { tipo: "ol"; items: string[] }

function parsearBloques(texto: string): Bloque[] {
  const bloques: Bloque[] = []
  const lineas = texto.replace(/\r\n/g, "\n").split("\n")
  let actual: Bloque | null = null
  for (const cruda of lineas) {
    const linea = cruda.trim()
    if (!linea) {
      actual = null
      continue
    }
    const bullet = linea.match(/^[-*•]\s+(.*)$/)
    if (bullet) {
      if (!actual || actual.tipo !== "ul") {
        actual = { tipo: "ul", items: [] }
        bloques.push(actual)
      }
      actual.items.push(bullet[1])
      continue
    }
    const numerada = linea.match(/^\d+[.)]\s+(.*)$/)
    if (numerada) {
      if (!actual || actual.tipo !== "ol") {
        actual = { tipo: "ol", items: [] }
        bloques.push(actual)
      }
      actual.items.push(numerada[1])
      continue
    }
    const heading = linea.match(/^#{1,6}\s+(.*)$/)
    if (heading) {
      actual = null
      bloques.push({ tipo: "parrafo", lineas: [heading[1]] })
      continue
    }
    if (!actual || actual.tipo !== "parrafo") {
      actual = { tipo: "parrafo", lineas: [] }
      bloques.push(actual)
    }
    actual.lineas.push(linea)
  }
  return bloques
}

export function TextoChat({ texto }: { texto: string }) {
  const bloques = parsearBloques(texto)
  return (
    <div className="flex flex-col gap-2 break-words">
      {bloques.map((bloque, i) => {
        if (bloque.tipo === "ul") {
          return (
            <ul
              key={i}
              className="flex list-disc flex-col gap-1 pl-5 marker:text-[#4DB8E6]"
            >
              {bloque.items.map((item, j) => (
                <li key={j}>{renderInline(item)}</li>
              ))}
            </ul>
          )
        }
        if (bloque.tipo === "ol") {
          return (
            <ol
              key={i}
              className="flex list-decimal flex-col gap-1 pl-5 marker:font-semibold marker:text-[#0C77AC]"
            >
              {bloque.items.map((item, j) => (
                <li key={j}>{renderInline(item)}</li>
              ))}
            </ol>
          )
        }
        return (
          <p key={i}>
            {bloque.lineas.map((linea, j) => (
              <Fragment key={j}>
                {j > 0 ? " " : null}
                {renderInline(linea)}
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}
