import type { AccountMessages } from "./en-CA";

const messages = {
  "account.ai.title": "Création avec l’IA",
  "account.ai.description":
    "Choisissez les outils de création avec l’IA qui peuvent lancer de nouvelles demandes dans cet espace de travail.",
  "account.ai.sourceDrafting":
    "Créer des brouillons de Rounds, de présentations et de Recovery Packs à partir de documents sources",
  "account.ai.roundBrief": "Générer des plans et des questions de Round",
  "account.ai.roundSummary": "Préparer des résumés à partir des résultats approuvés des séances",
  "account.ai.presentationOutline": "Préparer le plan d’une présentation",
  "account.ai.presentationText": "Modifier le texte d’une présentation",
  "account.ai.presentationQuestions": "Préparer des questions pour une présentation",
  "account.ai.available": "Disponible",
  "account.ai.workspaceDisabled": "Désactivé dans cet espace de travail.",
  "account.ai.providerUnavailable": "Aucun fournisseur d’IA approuvé n’est disponible.",
  "account.ai.operationUnavailable": "Le service d’IA ne propose pas cette opération actuellement.",
  "account.ai.operatorPaused": "Mis en pause par l’exploitant du service.",
  "account.ai.unavailable": "Indisponible",
  "account.ai.saved": "Paramètre d’IA enregistré.",
  "account.ai.saveUnconfirmed":
    "La modification n’a pas pu être confirmée. Vérifiez le paramètre actuel avant de réessayer.",
  "account.load.unavailable": "Les paramètres de l’espace de travail sont indisponibles",
  "account.section.loading": "Chargement de cette section…",
  "account.section.unavailable": "Cette section est indisponible.",
  "account.common.none": "Aucune",
  "account.common.saving": "Enregistrement…",
  "account.confirm.removeMember": "Retirer ce membre de l’espace de travail ?",
  "account.confirm.unlinkIdentity": "Supprimer ce mode de connexion institutionnel ?",
  "account.feedback.invitationSent": "Invitation envoyée à {email}.",
  "account.feedback.themeSaved":
    "Votre thème a été enregistré pour les nouvelles sessions en direct.",
  "account.feedback.themeRemoved":
    "Le thème a été supprimé. Les nouvelles sessions utiliseront le style Polling Pops.",
  "account.feedback.embedSaved": "Les origines sécurisées d’intégration ont été enregistrées.",
  "account.feedback.identityRemoved":
    "La connexion institutionnelle a été supprimée. La connexion par e-mail reste disponible.",
  "account.feedback.accountExportDownloaded": "L’exportation de votre compte a été téléchargée.",
  "account.feedback.auditExportDownloaded":
    "L’exportation d’audit institutionnel versionnée a été téléchargée.",
  "account.status.active": "Actif",
  "account.status.pilot": "Pilote",
  "account.status.disabled": "Désactivé",
  "account.identity.guest": "Invité",
  "account.identity.optional": "Facultative",
  "account.identity.institution": "Institution",
  "account.capability.oidc": "Connexion institutionnelle",
  "account.capability.managedSso": "SSO géré",
  "account.capability.scim": "Provisionnement SCIM",
  "account.capability.lti": "Intégration LTI",
  "account.capability.nrps": "Services de listes",
  "account.capability.ags": "Services de notes",
  "account.capability.auditExports": "Exportations d’audit",
  "account.capability.residencyControls": "Contrôles de résidence des données",
  "account.workspace.eyebrow": "Espace de travail",
  "account.workspace.title": "Espace de travail actif",
  "account.workspace.roleDescription":
    "Votre rôle est {role}. Le contenu, les sessions, les rapports et la facturation sont isolés dans l’espace sélectionné.",
  "account.workspace.homeRegion":
    "Région d’origine : {region}. Les espaces existants ne sont jamais déplacés automatiquement.",
  "account.workspace.field": "Espace de travail",
  "account.institution.eyebrow": "Accès institutionnel",
  "account.institution.title": "Politique d’identité et d’intégration",
  "account.institution.description":
    "La participation anonyme reste la règle. L’identité institutionnelle, les listes et les notes nécessitent un contrat approuvé et une politique accordée par l’opérateur.",
  "account.institution.contract": "Contrat",
  "account.institution.participantIdentity": "Identité des participants",
  "account.institution.approvedCapabilities": "Fonctionnalités approuvées",
  "account.institution.k12Mode": "Mode institutionnel primaire-secondaire",
  "account.institution.loading": "Chargement de la politique institutionnelle…",
  "account.institution.linkGuidance":
    "Associez uniquement une identité que vous contrôlez. Polling Pops utilise l’émetteur et le sujet institutionnels et ne relie jamais les comptes par correspondance d’adresse e-mail.",
  "account.institution.linked": "Associée le {date}",
  "account.institution.unlink": "Dissocier",
  "account.institution.openingSignIn": "Ouverture de la connexion institutionnelle…",
  "account.institution.linkProvider": "Associer {provider}",
  "account.institution.signInUrl": "URL de connexion institutionnelle",
  "account.institution.notEnabled":
    "La connexion institutionnelle n’est pas activée pour cet espace. Les propriétaires ne peuvent pas activer eux-mêmes les contrôles d’identité soumis à contrat.",
  "account.institution.ltiTitle": "Inscriptions LTI 1.3",
  "account.institution.ltiWorkspacePolicy":
    "La politique institutionnelle de cet espace ne permet pas d’utiliser LTI. Contactez votre opérateur Polling Pops.",
  "account.institution.ltiDeploymentDisabled":
    "LTI est désactivé sur ce déploiement. Contactez votre opérateur Polling Pops.",
  "account.institution.ltiRegistrationRequired":
    "LTI nécessite une inscription active d’une plateforme d’apprentissage. Contactez votre opérateur Polling Pops.",
  "account.institution.ltiEmpty":
    "LTI est approuvé, mais aucune plateforme n’est enregistrée. Votre opérateur Polling Pops doit ajouter l’émetteur LMS, le client, le déploiement, JWKS et les origines de retour.",
  "account.institution.auditTitle": "Exportation d’audit institutionnel",
  "account.institution.auditDescription":
    "Téléchargez jusqu’à 10 000 événements administratifs et d’animation ordonnés avec l’acteur, la requête, la cible, l’horodatage et la région. Les grandes exportations sont clairement signalées comme tronquées.",
  "account.institution.preparingAudit": "Préparation de l’exportation d’audit…",
  "account.institution.downloadAudit": "Télécharger l’audit JSON",
  "account.embed.eyebrow": "Sécurité des présentations",
  "account.embed.title": "Origines d’intégration sécurisées",
  "account.embed.description":
    "Les présentations intégrées sont en lecture seule et fonctionnent uniquement dans ces origines HTTPS. Saisissez une origine sans chemin par ligne, dix au maximum. Les nouveaux identifiants de présentation utilisent la liste actuelle.",
  "account.embed.allowedOrigins": "Origines HTTPS autorisées",
  "account.embed.save": "Enregistrer les origines",
  "account.embed.ownerOnly": "Seul un propriétaire peut modifier les origines d’intégration.",
  "account.subscription.eyebrow": "Abonnement",
  "account.subscription.plan": "Forfait {plan}",
  "account.subscription.loading": "Chargement du forfait…",
  "account.subscription.description":
    "La facturation hébergée est désactivée dans les déploiements communautaires. Les clients Pro hébergés gèrent le paiement et la résiliation dans le portail sécurisé.",
  "account.subscription.participants": "Jusqu’à {count} participants en direct",
  "account.subscription.unlimitedPublished": "Jeux de vérification publiés illimités",
  "account.subscription.published": "{count} jeux de vérification publiés",
  "account.subscription.retention": "Conservation des rapports pendant {count} jours",
  "account.subscription.csvAvailable": "Export CSV disponible",
  "account.subscription.csvUnavailable": "Export CSV indisponible",
  "account.subscription.csvUnavailablePlanLimit":
    "Le forfait de cet espace de travail n’inclut pas l’export CSV.",
  "account.subscription.csvUnavailableOperatorPolicy":
    "La politique de ce déploiement désactive l’export CSV pour cet espace de travail.",
  "account.subscription.openingPortal": "Ouverture du portail…",
  "account.subscription.manageBilling": "Gérer la facturation",
  "account.subscription.comparePlans": "Comparer les forfaits",
  "account.subscription.billingUnavailable":
    "La gestion de la facturation est indisponible pour ce compte.",
  "account.members.eyebrow": "Collaboration",
  "account.members.title": "Membres de l’espace de travail",
  "account.members.description":
    "Les éditeurs peuvent créer, animer et consulter les rapports. Les lecteurs disposent d’un accès en lecture seule. Les coanimateurs en direct utilisent des identifiants de Round distincts et révocables.",
  "account.members.email": "Adresse e-mail",
  "account.members.role": "Rôle",
  "account.members.action": "Action",
  "account.members.sending": "Envoi…",
  "account.members.invite": "Inviter un membre",
  "account.members.localInvitationLink": "Lien d’invitation local",
  "account.members.openInvitation": "Ouvrir l’invitation",
  "account.members.tableLabel": "Membres de l’espace de travail",
  "account.members.roleFor": "Rôle de {email}",
  "account.members.remove": "Retirer",
  "account.members.pendingInvitations": "Invitations en attente",
  "account.members.expires": "Expire le {date}",
  "account.members.revoke": "Révoquer",
  "account.theme.eyebrow": "Marque des sessions en direct",
  "account.theme.title": "Thème de l’espace de travail",
  "account.theme.description":
    "Un thème dont le contraste est vérifié est copié dans chaque nouvelle session afin que les vues participant et présentateur restent cohérentes pendant le Round.",
  "account.theme.requiresPro":
    "La modification et l’application d’un thème nécessitent l’offre Pro hébergée. Les déploiements communautaires l’incluent sans frais de licence d’application.",
  "account.theme.defaultOrganizationName": "Mon organisation",
  "account.theme.preview": "Aperçu participant et présentateur",
  "account.theme.organizationName": "Nom de l’organisation",
  "account.theme.backgroundColour": "Couleur d’arrière-plan",
  "account.theme.actionColour": "Couleur d’action",
  "account.theme.contrastHelp":
    "Les deux couleurs doivent conserver un contraste d’au moins 4,5:1 avec le texte blanc. Les modifications s’appliquent aux sessions créées après l’enregistrement, pas aux salles déjà actives.",
  "account.theme.save": "Enregistrer le thème",
  "account.theme.useOpenRound": "Utiliser le thème Polling Pops",
  "account.export.eyebrow": "Données portables",
  "account.export.title": "Exporter votre compte",
  "account.export.description":
    "Téléchargez votre profil, l’espace de travail, les versions des jeux de vérification, les métadonnées des médias, les sessions en direct, les rapports, la facturation, le consentement et les audits au format JSON UTF-8. Les empreintes de jetons secrets sont exclues.",
  "account.export.preparing": "Préparation de l’exportation…",
  "account.export.download": "Télécharger l’exportation du compte",
  "account.delete.eyebrow": "Action définitive",
  "account.delete.title": "Supprimer votre compte",
  "account.delete.description":
    "Cette action supprime les espaces détenus, les jeux de vérification, les images privées, les sessions, les réponses, les rapports et l’état en direct en cache, révoque vos sessions de connexion et anonymise votre e-mail. Elle est irréversible.",
  "account.delete.confirm": "Saisissez {confirmation} pour confirmer",
  "account.delete.deleting": "Suppression du compte…",
  "account.delete.action": "Supprimer le compte",
  "account.legacy.dashboard": "Tableau de bord",
  "account.legacy.title": "Gérer votre compte",
  "account.legacy.summary": "{email} · {segment} · forfait {plan}",
  "account.legacy.loading": "Chargement du compte…",
  "account.segment.education": "Éducation",
  "account.segment.workplace": "Professionnel",
} satisfies AccountMessages;

export default messages;
