import type { SupportedLocale } from "@openround/contracts";
import type { RoundReviewEvidence } from "../round-private-review";
import { formatNumber } from "./format";

const english = {
  open: "Review private summary",
  title: "Private Round summary",
  description:
    "Review a draft based on verified evidence from this Round. The review stays private.",
  close: "Close",
  loading: "Loading private review…",
  checkingEvidence: "Checking selected evidence…",
  checkingCitation: "Checking the report source…",
  savingDraft: "Saving private draft…",
  generatingDraft: "Generating private draft…",
  saving: "Saving private review…",
  unavailable: "Private review is unavailable for this Round.",
  storageUnavailable: "Private review is temporarily unavailable. Try again later.",
  expired: "The evidence for this review has expired.",
  conflict: "This review changed. Reload it to see the latest version.",
  evidenceChanged: "The evidence changed. Reload to review the current report.",
  invalidEvidence:
    "The selected evidence could not be verified. Check your selection and try again.",
  invalidReview: "These changes could not be saved. Check the evidence and which rows are visible.",
  failed: "The private review could not be loaded.",
  citationFailed: "The report source could not be verified. Try again.",
  saveFailed: "The change could not be confirmed. Try again.",
  generationUnavailable:
    "Private draft generation is temporarily unavailable. Try again later or save a draft manually.",
  generationInProgress:
    "Private draft generation is already in progress. Try again shortly or save a draft manually.",
  generationDraftAlreadySaved:
    "A draft was saved for this selection. Choose Generate private draft again to review it.",
  generationFailed: "The private draft could not be generated. Try again or save a draft manually.",
  generationRateLimited: "Too many requests. Wait before trying again, or save a draft manually.",
  generationBudgetExhausted:
    "The workspace has reached its monthly AI budget. You can still save a draft manually.",
  reload: "Reload review",
  selectEvidence: "Choose evidence for a draft",
  chooseHelp: "Choose up to {limit} rows. You’ll confirm the exact counts before saving.",
  selectedCount: "{count} of {limit} evidence rows selected",
  noEvidence: "This Round has no eligible evidence for a private draft.",
  initialRequires: "Select every assessed question to include the Round’s initial accuracy.",
  checkSelection: "Review selected evidence",
  confirmEvidence: "Confirm the evidence",
  confirmEvidenceHelp:
    "Saving manually uses the first {count} rows as observations. All selected rows are available as sources for corrections.",
  generateDraftHelp:
    "Generating a draft approves this selection. The approved AI provider uses only the aggregate counts listed above.",
  editSelection: "Change selection",
  saveDraft: "Approve evidence and save draft",
  generateDraft: "Generate private draft",
  observations: "Observations",
  nextSteps: "Next steps",
  noNextSteps: "This draft has no next steps.",
  editHelp:
    "Choose another approved source to correct a row, or hide a row to leave it out of the approval.",
  hide: "Hide",
  show: "Show",
  hideRow: "Hide {source}",
  showRow: "Show {source}",
  hidden: "Hidden",
  replacement: "Evidence source",
  replacementLabel: "Evidence source for {source}",
  citation: "View evidence",
  citationLabel: "View evidence for {source}",
  hideCitation: "Hide evidence",
  hideCitationLabel: "Hide evidence for {source}",
  citationSource: "Round report source",
  counts: "{numerator} of {denominator} ({percent})",
  initial: "Round initial accuracy",
  question: "Question {number}",
  linked: "Linked recheck {number}",
  revote: "Revote {number}",
  rounded: "{percent}, rounded",
  initialObservation:
    "{numerator} of {denominator} scored initial responses across the Round were correct ({percent}).",
  questionObservation:
    "{numerator} of {denominator} responses to question {number} were correct ({percent}).",
  linkedObservation:
    "{numerator} of the {denominator} participants who answered the original question incorrectly and also answered the linked recheck were correct on the recheck ({percent}).",
  revoteObservation:
    "{numerator} of the {denominator} participants who answered the original question incorrectly and also answered the revote were correct on the revote ({percent}).",
  initialStep: "Review the initial accuracy results and consider which concept to check again.",
  questionStep:
    "Review the results for question {number} and consider checking the same concept again.",
  linkedStep: "Review the linked recheck results and consider checking the same concept again.",
  revoteStep: "Review the revote results and consider checking the same concept again.",
  linkRequired: "Show an observation with this evidence to show this next step.",
  showObservation: "Keep at least one observation visible to approve this summary.",
  save: "Save changes",
  saved: "Review changes saved.",
  approve: "Approve private summary",
  confirmApproval: "Confirm private approval",
  confirmHelp: "Approval locks this review. Only the visible rows are included.",
  cancelApproval: "Keep editing",
  approved: "This summary was approved for private review.",
} as const;

export type RoundPrivateReviewCopyKey = keyof typeof english;
type Copy = Record<RoundPrivateReviewCopyKey, string>;

const french: Copy = {
  open: "Examiner le résumé privé",
  title: "Résumé privé de la séance",
  description:
    "Examinez un brouillon fondé sur les résultats vérifiés de cette séance. L’examen reste privé.",
  close: "Fermer",
  loading: "Chargement de l’examen privé…",
  checkingEvidence: "Vérification des éléments sélectionnés…",
  checkingCitation: "Vérification de la source du rapport…",
  savingDraft: "Enregistrement du brouillon privé…",
  generatingDraft: "Génération du brouillon privé…",
  saving: "Enregistrement de l’examen privé…",
  unavailable: "L’examen privé est indisponible pour cette séance.",
  storageUnavailable: "L’examen privé est temporairement indisponible. Réessayez plus tard.",
  expired: "Les résultats de cet examen ont expiré.",
  conflict: "Cet examen a changé. Rechargez-le pour voir la dernière version.",
  evidenceChanged: "Les résultats ont changé. Rechargez l’examen pour consulter le rapport actuel.",
  invalidEvidence:
    "Impossible de vérifier les éléments sélectionnés. Vérifiez votre sélection et réessayez.",
  invalidReview:
    "Impossible d’enregistrer les modifications. Vérifiez les sources et les lignes visibles.",
  failed: "Impossible de charger l’examen privé.",
  citationFailed: "Impossible de vérifier la source du rapport. Réessayez.",
  saveFailed: "Impossible de confirmer la modification. Réessayez.",
  generationUnavailable:
    "La génération du brouillon privé est temporairement indisponible. Réessayez plus tard ou enregistrez un brouillon manuellement.",
  generationInProgress:
    "La génération du brouillon privé est déjà en cours. Réessayez dans un instant ou enregistrez un brouillon manuellement.",
  generationDraftAlreadySaved:
    "Un brouillon a été enregistré pour cette sélection. Choisissez de nouveau Générer un brouillon privé pour l’examiner.",
  generationFailed:
    "Impossible de générer le brouillon privé. Réessayez ou enregistrez un brouillon manuellement.",
  generationRateLimited:
    "Trop de demandes. Attendez avant de réessayer, ou enregistrez un brouillon manuellement.",
  generationBudgetExhausted:
    "L’espace de travail a atteint son budget mensuel d’IA. Vous pouvez toujours enregistrer un brouillon manuellement.",
  reload: "Recharger l’examen",
  selectEvidence: "Choisir les résultats du brouillon",
  chooseHelp:
    "Choisissez jusqu’à {limit} lignes. Vous confirmerez les chiffres exacts avant l’enregistrement.",
  selectedCount: "{count} lignes sélectionnées sur {limit}",
  noEvidence: "Cette séance ne contient aucun résultat admissible à un brouillon privé.",
  initialRequires:
    "Sélectionnez toutes les questions évaluées pour inclure les résultats initiaux de la séance.",
  checkSelection: "Examiner les résultats sélectionnés",
  confirmEvidence: "Confirmer les résultats",
  confirmEvidenceHelp:
    "L’enregistrement manuel utilise les {count} premières lignes comme observations. Toutes les lignes sélectionnées peuvent servir de sources lors des corrections.",
  generateDraftHelp:
    "La génération d’un brouillon approuve cette sélection. Le fournisseur d’IA approuvé utilise uniquement les chiffres agrégés ci-dessus.",
  editSelection: "Modifier la sélection",
  saveDraft: "Approuver les résultats et enregistrer le brouillon",
  generateDraft: "Générer un brouillon privé",
  observations: "Observations",
  nextSteps: "Prochaines étapes",
  noNextSteps: "Ce brouillon ne comporte aucune prochaine étape.",
  editHelp:
    "Choisissez une autre source approuvée pour corriger une ligne ou masquez-la pour l’exclure de l’approbation.",
  hide: "Masquer",
  show: "Afficher",
  hideRow: "Masquer {source}",
  showRow: "Afficher {source}",
  hidden: "Masqué",
  replacement: "Source des résultats",
  replacementLabel: "Source des résultats pour {source}",
  citation: "Voir les résultats",
  citationLabel: "Voir les résultats pour {source}",
  hideCitation: "Masquer les résultats",
  hideCitationLabel: "Masquer les résultats pour {source}",
  citationSource: "Source dans le rapport de la séance",
  counts: "{numerator} sur {denominator} ({percent})",
  initial: "Résultats initiaux de la séance",
  question: "Question {number}",
  linked: "Vérification liée {number}",
  revote: "Nouveau vote {number}",
  rounded: "{percent}, arrondi",
  initialObservation:
    "{numerator} réponses initiales évaluées sur {denominator} étaient correctes dans la séance ({percent}).",
  questionObservation:
    "{numerator} réponses sur {denominator} à la question {number} étaient correctes ({percent}).",
  linkedObservation:
    "{numerator} des {denominator} personnes ayant mal répondu à la question initiale et répondu à la vérification liée ont donné la bonne réponse à la vérification ({percent}).",
  revoteObservation:
    "{numerator} des {denominator} personnes ayant mal répondu à la question initiale et participé au nouveau vote ont donné la bonne réponse au nouveau vote ({percent}).",
  initialStep: "Examinez les résultats initiaux et déterminez quelle notion vérifier à nouveau.",
  questionStep:
    "Examinez les résultats de la question {number} et envisagez de vérifier à nouveau la même notion.",
  linkedStep:
    "Examinez les résultats de la vérification liée et envisagez de vérifier à nouveau la même notion.",
  revoteStep:
    "Examinez les résultats du nouveau vote et envisagez de vérifier à nouveau la même notion.",
  linkRequired:
    "Affichez une observation qui utilise cette source pour afficher cette prochaine étape.",
  showObservation: "Gardez au moins une observation visible pour approuver ce résumé.",
  save: "Enregistrer les modifications",
  saved: "Les modifications ont été enregistrées.",
  approve: "Approuver le résumé privé",
  confirmApproval: "Confirmer l’approbation privée",
  confirmHelp: "L’approbation verrouille cet examen. Seules les lignes visibles sont incluses.",
  cancelApproval: "Continuer la modification",
  approved: "Ce résumé a été approuvé pour l’examen privé.",
};

export function roundPrivateReviewCopy(locale: SupportedLocale) {
  const language: SupportedLocale = locale === "fr-FR" ? "fr-FR" : "en-CA";
  const messages = language === "fr-FR" ? french : english;
  return {
    language,
    text: (key: RoundPrivateReviewCopyKey, values: Record<string, string> = {}) =>
      messages[key].replace(
        /\{(\w+)\}/g,
        (placeholder, name: string) => values[name] ?? placeholder,
      ),
  };
}

type ReviewCopy = ReturnType<typeof roundPrivateReviewCopy>;

const evidenceLabels = {
  initial_accuracy: "initial",
  question_accuracy: "question",
  linked_recovery: "linked",
  revote_recovery: "revote",
} as const;

const observationLabels = {
  initial_accuracy: "initialObservation",
  question_accuracy: "questionObservation",
  linked_recovery: "linkedObservation",
  revote_recovery: "revoteObservation",
} as const;

export function evidenceNumber(copy: ReviewCopy, evidence: RoundReviewEvidence) {
  return formatNumber(copy.language, Number(evidence.id.split("-")[1]));
}

export function evidenceLabel(copy: ReviewCopy, evidence: RoundReviewEvidence) {
  return copy.text(evidenceLabels[evidence.kind], { number: evidenceNumber(copy, evidence) });
}

export function evidenceCountValues(copy: ReviewCopy, evidence: RoundReviewEvidence) {
  const { numerator, denominator, percent } = evidence;
  const rounded = (percent === 0 && numerator > 0) || (percent === 100 && numerator < denominator);
  const formattedPercent = formatNumber(copy.language, percent / 100, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  return {
    numerator: formatNumber(copy.language, numerator),
    denominator: formatNumber(copy.language, denominator),
    percent: rounded ? copy.text("rounded", { percent: formattedPercent }) : formattedPercent,
  };
}

export function measuredEvidence(copy: ReviewCopy, evidence: RoundReviewEvidence) {
  return copy.text(observationLabels[evidence.kind], {
    ...evidenceCountValues(copy, evidence),
    number: evidenceNumber(copy, evidence),
  });
}
