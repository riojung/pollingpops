import type { AccountMessages } from "./en-CA";

const messages = {
  "account.ai.title": "Creazione con l’IA",
  "account.ai.description":
    "Scegli quali strumenti di creazione con l’IA possono avviare nuove richieste in quest’area di lavoro.",
  "account.ai.sourceDrafting":
    "Creare bozze di Round, presentazioni e Recovery Pack da materiali di riferimento",
  "account.ai.roundBrief": "Genera piani e domande per i Round",
  "account.ai.roundSummary":
    "Prepara bozze di riepilogo a partire dai risultati approvati dei Round",
  "account.ai.presentationOutline": "Preparare la scaletta di una presentazione",
  "account.ai.presentationText": "Modificare il testo di una presentazione",
  "account.ai.presentationQuestions": "Preparare domande per una presentazione",
  "account.ai.available": "Disponibile",
  "account.ai.workspaceDisabled": "Disattivato in quest’area di lavoro.",
  "account.ai.providerUnavailable": "Nessun fornitore di IA approvato è disponibile.",
  "account.ai.operationUnavailable": "Il servizio di IA non offre attualmente questa operazione.",
  "account.ai.operatorPaused": "Messo in pausa dal gestore del servizio.",
  "account.ai.unavailable": "Non disponibile",
  "account.ai.saved": "Impostazione dell’IA salvata.",
  "account.ai.saveUnconfirmed":
    "Non è stato possibile confermare la modifica. Controlla l’impostazione attuale prima di riprovare.",
  "account.load.unavailable": "Le impostazioni dell’area di lavoro non sono disponibili",
  "account.section.loading": "Caricamento di questa sezione…",
  "account.section.unavailable": "Questa sezione non è disponibile.",
  "account.common.none": "Nessuna",
  "account.common.saving": "Salvataggio…",
  "account.confirm.removeMember": "Rimuovere questo membro dallo spazio di lavoro?",
  "account.confirm.unlinkIdentity": "Rimuovere questo metodo di accesso istituzionale?",
  "account.feedback.invitationSent": "Invito inviato a {email}.",
  "account.feedback.themeSaved": "Il tema del marchio è stato salvato per le nuove sessioni live.",
  "account.feedback.themeRemoved":
    "Il tema dello spazio di lavoro è stato rimosso. Le nuove sessioni useranno lo stile Polling Pops.",
  "account.feedback.embedSaved": "Le origini di incorporamento sicure sono state salvate.",
  "account.feedback.identityRemoved":
    "L’accesso istituzionale è stato rimosso. L’accesso via e-mail rimane disponibile.",
  "account.feedback.accountExportDownloaded": "L’esportazione del tuo account è stata scaricata.",
  "account.feedback.auditExportDownloaded":
    "L’esportazione di audit istituzionale con versione è stata scaricata.",
  "account.status.active": "Attivo",
  "account.status.pilot": "Pilota",
  "account.status.disabled": "Disattivato",
  "account.identity.guest": "Ospite",
  "account.identity.optional": "Facoltativa",
  "account.identity.institution": "Istituzione",
  "account.capability.oidc": "Accesso istituzionale",
  "account.capability.managedSso": "SSO gestito",
  "account.capability.scim": "Provisioning SCIM",
  "account.capability.lti": "Integrazione LTI",
  "account.capability.nrps": "Servizi elenco",
  "account.capability.ags": "Servizi voti",
  "account.capability.auditExports": "Esportazioni audit",
  "account.capability.residencyControls": "Controlli di residenza dei dati",
  "account.workspace.eyebrow": "Spazio di lavoro",
  "account.workspace.title": "Spazio di lavoro attivo",
  "account.workspace.roleDescription":
    "Il tuo ruolo è {role}. Contenuti, sessioni, report e fatturazione sono isolati nello spazio selezionato.",
  "account.workspace.homeRegion":
    "Regione principale: {region}. Gli spazi esistenti non vengono mai spostati automaticamente.",
  "account.workspace.field": "Spazio di lavoro",
  "account.institution.eyebrow": "Accesso istituzionale",
  "account.institution.title": "Criteri per identità e integrazioni",
  "account.institution.description":
    "La partecipazione anonima rimane predefinita. Identità istituzionale e servizi per elenchi e voti richiedono un contratto approvato e criteri concessi dall’operatore.",
  "account.institution.contract": "Contratto",
  "account.institution.participantIdentity": "Identità del partecipante",
  "account.institution.approvedCapabilities": "Funzionalità approvate",
  "account.institution.k12Mode": "Modalità istituzionale K–12",
  "account.institution.loading": "Caricamento dei criteri istituzionali…",
  "account.institution.linkGuidance":
    "Collega solo un’identità sotto il tuo controllo. Polling Pops usa emittente e soggetto istituzionali e non collega mai gli account confrontando gli indirizzi e-mail.",
  "account.institution.linked": "Collegata il {date}",
  "account.institution.unlink": "Scollega",
  "account.institution.openingSignIn": "Apertura dell’accesso istituzionale…",
  "account.institution.linkProvider": "Collega {provider}",
  "account.institution.signInUrl": "URL di accesso istituzionale",
  "account.institution.notEnabled":
    "L’accesso istituzionale non è attivo per questo spazio. I proprietari non possono attivare autonomamente controlli di identità soggetti a contratto.",
  "account.institution.ltiTitle": "Registrazioni LTI 1.3",
  "account.institution.ltiWorkspacePolicy":
    "La politica istituzionale di questo spazio non consente l’uso di LTI. Contatta il tuo operatore Polling Pops.",
  "account.institution.ltiDeploymentDisabled":
    "LTI è disattivato in questa distribuzione. Contatta il tuo operatore Polling Pops.",
  "account.institution.ltiRegistrationRequired":
    "LTI richiede una registrazione attiva di una piattaforma di apprendimento. Contatta il tuo operatore Polling Pops.",
  "account.institution.ltiEmpty":
    "LTI è approvato, ma non è registrata alcuna piattaforma. L’operatore Polling Pops deve aggiungere emittente LMS, client, distribuzione, JWKS e origini di ritorno.",
  "account.institution.auditTitle": "Esportazione audit istituzionale",
  "account.institution.auditDescription":
    "Scarica fino a 10.000 eventi amministrativi e di facilitazione ordinati con attore, richiesta, destinazione, data, ora e regione. Le esportazioni grandi sono contrassegnate chiaramente come troncate.",
  "account.institution.preparingAudit": "Preparazione dell’esportazione audit…",
  "account.institution.downloadAudit": "Scarica audit JSON",
  "account.embed.eyebrow": "Sicurezza della presentazione",
  "account.embed.title": "Origini di incorporamento sicure",
  "account.embed.description":
    "Le presentazioni incorporate sono di sola lettura e funzionano solo in queste origini HTTPS. Inserisci un’origine senza percorso per riga, fino a dieci. Le nuove credenziali di presentazione acquisiscono l’elenco corrente.",
  "account.embed.allowedOrigins": "Origini HTTPS consentite",
  "account.embed.save": "Salva origini di incorporamento",
  "account.embed.ownerOnly": "Solo un proprietario può modificare le origini di incorporamento.",
  "account.subscription.eyebrow": "Abbonamento",
  "account.subscription.plan": "Piano {plan}",
  "account.subscription.loading": "Caricamento del piano…",
  "account.subscription.description":
    "La fatturazione ospitata è disattivata nelle distribuzioni community. I clienti Pro ospitati gestiscono pagamenti e annullamento nel portale sicuro.",
  "account.subscription.participants": "Fino a {count} partecipanti live",
  "account.subscription.unlimitedPublished": "Set di verifica pubblicati illimitati",
  "account.subscription.published": "{count} set di verifica pubblicati",
  "account.subscription.retention": "Conservazione report per {count} giorni",
  "account.subscription.csvAvailable": "Esportazione CSV disponibile",
  "account.subscription.csvUnavailable": "Esportazione CSV non disponibile",
  "account.subscription.csvUnavailablePlanLimit":
    "Il piano di questo spazio di lavoro non include l’esportazione CSV.",
  "account.subscription.csvUnavailableOperatorPolicy":
    "I criteri sulle funzionalità di questa distribuzione disabilitano l’esportazione CSV per questo spazio di lavoro.",
  "account.subscription.openingPortal": "Apertura del portale…",
  "account.subscription.manageBilling": "Gestisci fatturazione",
  "account.subscription.comparePlans": "Confronta piani",
  "account.subscription.billingUnavailable":
    "La gestione della fatturazione non è disponibile per questo account.",
  "account.members.eyebrow": "Collaborazione",
  "account.members.title": "Membri dello spazio di lavoro",
  "account.members.description":
    "Gli editor possono creare, presentare e consultare i report. I visualizzatori hanno accesso di sola lettura. I cohost live usano credenziali Round separate e revocabili.",
  "account.members.email": "Indirizzo e-mail",
  "account.members.role": "Ruolo",
  "account.members.action": "Azione",
  "account.members.sending": "Invio…",
  "account.members.invite": "Invita membro",
  "account.members.localInvitationLink": "Link di invito locale",
  "account.members.openInvitation": "Apri invito",
  "account.members.tableLabel": "Membri dello spazio di lavoro",
  "account.members.roleFor": "Ruolo per {email}",
  "account.members.remove": "Rimuovi",
  "account.members.pendingInvitations": "Inviti in sospeso",
  "account.members.expires": "Scade il {date}",
  "account.members.revoke": "Revoca",
  "account.theme.eyebrow": "Marchio delle sessioni live",
  "account.theme.title": "Tema dello spazio di lavoro",
  "account.theme.description":
    "Un tema con contrasto verificato viene copiato in ogni nuova sessione per mantenere coerenti le viste di partecipante e presentatore durante il Round.",
  "account.theme.requiresPro":
    "Modificare e applicare un tema richiede Pro ospitato. Le distribuzioni community lo includono senza costo di licenza dell’applicazione.",
  "account.theme.defaultOrganizationName": "La mia organizzazione",
  "account.theme.preview": "Anteprima partecipante e presentatore",
  "account.theme.organizationName": "Nome organizzazione",
  "account.theme.backgroundColour": "Colore sfondo",
  "account.theme.actionColour": "Colore azione",
  "account.theme.contrastHelp":
    "Entrambi i colori devono mantenere un contrasto di almeno 4,5:1 con il testo bianco. Le modifiche valgono per le sessioni create dopo il salvataggio, non per le sale già attive.",
  "account.theme.save": "Salva tema",
  "account.theme.useOpenRound": "Usa tema Polling Pops",
  "account.export.eyebrow": "Dati portabili",
  "account.export.title": "Esporta il tuo account",
  "account.export.description":
    "Scarica profilo, spazio di lavoro, versioni dei set di verifica, metadati multimediali, dati delle sessioni live, report, fatturazione, consensi e audit come JSON UTF-8. Gli hash dei token segreti sono esclusi.",
  "account.export.preparing": "Preparazione esportazione…",
  "account.export.download": "Scarica esportazione account",
  "account.delete.eyebrow": "Azione permanente",
  "account.delete.title": "Elimina il tuo account",
  "account.delete.description":
    "Questa azione rimuove gli spazi posseduti, i set di verifica, le immagini private, le sessioni, le risposte, i report e lo stato live nella cache, revoca le sessioni di accesso e rende anonima la tua e-mail. Non può essere annullata.",
  "account.delete.confirm": "Digita {confirmation} per confermare",
  "account.delete.deleting": "Eliminazione account…",
  "account.delete.action": "Elimina account",
  "account.legacy.dashboard": "Dashboard",
  "account.legacy.title": "Gestisci il tuo account",
  "account.legacy.summary": "{email} · {segment} · piano {plan}",
  "account.legacy.loading": "Caricamento account…",
  "account.segment.education": "Istruzione",
  "account.segment.workplace": "Aziendale",
} satisfies AccountMessages;

export default messages;
