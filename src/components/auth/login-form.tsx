"use client"

import { useActionState, useState } from "react"
import Link from "next/link"

import { loginAction, type LoginState } from "@/app/actions/auth"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { GoogleAuthButton } from "@/components/auth/google-auth-button"
import {
  Field,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { EyeOffIcon, EyeIcon, CircleAlertIcon } from "lucide-react"

const initialState: LoginState = { error: null }

export function LoginForm({
  googleEnabled = false,
  registerEnabled = true,
  oauthError,
  oauthNotice,
}: {
  googleEnabled?: boolean
  /** El registro local SOLO existe en el host legado (§4.5). */
  registerEnabled?: boolean
  oauthError?: string | null
  oauthNotice?: string | null
}) {
  const [state, formAction, isPending] = useActionState(
    loginAction,
    initialState
  )
  const [isVisible, setIsVisible] = useState(false)

  return (
    <Card className="mx-auto w-full max-w-xs">
      <CardHeader>
        <CardTitle>Iniciar sesión</CardTitle>
        <CardDescription>
          Ingresa tu correo y contraseña para acceder a tu cuenta
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="grid gap-6">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="username">Correo electrónico</FieldLabel>
              <Input
                id="username"
                name="username"
                type="email"
                placeholder="name@tvbox.network"
                autoComplete="username"
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">Contraseña</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id="password"
                  name="password"
                  placeholder="Contraseña"
                  type={isVisible ? "text" : "password"}
                  autoComplete="current-password"
                  required
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-sm"
                    type="button"
                    aria-label={isVisible ? "Ocultar contraseña" : "Mostrar contraseña"}
                    onClick={() => setIsVisible(!isVisible)}
                  >
                    {isVisible ? (
                      <EyeOffIcon aria-hidden="true" />
                    ) : (
                      <EyeIcon aria-hidden="true" />
                    )}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </Field>
          </FieldGroup>
          {oauthNotice ? (
            <Alert variant="info">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>{oauthNotice}</AlertDescription>
            </Alert>
          ) : null}
          {oauthError ? (
            <p className="text-destructive text-sm" role="alert">
              {oauthError}
            </p>
          ) : null}
          {state.error ? (
            <p className="text-destructive text-sm" role="alert">
              {state.error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={isPending}>
            {isPending ? "Iniciando sesión…" : "Iniciar sesión"}
          </Button>
          {googleEnabled ? <GoogleAuthButton /> : null}
        </form>
        {registerEnabled ? (
          <p className="text-muted-foreground mt-4 text-center text-sm">
            ¿No tienes una cuenta?{" "}
            <Link
              href="/register"
              className="text-primary font-medium underline-offset-4 hover:underline"
            >
              Crear cuenta
            </Link>
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
