"use client"

import { useState } from "react"

/**
 * Video explicativo del sitio de People Rewards (48 s, vertical 1080×1920,
 * live-action de una tendencia con subtítulos incrustados): póster con UN
 * solo botón de reproducir; el `<video>` se monta al tocarlo, así el póster
 * no carga los ~17 MB del archivo ni muestra encima la barra de controles
 * nativa (con `preload="none"` el reproductor pintaba «0:00» como duración).
 *
 * Mejora progresiva: el póster es un `<a href>` al MP4 — con JS reproduce en
 * línea y sin JS abre el archivo en el reproductor del navegador (jamás un
 * botón muerto).
 *
 * La ventana es 9:16 y muestra el lienzo COMPLETO del archivo (1080×1920,
 * con imagen de borde a borde). El póster es un cuadro del propio video
 * (t = 29 s: la dueña y su cliente sonriendo con el QR y la terminal en la
 * mesa) y el botón de reproducir va en el área libre inferior.
 *
 * El video lleva los subtítulos de la locución INCROUSTADOS (píldora oscura
 * en el ~76–84 % del alto, casi continua), así que el póster se elige de un
 * cuadro sin píldora para que el botón no se le encime.
 *
 * `?v=3` en las dos URLs: el nombre del archivo no cambió y la caché de
 * borde/navegador seguiría sirviendo el video anterior.
 */
export function VideoExplicativo() {
  const [reproduciendo, setReproduciendo] = useState(false)

  if (reproduciendo) {
    return (
      <video
        className="aspect-[9/16] w-full rounded-[1.5rem] bg-black object-contain"
        controls
        autoPlay
        playsInline
        aria-label="Video explicativo de People Rewards, 48 segundos"
      >
        <source src="/people-rewards-explainer.mp4?v=3" type="video/mp4" />
        Tu navegador no puede reproducir este video.
      </video>
    )
  }

  return (
    <a
      href="/people-rewards-explainer.mp4?v=3"
      onClick={(evento) => {
        evento.preventDefault()
        setReproduciendo(true)
      }}
      aria-label="Reproducir el video explicativo de People Rewards, 48 segundos"
      className="group relative block overflow-hidden rounded-[1.5rem] bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4CB8E6] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B141A]"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/people-rewards-explainer-poster.png?v=3"
        alt=""
        width={720}
        height={1280}
        className="block aspect-[9/16] w-full object-contain"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[84%] left-1/2 -translate-x-1/2 -translate-y-1/2"
      >
        <span className="flex size-16 items-center justify-center rounded-full bg-[#08222F]/95 shadow-[0_18px_34px_-12px_rgba(8,34,47,0.7)] ring-1 ring-[#4CB8E6]/60 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105 motion-reduce:transform-none">
          <svg viewBox="0 0 24 24" className="size-7 translate-x-[1.5px] fill-white">
            <path d="M8 5.14v13.72a.6.6 0 0 0 .92.5l10.8-6.86a.6.6 0 0 0 0-1L8.92 4.64a.6.6 0 0 0-.92.5z" />
          </svg>
        </span>
      </span>
    </a>
  )
}
