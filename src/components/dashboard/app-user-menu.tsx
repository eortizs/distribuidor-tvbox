"use client"

import { isOwnerRole } from "@/server/auth/types"
import Link from "next/link"
import { CoinsIcon, LogOutIcon, TvIcon } from "lucide-react"
import { cn } from "cn"

import { logoutAction } from "@/app/actions/auth"
import { accountNav } from "@/components/dashboard/nav-config"
import { mobileNavClass } from "@/components/dashboard/nav-layout"
import { ThemeToggle } from "@/components/theme-toggle"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatMxn } from "@/lib/finanzas"
import type { AuthUser } from "@/server/auth/types"

/**
 * Menú de cuenta de la cabecera: perfil, los dos saldos disponibles (tokens
 * y cupones) con divider (solo si el comprador ve la sección de módulos; un
 * toque lleva a «Abonar saldo»), gestión de usuarios (solo admin), tema y
 * cierre de sesión. Los montos viven como props del servidor: el SSE
 * refresca el layout y el menú se abre siempre con los valores vigentes.
 */
export function AppUserMenu({
  user,
  saldo,
  businessTenant = false,
}: {
  user: AuthUser
  /**
   * Saldos disponibles (MXN) para los renglones del menú; null oculta el
   * grupo (cuentas sin la sección de módulos).
   */
  saldo: { cupones: number; tokens: number } | null
  /** El usuario es propietario de un tenant de NEGOCIO (entrada Branding). */
  businessTenant?: boolean
}) {
  const mainItems = accountNav.filter(
    (item) => !item.adminOnly && !item.businessOnly
  )
  const businessItems = accountNav.filter(
    (item) => item.businessOnly && businessTenant && isOwnerRole(user.role)
  )
  const adminItems = accountNav.filter(
    (item) => item.adminOnly && isOwnerRole(user.role)
  )
  const initials = user.username.slice(0, 2).toUpperCase()

  return (
    <DropdownMenu>
      <div className="-m-1 p-1">
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="lg"
              className="gap-2 px-2"
              aria-label={`Cuenta de ${user.username}`}
            />
          }
        >
          <Avatar>
            {user.googlePicture ? (
              // La foto viaja por /api/auth/avatar (origen propio): Base UI
              // sondea la imagen con `new Image()` tras hidratar y un bloqueo
              // del CDN de Google en el dispositivo dejaría las iniciales
              // para siempre — servida por el panel no depende de eso.
              <AvatarImage
                src="/api/auth/avatar"
                alt={`Foto de perfil de ${user.username}`}
                referrerPolicy="no-referrer"
              />
            ) : null}
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
          <span className="hidden max-w-32 truncate text-sm md:inline">
            {user.username}
          </span>
        </DropdownMenuTrigger>
      </div>
      <DropdownMenuContent
        side="bottom"
        align="end"
        sideOffset={8}
        className={cn(mobileNavClass.dropdownContent, "w-56")}
      >
        <DropdownMenuGroup>
          {mainItems.map((item) => (
            <DropdownMenuItem
              key={item.href}
              render={<Link href={item.href} />}
              className={mobileNavClass.dropdownItem}
            >
              <item.icon aria-hidden="true" />
              <span>{item.title}</span>
            </DropdownMenuItem>
          ))}
          {saldo !== null ? (
            <>
              <DropdownMenuItem
                render={<Link href="/modulos/abonar-saldo" />}
                className={mobileNavClass.dropdownItem}
              >
                <CoinsIcon aria-hidden="true" />
                <span>Saldo en tokens</span>
                <span className="ml-auto font-medium tabular-nums">
                  {formatMxn(saldo.tokens)}
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                render={<Link href="/modulos/abonar-saldo" />}
                className={mobileNavClass.dropdownItem}
              >
                <TvIcon aria-hidden="true" />
                <span>Saldo en cupones</span>
                <span className="ml-auto font-medium tabular-nums">
                  {formatMxn(saldo.cupones)}
                </span>
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuGroup>
        {businessItems.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {businessItems.map((item) => (
                <DropdownMenuItem
                  key={item.href}
                  render={<Link href={item.href} />}
                  className={mobileNavClass.dropdownItem}
                >
                  <item.icon aria-hidden="true" />
                  <span>{item.title}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        ) : null}
        {adminItems.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {adminItems.map((item) => (
                <DropdownMenuItem
                  key={item.href}
                  render={<Link href={item.href} />}
                  className={mobileNavClass.dropdownItem}
                >
                  <item.icon aria-hidden="true" />
                  <span>{item.title}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <ThemeToggle />
        <DropdownMenuSeparator />
        <form action={logoutAction}>
          <DropdownMenuItem
            variant="destructive"
            closeOnClick={false}
            className={mobileNavClass.dropdownItem}
            render={<button type="submit" className="w-full" />}
          >
            <LogOutIcon aria-hidden="true" />
            <span>Cerrar sesión</span>
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
