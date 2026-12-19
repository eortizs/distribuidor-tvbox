"use client"

import { useState } from "react"

type Props = {
  /** URL del MP4 (con su cache-buster). Default: People Rewards. */
  src?: string
  /** URL del póster (con su cache-buster). Default: People Rewards. */
  posterSrc?: string
  /** Texto para los aria-label del reproductor y el botón. */
  label?: string
  /** Posición vertical del botón de play (top % del contenedor). */
  playTop?: string
}

const DEFAULTS = {
  src: "/people-rewards-explainer.mp4?v=6",
  posterSrc: "/people-rewards-explainer-poster.png?v=6",
  label: "People Rewards, 45 segundos",
  playTop: "84%",
}

/**
 * Video explicativo de los sitios de marketing (People Rewards y People
 * Express; vertical 9:16): póster con UN solo botón de reproducir; el
 * `<video>` se monta al tocarlo, así el póster no carga los MB del archivo
 * ni muestra encima la barra de controles nativa (con `preload="none"` el
 * reproductor pintaba «0:00» como duración).
 *
 * Mejora progresiva: el póster es un `<a href>` al MP4 — con JS reproduce en
 * línea y sin JS abre el archivo en el reproductor del navegador (jamás un
 * botón muerto).
 *
 * La ventana es 9:16 y muestra el lienzo COMPLETO del archivo (1080×1920,
 * con imagen de borde a borde). El botón se ubica en `playTop` donde el
 * póster esté limpio (el texto de leyenda de cada pieza vive donde decide
 * su edición: verificar SIEMPRE visualmente el cuadro del póster).
 */
export function VideoExplicativo({
  src = DEFAULTS.src,
  posterSrc = DEFAULTS.posterSrc,
  label = DEFAULTS.label,
  playTop = DEFAULTS.playTop,
}: Props = {}) {
  const [reproduciendo, setReproduciendo] = useState(false)

  if (reproduciendo) {
    return (
      <video
        className="aspect-[9/16] w-full rounded-[1.5rem] bg-black object-contain"
        controls
        autoPlay
        playsInline
        aria-label={`Video explicativo de ${label}`}
      >
        <source src={src} type="video/mp4" />
        Tu navegador no puede reproducir este video.
      </video>
    )
  }

  return (
    <a
      href={src}
      onClick={(evento) => {
        evento.preventDefault()
        setReproduciendo(true)
      }}
      aria-label={`Reproducir el video explicativo de ${label}`}
      className="group relative block overflow-hidden rounded-[1.5rem] bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4CB8E6] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B141A]"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={posterSrc}
        alt=""
        width={720}
        height={1280}
        className="block aspect-[9/16] w-full object-contain"
      />
      <span
        aria-hidden="true"
        style={{ top: playTop }}
        className="pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2"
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
