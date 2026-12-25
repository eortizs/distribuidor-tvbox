import { Fragment } from "react"
import Link from "next/link"
import { BadgeCheckIcon, ClockIcon, ScaleIcon } from "lucide-react"

import { BannerFinal } from "@/components/peoplecheck/blog/banner-final"
import { CtaLite } from "@/components/peoplecheck/blog/cta-lite"
import {
  fechaBlogLarga,
  type BlogBloque,
  type BlogPost,
} from "@/data/blog-posts"

/** Convierte los tramos `**negrita**` del cuerpo en <strong> (determinista, sin HTML crudo). */
function TextoConNegritas({ texto }: { texto: string }) {
  const partes = texto.split("**")
  return (
    <>
      {partes.map((parte, i) =>
        i % 2 === 1 ? (
          <strong key={i} className="font-semibold text-[#13222C]">
            {parte}
          </strong>
        ) : (
          <Fragment key={i}>{parte}</Fragment>
        ),
      )}
    </>
  )
}

function AvatarAutor() {
  return (
    <span
      aria-hidden="true"
      className="flex size-12 shrink-0 items-center justify-center rounded-full bg-[#4DB8E6]/15 ring-1 ring-[#4DB8E6]/40"
    >
      <ScaleIcon className="size-6 text-[#0C77AC]" />
    </span>
  )
}

function NombreVerificado({ post }: { post: BlogPost }) {
  return (
    <span className="inline-flex items-center gap-1 text-sm font-bold text-[#13222C]">
      {post.autor}
      <BadgeCheckIcon
        className="size-4 shrink-0 text-[#0C77AC]"
        aria-label="Autor verificado"
      />
    </span>
  )
}

function Bloque({ bloque }: { bloque: BlogBloque }) {
  if (bloque.tipo === "h2") {
    return (
      <h2 className="mt-4 text-xl font-extrabold tracking-tight text-balance text-[#13222C] sm:text-2xl">
        {bloque.texto}
      </h2>
    )
  }
  if (bloque.tipo === "cta") return <CtaLite />
  if (bloque.tipo === "lista") {
    const Lista = bloque.ordenada ? "ol" : "ul"
    return (
      <Lista
        className={`flex flex-col gap-3 pl-5 ${
          bloque.ordenada
            ? "list-decimal marker:font-semibold marker:text-[#0C77AC]"
            : "list-disc marker:text-[#4DB8E6]"
        }`}
      >
        {bloque.items.map((item, i) => (
          <li
            key={i}
            className="text-base leading-relaxed text-slate-700 sm:text-lg"
          >
            <TextoConNegritas texto={item} />
          </li>
        ))}
      </Lista>
    )
  }
  return (
    <p className="text-base leading-relaxed text-slate-700 sm:text-lg">
      <TextoConNegritas texto={bloque.texto} />
    </p>
  )
}

/** Vista de lectura inmersiva del artículo (prerender server-side). */
export function ArticuloVista({ post, waUrl }: { post: BlogPost; waUrl: string | null }) {
  return (
    <>
      <article
        data-articulo
        className="mx-auto w-full max-w-2xl px-5 pt-8 sm:pt-12"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="inline-flex items-center rounded-full bg-[#4DB8E6]/15 px-2.5 py-1 text-xs font-bold text-[#0C77AC]">
            {post.categoria}
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
            <ClockIcon className="size-3.5 shrink-0" aria-hidden="true" />
            {post.tiempoLectura} de lectura
          </span>
          <span className="text-xs font-medium text-slate-500">
            {fechaBlogLarga(post.fechaIso)}
          </span>
        </div>

        <h1 className="mt-4 text-2xl font-extrabold leading-tight tracking-tight text-balance hyphens-auto break-words text-[#13222C] sm:text-4xl">
          {post.titulo}
        </h1>
        <p className="mt-4 text-base leading-relaxed text-slate-600 sm:text-lg">
          {post.subtitulo}
        </p>

        {/* Tarjeta de autor verificado (E-E-A-T). */}
        <div className="mt-6 flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4">
          <AvatarAutor />
          <div className="min-w-0">
            <NombreVerificado post={post} />
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              {post.autorRol}
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-6 sm:gap-7">
          {post.cuerpo.map((bloque, i) => (
            <Bloque key={i} bloque={bloque} />
          ))}
        </div>

        {/* Caja de biografía del autor (lista para nombre/despacho/contacto reales). */}
        <aside className="mt-10 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-5">
          <h2 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            Sobre el autor
          </h2>
          <div className="mt-3 flex items-center gap-3">
            <AvatarAutor />
            <div className="min-w-0">
              <NombreVerificado post={post} />
              <p className="mt-0.5 text-xs font-medium text-slate-500">
                {post.autorRol}
              </p>
            </div>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            {post.autorBio}
          </p>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            ¿Necesitas revisar el cumplimiento laboral de tu empresa?{" "}
            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#0C77AC] underline underline-offset-4 transition-colors hover:text-[#13222C]"
              >
                Escríbenos por WhatsApp y te conectamos con el despacho aliado →
              </a>
            ) : (
              <span>
                Escríbenos y te conectamos con el despacho aliado de PeopleCheck.
              </span>
            )}
          </p>
        </aside>
      </article>

      <BannerFinal waUrl={waUrl} />

      <div className="mx-auto w-full max-w-2xl px-5 py-10 text-center">
        <Link
          href="/blog"
          className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-bold text-[#0C77AC] transition-colors hover:text-[#13222C]"
        >
          ← Volver al blog
        </Link>
      </div>
    </>
  )
}
