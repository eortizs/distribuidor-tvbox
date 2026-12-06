import type { Metadata } from "next"

import {
  EnlaceLegal,
  ListaLegal,
  NotaLegal,
  ParrafoLegal,
  SeccionLegal,
  LegalShellPeopleRewards,
} from "@/components/people-rewards/legal"

export const metadata: Metadata = {
  title: "Aviso de Privacidad del programa de recompensas",
  description:
    "Aviso de privacidad para los clientes que se afilian al programa de recompensas de su negocio por WhatsApp.",
}

/**
 * Aviso de privacidad para los CLIENTES FINALES que se afilian al programa
 * (la liga que viaja en el mensaje de bienvenida de la afiliación, servido
 * en recompensas.club/privacidad). Adaptado del texto legal del dueño
 * (assets/legaales.md): el Responsable del tratamiento es el negocio donde
 * el cliente se afilió; People Rewards es el facilitador tecnológico.
 */
export default function RecompensasPrivacidadPage() {
  return (
    <LegalShellPeopleRewards
      title="Aviso de Privacidad — Programa de recompensas por WhatsApp"
      updated="Última actualización: Diciembre de 2026"
    >
      <ParrafoLegal>
        Este programa de recompensas es operado por el negocio donde te
        afiliaste (en adelante, el «Negocio»), quien es el Responsable del
        tratamiento de tus datos personales. La plataforma tecnológica que
        administra el programa —afiliación por QR, acumulación de puntos,
        catálogo de recompensas, canjes y los mensajes por WhatsApp— es
        provista por PeopleConnect, operando comercialmente bajo la marca{" "}
        <strong>People Rewards</strong> (con tecnología de SPEILink), que
        actúa como encargado del tratamiento por cuenta del Negocio.
      </ParrafoLegal>

      <SeccionLegal title="1. Datos personales que se recaban" />
      <ListaLegal
        items={[
          "Tu número de WhatsApp, que es tu folio de afiliación al programa (se recibe cuando tú inicias la conversación al escanear el QR del Negocio).",
          "El nombre de tu perfil de WhatsApp, solo si lo compartes voluntariamente al escribir.",
          "Los datos de tus compras en el Negocio: pedidos, montos, tickets y los puntos que acumulas o canjeas.",
        ]}
      />
      <NotaLegal>
        Nunca se recaban contraseñas bancarias, números de tarjetas de crédito
        o débito, códigos CVV ni credenciales de acceso a tu banca.
      </NotaLegal>

      <SeccionLegal title="2. Finalidades del tratamiento" />
      <ListaLegal
        items={[
          "Operar el programa de recompensas del Negocio: registrar tu afiliación, acreditar los puntos de tus compras, atender tus consultas de saldo y catálogo, y registrar los canjes que hagas en el mostrador.",
          "Enviarte por WhatsApp tu ticket de compra con los puntos ganados y las comunicaciones del programa (promociones, avisos y fechas especiales del Negocio).",
          "Confirmar el pago de tus pedidos y entregarte tus comprobantes digitales.",
        ]}
      />

      <SeccionLegal title="3. Participación voluntaria y baja" />
      <ParrafoLegal>
        Tu participación es voluntaria: te afilias solo si tú lo decides al
        escanear el QR del Negocio, y puedes darte de baja en cualquier momento
        escribiendo <strong>BAJA</strong> desde el mismo chat de WhatsApp. Si
        no te afilias, tu compra queda igual y no se te envían mensajes del
        programa.
      </ParrafoLegal>

      <SeccionLegal title="4. Datos que no se comparten más allá de lo necesario" />
      <ParrafoLegal>
        Tus datos no se venden ni se alquilan. Se procesan únicamente para
        operar el programa a través de proveedores de infraestructura
        tecnológica indispensables (alojamiento en la nube y la API oficial de
        WhatsApp Business / Meta Platforms), y ante autoridades competentes
        cuando medie requerimiento legal fundado y motivado conforme a la
        LFPDPPP.
      </ParrafoLegal>

      <SeccionLegal title="5. Derechos ARCO" />
      <ParrafoLegal>
        Tienes derecho a conocer qué datos personales se tienen de ti, para
        qué se utilizan (Acceso); solicitar la corrección de tu información
        (Rectificación); que la eliminen de los registros (Cancelación);
        oponerte al uso de tus datos para fines específicos (Oposición) y
        revocar el consentimiento otorgado. Para ejercerlos, solicítalo
        directamente con el Negocio donde te afiliaste o escribe a{" "}
        <EnlaceLegal href="mailto:privacidad@spei.link">privacidad@spei.link</EnlaceLegal>{" "}
        indicando tu nombre y tu número de WhatsApp; tu solicitud se canalizará
        con el Negocio responsable. La vía más rápida para dejar de recibir
        mensajes es escribir BAJA en el chat.
      </ParrafoLegal>

      <SeccionLegal title="6. Cambios a este aviso" />
      <ParrafoLegal>
        Cualquier cambio a este Aviso de Privacidad estará disponible de forma
        permanente en esta página.
      </ParrafoLegal>
    </LegalShellPeopleRewards>
  )
}
