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
  title: "Términos y Condiciones — People Rewards",
  description:
    "Términos y Condiciones de Uso de la renta mensual del programa de recompensas por WhatsApp de People Rewards.",
}

/**
 * Términos para DUEÑOS DE NEGOCIO (clientes de la renta), adaptados del
 * texto legal del dueño (assets/legaales.md) con el plan $299 MXN/mes + IVA
 * y la nota de tarifas de Mercado Pago para pagos con tarjeta.
 */
export default function PeopleRewardsTerminosPage() {
  return (
    <LegalShellPeopleRewards
      title="Términos y Condiciones de Uso — People Rewards"
      updated="Última actualización: Diciembre de 2026"
    >
      <ParrafoLegal>
        Bienvenido a People Rewards (people-rewards.com). Los presentes
        Términos y Condiciones regulan el acceso y uso de la plataforma
        tecnológica ofrecida por PeopleConnect (en adelante, «People
        Rewards»). Al contratar la renta mensual o utilizar los servicios,
        usted (en adelante, el «Usuario» o «Comercio») acepta quedar sujeto a
        estos Términos.
      </ParrafoLegal>

      <SeccionLegal title="1. Naturaleza del Servicio (facilitador tecnológico)" />
      <ListaLegal
        items={[
          "People Rewards es exclusivamente una plataforma tecnológica de gestión, automatización de mensajería y conciliación informativa de cobros, con programa de recompensas por WhatsApp para los clientes finales del Comercio.",
          "No somos una institución financiera: People Rewards no es un banco, ni una Institución de Fondos de Pago Electrónico (IFPE), ni un agregador de pagos, ni capta, custodia, administra, transmite o retiene recursos del público. People Rewards es un servicio independiente y no está afiliado, patrocinado ni operado por WhatsApp, Meta, Mercado Pago ni el Banco de México (Banxico).",
          "Flujo directo de los fondos: todas las transferencias electrónicas realizadas por los clientes del Comercio se ejecutan de manera directa desde la institución bancaria del pagador hacia la cuenta digital de Mercado Pago titularidad del propio Comercio. People Rewards nunca toca ni tiene permisos para mover o disponer de dichos fondos.",
        ]}
      />

      <SeccionLegal title="2. Requisitos de registro y vinculación con Mercado Pago" />
      <ListaLegal
        items={[
          "Para utilizar People Rewards, el Usuario debe ser mayor de edad, contar con capacidad legal para contratar y proporcionar información veraz durante su registro.",
          "Conexión con Mercado Pago: para habilitar la validación automática de depósitos en tiempo real, el Usuario deberá vincular una cuenta activa de Mercado Pago (México) mediante los mecanismos oficiales de autorización (OAuth) con permisos estrictamente de solo lectura.",
          "El Usuario es el único responsable de mantener la seguridad de sus credenciales de acceso a People Rewards, WhatsApp y Mercado Pago, así como de revocar la vinculación desde su panel si deja de utilizar el servicio.",
          "Canal de WhatsApp: el servicio opera sobre el número de WhatsApp que el Usuario declara como número de su negocio; es responsabilidad del Usuario mantener ese dispositivo vinculado y activo.",
        ]}
      />

      <SeccionLegal title="3. Funcionamiento del programa de recompensas, QR y confirmación automática" />
      <ListaLegal
        items={[
          "El Comercio define la regla de acumulación de puntos, el catálogo de recompensas y sus excepciones; People Rewards opera el registro, las consultas por WhatsApp y los canjes que el Comercio registra en su mostrador.",
          "El QR de afiliación (negocio.recompensas.club) abre una conversación de WhatsApp donde el cliente decide de forma voluntaria unirse al programa; si no se une, su compra queda igual. El cliente puede darse de baja en cualquier momento escribiendo BAJA.",
          "Regla de validación: People Rewards emitirá la confirmación automática del pago en el chat de WhatsApp únicamente cuando reciba la notificación oficial de Mercado Pago acreditando que el depósito ingresó efectivamente a la cuenta del Usuario y coincide con el monto esperado. Si el depósito no se refleja o presenta inconsistencias, no se confirmará el pago.",
        ]}
      />

      <SeccionLegal title="4. Renta mensual, tarifas y comisiones" />
      <ListaLegal
        items={[
          "Renta mensual: el acceso a la plataforma se ofrece por $299 MXN al mes más IVA, todo incluido (programa de recompensas, QR de afiliación, punto de venta digital, links de pago, tickets por WhatsApp, transferencias y tarjeta).",
          "Sin comisiones de nuestra parte: People Rewards no cobra porcentajes por venta ni cargos por cobro. Los pagos con tarjeta están sujetos a las tarifas de Mercado Pago, el procesador de pagos; las transferencias bancarias no tienen costo.",
          "People Rewards se reserva el derecho de modificar los precios de la renta mensual previa notificación al Usuario con al menos 15 días naturales de anticipación.",
          "Sin contratos forzosos: el Usuario puede cancelar su renta en cualquier momento.",
        ]}
      />

      <SeccionLegal title="5. Uso aceptable y cumplimiento en WhatsApp" />
      <NotaLegal>
        El Usuario se obliga a utilizar People Rewards exclusivamente para
        actividades comerciales lícitas en los Estados Unidos Mexicanos. Queda
        estrictamente prohibido utilizar la plataforma para actividades
        ilícitas, fraudulentas, captación irregular de recursos o venta de
        bienes prohibidos por la ley.
      </NotaLegal>
      <ParrafoLegal>
        Uso de contactos y mensajería: el Usuario reconoce que obtiene el
        número de WhatsApp de sus clientes porque estos inician voluntariamente
        la conversación al afiliarse o al pagar. El Usuario es el único
        responsable de cumplir con las Políticas de Comercio y Mensajería de
        WhatsApp (Meta) y la legislación mexicana de protección de datos al
        enviar mensajes del programa de recompensas o promociones posteriores,
        asumiendo cualquier sanción o bloqueo de línea derivado de envíos
        masivos no solicitados (spam).
      </ParrafoLegal>

      <SeccionLegal title="6. Limitación de responsabilidad y disponibilidad" />
      <ListaLegal
        items={[
          "People Rewards realiza esfuerzos razonables para mantener la plataforma disponible 24/7; sin embargo, la validación en tiempo real depende de la disponibilidad técnica de los servicios de terceros (red de transferencias bancarias, notificaciones de Mercado Pago, servidores de WhatsApp/Meta y conexión a internet).",
          "People Rewards no será responsable por retrasos en la acreditación de transferencias bancarias, intermitencias en los servidores de Mercado Pago o WhatsApp, ni por errores del pagador al capturar manualmente el monto o el concepto de referencia en su app bancaria.",
          "El Usuario es el único responsable del cumplimiento de sus obligaciones fiscales (incluyendo la emisión de CFDI cuando corresponda) derivadas de las ventas cobradas a través de su cuenta.",
        ]}
      />

      <SeccionLegal title="7. Propiedad intelectual" />
      <ParrafoLegal>
        Todos los derechos sobre el software, diseño, código fuente, logotipos,
        interfaces, textos y las marcas People Rewards y SPEILink son
        propiedad exclusiva de su titular y están protegidos por la Ley
        Federal del Derecho de Autor y la Ley Federal de Protección a la
        Propiedad Industrial.
      </ParrafoLegal>

      <SeccionLegal title="8. Suspensión y terminación" />
      <ParrafoLegal>
        El Usuario puede cancelar su cuenta en cualquier momento desde su panel
        o solicitándolo a soporte. People Rewards podrá suspender o cancelar
        sin previo aviso el acceso de cualquier Usuario que incumpla estos
        Términos, realice actividades sospechosas de fraude o comprometa la
        seguridad de la plataforma.
      </ParrafoLegal>

      <SeccionLegal title="9. Legislación aplicable y jurisdicción" />
      <ParrafoLegal>
        Para la interpretación, cumplimiento y ejecución de los presentes
        Términos y Condiciones, las partes se someten expresamente a las leyes
        federales aplicables en los Estados Unidos Mexicanos y a la
        jurisdicción de los tribunales competentes en la Ciudad de México,
        renunciando a cualquier otro fuero que pudiera corresponderles por
        razón de sus domicilios presentes o futuros.
      </ParrafoLegal>
      <ParrafoLegal>
        Contacto y soporte: para dudas sobre estos Términos, puede escribirnos
        a{" "}
        <EnlaceLegal href="mailto:soporte@spei.link">soporte@spei.link</EnlaceLegal>{" "}
        o a través de nuestro canal oficial de soporte por WhatsApp.
      </ParrafoLegal>
    </LegalShellPeopleRewards>
  )
}
