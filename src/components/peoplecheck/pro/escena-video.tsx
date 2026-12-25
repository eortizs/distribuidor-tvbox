import { VideoExplicativo } from "@/components/people-rewards/explainer-video"
import { CONTENEDOR, H2 } from "@/components/peoplecheck/theme"

const VIDEO_SRC = "/peoplecheck-pro-explainer.mp4?v=1"
const POSTER_SRC = "/peoplecheck-pro-explainer-poster.png?v=1"

/**
 * Escena del video explicativo Pro (60 s, vertical 9:16), entre «Cómo
 * funciona» y «Cumplimiento»: los tres pasos ya dieron el modelo mental y el
 * video lo confirma en otro formato (locución + música). Sección naval para
 * que el póster (tarjeta de cierre del propio video) funda con el fondo.
 * Fachada con UNA sola acción de reproducción: no descarga los MB del MP4
 * hasta que la persona lo pide (reusa el componente de los otros sitios).
 */
export function ProEscenaVideo() {
  return (
    <section
      data-escena-video
      className="relative flex min-h-[100svh] w-full scroll-mt-14 items-center bg-[#13222C] py-16 md:py-24"
    >
      <div
        className={`${CONTENEDOR} flex flex-col items-center gap-6 text-center`}
      >
        <div data-video-copy className="flex flex-col items-center gap-3">
          <span className="rounded-full bg-[#4DB8E6]/15 px-3 py-1 text-xs font-bold uppercase tracking-widest text-[#4DB8E6]">
            Video
          </span>
          <h2 className={`${H2} text-white`}>
            Así funciona, en 60 segundos.
          </h2>
        </div>
        <div
          data-video-frame
          className="relative mx-auto w-full max-w-[300px] overflow-hidden rounded-[2rem] bg-[#0B141A] p-2 shadow-[0_40px_70px_-28px_rgba(8,34,47,0.7)] ring-1 ring-white/10 sm:max-w-[320px]"
        >
          <VideoExplicativo
            src={VIDEO_SRC}
            posterSrc={POSTER_SRC}
            label="PeopleCheck Pro, 60 segundos"
            playTop="72%"
          />
        </div>
      </div>
    </section>
  )
}
