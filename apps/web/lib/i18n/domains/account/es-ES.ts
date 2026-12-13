import type { AccountMessages } from "./en-CA";

const messages = {
  "account.ai.title": "Creación con IA",
  "account.ai.description":
    "Elige qué herramientas de creación con IA pueden iniciar nuevas solicitudes en este espacio de trabajo.",
  "account.ai.sourceDrafting":
    "Crear borradores de rondas, presentaciones y Recovery Packs a partir de material de origen",
  "account.ai.roundBrief": "Generar planes y preguntas de Round",
  "account.ai.roundSummary": "Redactar resúmenes a partir de los resultados aprobados de una ronda",
  "account.ai.presentationOutline": "Preparar el esquema de una presentación",
  "account.ai.presentationText": "Editar el texto de una presentación",
  "account.ai.presentationQuestions": "Redactar preguntas para una presentación",
  "account.ai.available": "Disponible",
  "account.ai.workspaceDisabled": "Desactivado en este espacio de trabajo.",
  "account.ai.providerUnavailable": "No hay ningún proveedor de IA aprobado disponible.",
  "account.ai.operationUnavailable": "El servicio de IA no ofrece esta operación en este momento.",
  "account.ai.operatorPaused": "En pausa por decisión del operador del servicio.",
  "account.ai.unavailable": "No disponible",
  "account.ai.saved": "Se ha guardado el ajuste de IA.",
  "account.ai.saveUnconfirmed":
    "No se ha podido confirmar el cambio. Comprueba el ajuste actual antes de volver a intentarlo.",
  "account.load.unavailable": "La configuración del espacio de trabajo no está disponible",
  "account.section.loading": "Cargando esta sección…",
  "account.section.unavailable": "Esta sección no está disponible.",
  "account.common.none": "Ninguna",
  "account.common.saving": "Guardando…",
  "account.confirm.removeMember": "¿Quieres quitar a este miembro del espacio de trabajo?",
  "account.confirm.unlinkIdentity":
    "¿Quieres quitar este método de inicio de sesión institucional?",
  "account.feedback.invitationSent": "Invitación enviada a {email}.",
  "account.feedback.themeSaved":
    "El tema de marca se ha guardado para las nuevas sesiones en directo.",
  "account.feedback.themeRemoved":
    "Se ha quitado el tema del espacio. Las nuevas sesiones usarán el estilo de Polling Pops.",
  "account.feedback.embedSaved": "Se han guardado los orígenes seguros de inserción.",
  "account.feedback.identityRemoved":
    "Se ha quitado el inicio de sesión institucional. El acceso por correo sigue disponible.",
  "account.feedback.accountExportDownloaded": "Se ha descargado la exportación de tu cuenta.",
  "account.feedback.auditExportDownloaded":
    "Se ha descargado la exportación versionada de auditoría institucional.",
  "account.status.active": "Activo",
  "account.status.pilot": "Piloto",
  "account.status.disabled": "Desactivado",
  "account.identity.guest": "Invitado",
  "account.identity.optional": "Opcional",
  "account.identity.institution": "Institución",
  "account.capability.oidc": "Inicio de sesión institucional",
  "account.capability.managedSso": "SSO gestionado",
  "account.capability.scim": "Aprovisionamiento SCIM",
  "account.capability.lti": "Integración LTI",
  "account.capability.nrps": "Servicios de listas",
  "account.capability.ags": "Servicios de calificaciones",
  "account.capability.auditExports": "Exportaciones de auditoría",
  "account.capability.residencyControls": "Controles de residencia de datos",
  "account.workspace.eyebrow": "Espacio de trabajo",
  "account.workspace.title": "Espacio de trabajo activo",
  "account.workspace.roleDescription":
    "Tu rol es {role}. El contenido, las sesiones, los informes y la facturación están aislados en el espacio seleccionado.",
  "account.workspace.homeRegion":
    "Región de origen: {region}. Los espacios existentes nunca se trasladan automáticamente.",
  "account.workspace.field": "Espacio de trabajo",
  "account.institution.eyebrow": "Acceso institucional",
  "account.institution.title": "Política de identidad e integración",
  "account.institution.description":
    "La participación anónima sigue siendo la opción predeterminada. La identidad institucional y los servicios de listas y calificaciones requieren un contrato aprobado y una política concedida por el operador.",
  "account.institution.contract": "Contrato",
  "account.institution.participantIdentity": "Identidad del participante",
  "account.institution.approvedCapabilities": "Funciones aprobadas",
  "account.institution.k12Mode": "Modo institucional K–12",
  "account.institution.loading": "Cargando la política institucional…",
  "account.institution.linkGuidance":
    "Vincula solo una identidad que controles. Polling Pops utiliza el emisor y el sujeto institucionales; nunca vincula cuentas por coincidencia de correo electrónico.",
  "account.institution.linked": "Vinculada el {date}",
  "account.institution.unlink": "Desvincular",
  "account.institution.openingSignIn": "Abriendo el inicio de sesión institucional…",
  "account.institution.linkProvider": "Vincular {provider}",
  "account.institution.signInUrl": "URL de inicio de sesión institucional",
  "account.institution.notEnabled":
    "El inicio de sesión institucional no está activado en este espacio. Los propietarios no pueden activar por sí mismos controles de identidad sujetos a contrato.",
  "account.institution.ltiTitle": "Registros LTI 1.3",
  "account.institution.ltiWorkspacePolicy":
    "La política institucional de este espacio no permite usar LTI. Ponte en contacto con tu operador de Polling Pops.",
  "account.institution.ltiDeploymentDisabled":
    "LTI está desactivado en este despliegue. Ponte en contacto con tu operador de Polling Pops.",
  "account.institution.ltiRegistrationRequired":
    "LTI requiere un registro activo de una plataforma de aprendizaje. Ponte en contacto con tu operador de Polling Pops.",
  "account.institution.ltiEmpty":
    "LTI está aprobado, pero no hay ninguna plataforma registrada. Tu operador de Polling Pops debe añadir el emisor del LMS, el cliente, el despliegue, JWKS y los orígenes de retorno.",
  "account.institution.auditTitle": "Exportación de auditoría institucional",
  "account.institution.auditDescription":
    "Descarga hasta 10.000 eventos administrativos y de facilitación ordenados con actor, solicitud, objetivo, fecha, hora y región. Las exportaciones grandes se marcan claramente como truncadas.",
  "account.institution.preparingAudit": "Preparando la exportación de auditoría…",
  "account.institution.downloadAudit": "Descargar auditoría JSON",
  "account.embed.eyebrow": "Seguridad de presentaciones",
  "account.embed.title": "Orígenes de inserción seguros",
  "account.embed.description":
    "Las presentaciones insertadas son de solo lectura y solo funcionan en estos orígenes HTTPS. Introduce un origen sin ruta por línea, hasta diez. Las nuevas credenciales de presentación usarán la lista actual.",
  "account.embed.allowedOrigins": "Orígenes HTTPS permitidos",
  "account.embed.save": "Guardar orígenes de inserción",
  "account.embed.ownerOnly": "Solo un propietario puede cambiar los orígenes de inserción.",
  "account.subscription.eyebrow": "Suscripción",
  "account.subscription.plan": "Plan {plan}",
  "account.subscription.loading": "Cargando el plan…",
  "account.subscription.description":
    "La facturación alojada está desactivada en implementaciones comunitarias. Los clientes Pro alojados gestionan pagos y cancelaciones en el portal seguro.",
  "account.subscription.participants": "Hasta {count} participantes en directo",
  "account.subscription.unlimitedPublished": "Conjuntos de comprobación publicados ilimitados",
  "account.subscription.published": "{count} conjuntos de comprobación publicados",
  "account.subscription.retention": "Conservación de informes durante {count} días",
  "account.subscription.csvAvailable": "Exportación CSV disponible",
  "account.subscription.csvUnavailable": "Exportación CSV no disponible",
  "account.subscription.csvUnavailablePlanLimit":
    "El plan de este espacio de trabajo no incluye la exportación CSV.",
  "account.subscription.csvUnavailableOperatorPolicy":
    "La política de funciones de este despliegue desactiva la exportación CSV para este espacio de trabajo.",
  "account.subscription.openingPortal": "Abriendo el portal…",
  "account.subscription.manageBilling": "Gestionar facturación",
  "account.subscription.comparePlans": "Comparar planes",
  "account.subscription.billingUnavailable":
    "La gestión de la facturación no está disponible para esta cuenta.",
  "account.members.eyebrow": "Colaboración",
  "account.members.title": "Miembros del espacio de trabajo",
  "account.members.description":
    "Los editores pueden crear, presentar y consultar informes. Los lectores tienen acceso de solo lectura. Los copresentadores en directo usan credenciales de Round separadas y revocables.",
  "account.members.email": "Correo electrónico",
  "account.members.role": "Rol",
  "account.members.action": "Acción",
  "account.members.sending": "Enviando…",
  "account.members.invite": "Invitar a un miembro",
  "account.members.localInvitationLink": "Enlace de invitación local",
  "account.members.openInvitation": "Abrir invitación",
  "account.members.tableLabel": "Miembros del espacio de trabajo",
  "account.members.roleFor": "Rol de {email}",
  "account.members.remove": "Quitar",
  "account.members.pendingInvitations": "Invitaciones pendientes",
  "account.members.expires": "Caduca el {date}",
  "account.members.revoke": "Revocar",
  "account.theme.eyebrow": "Marca de sesiones en directo",
  "account.theme.title": "Tema del espacio de trabajo",
  "account.theme.description":
    "En cada nueva sesión se copia un tema con contraste verificado para mantener coherentes las vistas del participante y del presentador durante todo el Round.",
  "account.theme.requiresPro":
    "Editar y aplicar un tema requiere Pro alojado. Las implementaciones comunitarias lo incluyen sin coste de licencia de aplicación.",
  "account.theme.defaultOrganizationName": "Mi organización",
  "account.theme.preview": "Vista previa del participante y presentador",
  "account.theme.organizationName": "Nombre de la organización",
  "account.theme.backgroundColour": "Color de fondo",
  "account.theme.actionColour": "Color de acción",
  "account.theme.contrastHelp":
    "Ambos colores deben mantener un contraste mínimo de 4,5:1 con texto blanco. Los cambios se aplican a sesiones creadas después de guardar, no a salas ya activas.",
  "account.theme.save": "Guardar tema",
  "account.theme.useOpenRound": "Usar el tema de Polling Pops",
  "account.export.eyebrow": "Datos portátiles",
  "account.export.title": "Exportar tu cuenta",
  "account.export.description":
    "Descarga tu perfil, espacio, versiones de conjuntos de comprobación, metadatos multimedia, sesiones en directo, informes, estado de facturación, consentimiento y auditorías como JSON UTF-8. Se excluyen los hashes de tokens secretos.",
  "account.export.preparing": "Preparando la exportación…",
  "account.export.download": "Descargar exportación de cuenta",
  "account.delete.eyebrow": "Acción permanente",
  "account.delete.title": "Eliminar tu cuenta",
  "account.delete.description":
    "Esto elimina los espacios que posees, conjuntos de comprobación, imágenes privadas, sesiones, respuestas, informes y estado en directo almacenado, revoca tus sesiones de acceso y anonimiza tu correo. No se puede deshacer.",
  "account.delete.confirm": "Escribe {confirmation} para confirmar",
  "account.delete.deleting": "Eliminando la cuenta…",
  "account.delete.action": "Eliminar cuenta",
  "account.legacy.dashboard": "Panel",
  "account.legacy.title": "Gestionar tu cuenta",
  "account.legacy.summary": "{email} · {segment} · plan {plan}",
  "account.legacy.loading": "Cargando la cuenta…",
  "account.segment.education": "Educación",
  "account.segment.workplace": "Empresa",
} satisfies AccountMessages;

export default messages;
