import type { Metadata } from "next"

import {
  EnlaceLegal,
  ListaLegal,
  NotaLegal,
  ParrafoLegal,
  SeccionLegal,
  SubseccionLegal,
  LegalShellPeopleRewards,
} from "@/components/people-rewards/legal"

export const metadata: Metadata = {
  title: "Aviso de Privacidad — People Rewards",
  description:
    "Aviso de Privacidad Integral de People Rewards para los negocios que contratan el programa de recompensas por WhatsApp.",
}

/**
 * Aviso de privacidad para DUEÑOS DE NEGOCIO (clientes de la renta),
 * adaptado del texto legal del dueño (assets/legaales.md): la finalidad del
 * tratamiento es el programa de recompensas y las comunicaciones por
 * WhatsApp. El copy legal es del dueño: adaptado, no reescrito.
 */
export default function PeopleRewardsPrivacidadPage() {
  return (
    <LegalShellPeopleRewards
      title="Aviso de Privacidad Integral — People Rewards"
      updated="Última actualización: Diciembre de 2026"
    >
      <ParrafoLegal>
        PeopleConnect, operando comercialmente bajo la marca{" "}
        <strong>People Rewards</strong> (con tecnología de SPEILink), con
        domicilio para oír y recibir notificaciones en Vasco de Quiroga 1574,
        Santa Fe, Álvaro Obregón, 01210, Ciudad de México, México y portal de
        internet people-rewards.com, es el responsable del uso, tratamiento y
        protección de los datos personales que recaba a través de su
        plataforma tecnológica.
      </ParrafoLegal>

      <SeccionLegal title="1. Datos personales que recabamos" />
      <ParrafoLegal>
        Para cumplir con las finalidades descritas en el presente Aviso de
        Privacidad, recabaremos las siguientes categorías de datos personales:
      </ParrafoLegal>
      <ListaLegal
        items={[
          <>
            <strong>
              Datos de identificación y contacto del Comercio (Usuario):
            </strong>{" "}
            nombre completo o denominación social, nombre comercial del
            negocio, número de teléfono móvil (WhatsApp) y correo electrónico.
          </>,
          <>
            <strong>Datos de vinculación tecnológica y transaccional (solo lectura):</strong>{" "}
            identificador de usuario y tokens de autorización de solo lectura
            otorgados mediante el protocolo OAuth de Mercado Pago, cuenta
            CLABE receptora del Comercio, montos, conceptos de pago, fechas,
            horas y estatus de confirmación de transferencias electrónicas.
          </>,
          <>
            <strong>Datos de contacto de los clientes finales del Comercio:</strong>{" "}
            número telefónico de WhatsApp y nombre de perfil público que el
            cliente comparte voluntariamente al afiliarse al programa de
            recompensas o al solicitar un cobro, así como los datos de sus
            compras (pedidos, tickets y puntos acumulados) necesarios para
            operar el programa de recompensas.
          </>,
        ]}
      />
      <NotaLegal>
        Importante: People Rewards NO recaba ni almacena contraseñas
        bancarias, números de tarjetas de crédito o débito, códigos CVV ni
        credenciales de acceso directo a la banca electrónica de los Usuarios
        o de sus clientes.
      </NotaLegal>

      <SeccionLegal title="2. Finalidades del tratamiento de datos" />
      <SubseccionLegal title="A. Finalidades Primarias (necesarias para el servicio)" />
      <ListaLegal
        items={[
          "Crear, administrar y autenticar la cuenta del Comercio dentro de la plataforma.",
          "Generar enlaces de cobro, códigos QR y el QR de afiliación asociados a la cuenta receptora del Comercio.",
          "Operar el programa de recompensas del Comercio: registro de afiliación de sus clientes, acumulación de puntos, catálogo de recompensas y canjes en mostrador.",
          "Consultar en tiempo real, mediante permisos de solo lectura autorizados por el Comercio en Mercado Pago, la recepción de depósitos por transferencia electrónica que confirman los pagos de los pedidos.",
          "Enviar notificaciones y documentos automatizados vía WhatsApp tanto al Comercio como a sus clientes: tickets de compra, invitaciones al programa, avisos de saldo y recompensas.",
          "Mantener un historial y panel de conciliación de ventas y de clientes afiliados para consulta del Comercio.",
          "Brindar soporte técnico y atención a clientes a través de WhatsApp o correo electrónico.",
        ]}
      />
      <SubseccionLegal title="B. Finalidades Secundarias (opcionales)" />
      <ListaLegal
        items={[
          "Enviar comunicaciones sobre nuevas funcionalidades, actualizaciones del servicio, guías de uso o planes comerciales.",
          "Realizar análisis estadísticos internos y métricas de rendimiento de forma disociada (anonimizada) para mejorar la plataforma.",
        ]}
      />
      <ParrafoLegal>
        Si no desea que sus datos personales sean tratados para estas
        finalidades secundarias, puede manifestarlo enviando un correo a{" "}
        <EnlaceLegal href="mailto:privacidad@spei.link">privacidad@spei.link</EnlaceLegal>{" "}
        con el asunto «Negativa a finalidades secundarias».
      </ParrafoLegal>

      <SeccionLegal title="3. Transferencia de datos personales" />
      <ParrafoLegal>
        People Rewards no vende, alquila ni comercializa sus datos personales
        a terceros. Sus datos únicamente podrán ser compartidos o procesados
        a través de proveedores de infraestructura tecnológica indispensables
        para la operación del servicio (servicios de alojamiento en la nube,
        API oficial de WhatsApp Business / Meta Platforms y pasarela de
        autorización de Mercado Pago), quienes operan bajo estrictos estándares
        de seguridad y confidencialidad, así como ante autoridades competentes
        cuando medie requerimiento legal fundado y motivado conforme a la
        LFPDPPP.
      </ParrafoLegal>

      <SeccionLegal title="4. Responsabilidad del Comercio respecto a los datos de sus clientes" />
      <ParrafoLegal>
        Cuando un cliente escanea el QR de afiliación o el QR de un link de
        pago, inicia de manera directa una conversación de WhatsApp con el
        Comercio y decide de forma voluntaria si se une al programa de
        recompensas (puede darse de baja en cualquier momento escribiendo
        BAJA). El Comercio reconoce que se constituye como Responsable
        independiente respecto al uso posterior que decida dar al número
        telefónico de sus clientes, obligándose a cumplir con la LFPDPPP y las
        políticas de comercio y mensajería de WhatsApp Business.
      </ParrafoLegal>

      <SeccionLegal title="5. Derechos ARCO y revocación del consentimiento" />
      <ParrafoLegal>
        Usted tiene derecho a conocer qué datos personales tenemos de usted,
        para qué los utilizamos y las condiciones del uso que les damos
        (Acceso); solicitar la corrección de su información personal
        (Rectificación); que la eliminemos de nuestros registros
        (Cancelación); así como oponerse al uso de sus datos para fines
        específicos (Oposición), o revocar el consentimiento otorgado
        (incluyendo la desvinculación inmediata de su cuenta de Mercado Pago).
      </ParrafoLegal>
      <ParrafoLegal>
        Para ejercer cualquiera de los derechos ARCO, envíe una solicitud al
        correo electrónico{" "}
        <EnlaceLegal href="mailto:privacidad@spei.link">privacidad@spei.link</EnlaceLegal>{" "}
        indicando: (i) nombre completo del titular y correo o WhatsApp
        registrado; (ii) copia de identificación oficial vigente para
        acreditar su identidad; (iii) descripción clara de los datos sobre los
        que busca ejercer algún derecho; y (iv) cualquier elemento que
        facilite su localización. Responderemos en un plazo máximo de 20 días
        hábiles.
      </ParrafoLegal>

      <SeccionLegal title="6. Uso de tecnologías de rastreo (cookies)" />
      <ParrafoLegal>
        Nuestro sitio web utiliza cookies y tecnologías esenciales de sesión
        para mantener la seguridad, recordar sus preferencias y analizar el
        tráfico de navegación. Puede deshabilitarlas desde la configuración de
        su navegador, aunque ello podría afectar ciertas funciones del panel.
      </ParrafoLegal>

      <SeccionLegal title="7. Cambios al Aviso de Privacidad" />
      <ParrafoLegal>
        Nos reservamos el derecho de efectuar modificaciones o actualizaciones
        al presente Aviso de Privacidad. Cualquier cambio estará disponible
        para su consulta permanente en people-rewards.com.
      </ParrafoLegal>
    </LegalShellPeopleRewards>
  )
}
