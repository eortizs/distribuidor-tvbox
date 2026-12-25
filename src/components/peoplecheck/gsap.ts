"use client"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"

gsap.registerPlugin(ScrollTrigger)
if (typeof window !== "undefined") {
  // La barra de direcciones móvil no debe recalcular el pin.
  ScrollTrigger.config({ ignoreMobileResize: true })
}
export { gsap, ScrollTrigger }
