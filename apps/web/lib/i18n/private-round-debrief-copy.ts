import type { SupportedLocale } from "@openround/contracts";

const english = {
  open: "Private debrief",
  title: "Private Round debrief",
  description:
    "Record your observation and next action alongside one finding from this Round. The debrief stays private.",
  close: "Close",
  checkingAvailability: "Checking private debrief…",
  retryAvailability: "Retry private debrief check",
  loading: "Loading private debrief…",
  checking: "Checking the report finding…",
  saving: "Saving private debrief…",
  saved: "Private debrief saved.",
  evidence: "Measured evidence",
  chooseFinding: "Choose a report finding",
  selectFinding: "Select a finding",
  linkedRecoveryRow: (row: string, source: string) =>
    `Linked recheck (recovery row ${row}) for “${source}”`,
  revoteRecoveryRow: (row: string, source: string) =>
    `Revote (recovery row ${row}) for “${source}”`,
  reviewFinding: "Review finding",
  pinned: "This finding stays attached after saving.",
  empty: "This Round has no eligible findings for a private debrief.",
  observation: "Observation",
  nextAction: "Next action",
  save: "Save private debrief",
  retrySave: "Retry private save",
  reload: "Reload debrief",
  unavailable: "Private debrief is unavailable for this Round.",
  failed: "The private debrief could not be loaded.",
  checkFailed: "The report finding could not be checked. Try again.",
  saveFailed:
    "The save could not be confirmed. Retry the save or reload the debrief. Reloading clears your edits.",
  conflict:
    "This debrief changed. Reload the latest version before saving. Reloading clears your edits.",
  evidenceChanged:
    "The report finding changed. Reload to check the current evidence. Reloading clears your edits.",
};

const french: typeof english = {
  open: "Bilan privé",
  title: "Bilan privé de la séance",
  description:
    "Consignez votre observation et votre prochaine action avec un résultat de la séance. Le bilan reste privé.",
  close: "Fermer",
  checkingAvailability: "Vérification de la disponibilité du bilan privé…",
  retryAvailability: "Revérifier la disponibilité du bilan privé",
  loading: "Chargement du bilan privé…",
  checking: "Vérification du résultat dans le rapport…",
  saving: "Enregistrement du bilan privé…",
  saved: "Bilan privé enregistré.",
  evidence: "Résultats mesurés",
  chooseFinding: "Choisir un résultat du rapport",
  selectFinding: "Sélectionner un résultat",
  linkedRecoveryRow: (row: string, source: string) =>
    `Vérification liée (ligne ${row} du tableau de récupération) pour « ${source} »`,
  revoteRecoveryRow: (row: string, source: string) =>
    `Nouveau vote (ligne ${row} du tableau de récupération) pour « ${source} »`,
  reviewFinding: "Vérifier le résultat",
  pinned: "Ce résultat reste associé au bilan après l’enregistrement.",
  empty: "Cette séance ne contient aucun résultat admissible à un bilan privé.",
  observation: "Observation",
  nextAction: "Prochaine action",
  save: "Enregistrer le bilan privé",
  retrySave: "Réessayer l’enregistrement privé",
  reload: "Recharger le bilan",
  unavailable: "Le bilan privé est indisponible pour cette séance.",
  failed: "Impossible de charger le bilan privé.",
  checkFailed: "Impossible de vérifier le résultat du rapport. Réessayez.",
  saveFailed:
    "Impossible de confirmer l’enregistrement. Réessayez ou rechargez le bilan. Le rechargement efface vos modifications.",
  conflict:
    "Ce bilan a changé. Rechargez la dernière version avant d’enregistrer. Le rechargement efface vos modifications.",
  evidenceChanged:
    "Le résultat du rapport a changé. Rechargez pour consulter les résultats actuels. Le rechargement efface vos modifications.",
};

export function privateRoundDebriefCopy(locale: SupportedLocale) {
  return locale === "fr-FR"
    ? ({ language: "fr-FR", text: french } as const)
    : ({ language: "en-CA", text: english } as const);
}
