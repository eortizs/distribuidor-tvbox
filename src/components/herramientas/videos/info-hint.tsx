"use client"

import type { ReactNode } from "react"
import { InfoIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"

interface InfoHintProps {
  /** Etiqueta accesible del botón. */
  label: string
  /** Título del popover. */
  titulo: string
  children: ReactNode
}

/**
 * Burbuja de información (patrón vigente en Artículos, Pedidos, Inventario y
 * Recompensas): el texto explicativo vive detrás del icono para que no ocupe
 * espacio en pantalla.
 */
export function InfoHint({ label, titulo, children }: InfoHintProps) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            className="relative after:content-[''] after:absolute after:-inset-2 shrink-0"
          />
        }
      >
        <InfoIcon aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="max-w-[16rem]">
        <PopoverHeader>
          <PopoverTitle>{titulo}</PopoverTitle>
          <PopoverDescription className="text-sm leading-snug">
            {children}
          </PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  )
}
