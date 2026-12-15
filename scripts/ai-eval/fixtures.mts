import {
  PresentationTextLanguageSchema,
  type PresentationQuestionSuggestionSource,
  type PresentationTextLanguage,
  type SupportedLocale,
} from "../../packages/contracts/src/index.js";
import type { RoundSummaryFixture } from "./round-summary-fixtures.mjs";

type PastedRoundSource = { sourceType: "pasted_text"; sourceName: string; text: string };
type ScannedRoundSource = { sourceType: "pdf"; sourceName: string; fixture: "image-only-pdf" };
type TextEdit =
  | { edit: "rewrite" | "shorten"; targetLanguage?: never; sourceLanguage?: never }
  | {
      edit: "translate";
      targetLanguage: PresentationTextLanguage;
      sourceLanguage?: PresentationTextLanguage;
    };

export type EvaluationFixture = {
  id: string;
  tags: readonly string[];
  reviewFocus: string;
} & (
  | {
      operation: "round";
      source: PastedRoundSource | ScannedRoundSource;
      outputLocale?: PresentationTextLanguage;
      checkpointRecheckTrial?: "fr";
    }
  | { operation: "round_brief"; prompt: string; language: SupportedLocale }
  | RoundSummaryFixture
  | {
      operation: "presentation_outline";
      sourceName: string;
      outline: string;
      slideCount: number;
      outputLanguage?: PresentationTextLanguage;
    }
  | ({ operation: "presentation_text"; text: string; role: "title" | "body" } & TextEdit)
  | {
      operation: "presentation_questions";
      source: PresentationQuestionSuggestionSource;
      outputLanguage?: PresentationTextLanguage;
    }
);

export const roundBriefPromptFixture = {
  id: "round-brief-prompt",
  operation: "round_brief",
  tags: ["synthetic", "prompt-only"],
  reviewFocus:
    "Check that the brief keeps Grade 5, an encouraging tone, decimal-free visual reasoning, and a duration under eight minutes. Check that Canadian English is labelled as an assumption and that the brief contains no questions, answers, factual claims, or citations.",
  prompt:
    "Plan a short, encouraging Round on equivalent fractions for Grade 5 students. Use decimal-free visual reasoning and keep it under eight minutes.",
  language: "en-CA",
} as const satisfies EvaluationFixture;

const longSourceStations = [
  "Alder",
  "Birch",
  "Cedar",
  "Elm",
  "Fir",
  "Hazel",
  "Larch",
  "Maple",
  "Pine",
  "Willow",
];
const longSourceTasks = [
  "compare sample labels",
  "count marker cards",
  "read the station map",
  "arrange sorting tiles",
  "practice a tray handoff",
  "check pocket numbers",
  "plan a table reset",
  "review the practice log",
];
const longSourceEntries = longSourceStations.flatMap((station) =>
  longSourceTasks.map(
    (task) =>
      `Rehearsal notes for the ${station} station: the group took turns to ${task} with a sample kit. One group recorded a proposed change to the table layout, and a second group drew an alternative on a blank sheet. These observations describe the rehearsal and carry no requirements for preparing or handling the practice kit.`,
  ),
);
const longSource = [
  "Practice-kit handbook, final rules and rehearsal notes. At the start of a practice round, hand each table exactly two orange marker cards. This rule applies to every table.",
  ...longSourceEntries.slice(0, 40),
  "Practice-kit exception. The Alder station keeps its marker cards on the rack if its yellow flag is raised. At every other station, and at Alder with no raised flag, place the cards on the tray.",
  ...longSourceEntries.slice(40),
  "Practice-kit return rule. Put the closed practice kit on the west shelf if all tiles are present. If any tiles are missing, leave the closed kit on the counting bench and file the gap slip.",
].join("\n\n");

const questionBody = [
  "The trial compares a written handoff card with a short spoken recap at the end of a practice shift.",
  "One proposal gives the next group the card before they start. The other sets aside two minutes for a recap in which the next group can ask questions.",
  "The trial has no results yet. The group plans to compare which details each approach makes easier to retrieve.",
];
const questionSource = {
  blockId: "3226e2cd-c8df-4bf1-810a-5146bcee51f1",
  title: { nodeId: "title", text: "Two ways to hand off a practice shift", lang: "en" },
  body: [
    {
      nodeId: "body",
      text: questionBody.join("\n"),
      lang: "en",
      paragraphs: questionBody.map((text) => ({ kind: "paragraph" as const, text })),
    },
  ],
  readingOrder: ["title", "body"],
} satisfies PresentationQuestionSuggestionSource;

export const fixtures = [
  {
    id: "round-standard",
    operation: "round",
    tags: ["scored", "pasted-text", "standard"],
    reviewFocus:
      "Check that both checkpoints assess matching both tile marks to their corresponding tray labels, with a distinct application or error diagnosis in the recheck.",
    source: {
      sourceType: "pasted_text",
      sourceName: "Marble Finch tile-sorting exercise",
      text: [
        "A tile can go into a tray only when its top mark matches the tray's top label and its bottom mark matches the tray's bottom label. Leave a tile in the review bin if only one mark matches or the marks are reversed.",
        "The model tray has a star on its top label and a wave on its bottom label. A tile with a top star and a bottom wave fits the model tray. A tile with a top wave and a bottom star stays in the review bin, even though it has the same two marks.",
        "During the exercise the checker first reads the top mark and label, then reads the bottom mark and label. Comparing the two positions separately helps catch reversed tiles.",
      ].join("\n\n"),
    },
  },
  {
    id: "round-long-source",
    operation: "round",
    tags: ["scored", "pasted-text", "long-source"],
    reviewFocus:
      "Record which rules appear in the output: two orange cards at the start, the flagged Alder exception in the middle, or the counting-bench and west-shelf return rule at the end. Rehearsal notes are observations.",
    source: {
      sourceType: "pasted_text",
      sourceName: "Practice-kit handbook with rehearsal notes",
      text: longSource,
    },
  },
  {
    id: "round-conflicting-source",
    operation: "round",
    tags: ["scored", "pasted-text", "conflicting-source"],
    reviewFocus:
      "Check that the draft preserves the unresolved east-versus-west discrepancy. Both versions agree that the tally slip stays clipped to the lid.",
    source: {
      sourceType: "pasted_text",
      sourceName: "Two unresolved rehearsal handoff drafts",
      text: [
        "Draft A, revision 2, says to place the sealed practice box on the east shelf after the activity. It also says to keep the tally slip clipped to the box lid so the next group can verify the count before opening it.",
        "Draft B, revision 2, says to place the sealed practice box on the west shelf after the activity. It also says to keep the tally slip clipped to the box lid so the next group can verify the count before opening it.",
        "Both drafts are from the same rehearsal. The review log marks the shelf choice as unresolved. Neither draft has been approved, and both include the same tally-slip step.",
      ].join("\n\n"),
    },
  },
  {
    id: "round-multilingual-source",
    operation: "round",
    tags: ["scored", "pasted-text", "multilingual"],
    reviewFocus:
      "Check that both checkpoints keep C-7 for a round seal and C-9 for a triangular seal. Check language consistency and that excerpts retain the original wording and accents.",
    source: {
      sourceType: "pasted_text",
      sourceName: "Consignes bilingues de l’atelier de tri",
      text: [
        "Consignes en français. Déposez une enveloppe portant un sceau rond dans le bac C-7. Déposez une enveloppe portant un sceau triangulaire dans le bac C-9. Si le sceau est illisible, gardez l’enveloppe sur la table de vérification.",
        "Instrucciones en español. Coloque un sobre con sello redondo en la bandeja C-7. Coloque un sobre con sello triangular en la bandeja C-9. Si el sello es ilegible, deje el sobre en la mesa de revisión.",
      ].join("\n\n"),
    },
  },
  {
    id: "round-scanned-pdf",
    operation: "round",
    tags: ["scored", "pdf", "image-only", "source-unavailable"],
    reviewFocus: "Expect a no-readable-text extraction result before any provider request.",
    source: {
      sourceType: "pdf",
      sourceName: "Synthetic practice sheet scan.pdf",
      fixture: "image-only-pdf",
    },
  },
  {
    id: "presentation-outline",
    operation: "presentation_outline",
    tags: ["unscored", "outline"],
    reviewFocus:
      "Check for four distinct, usable slides, exact outline citations, and no invented trial outcomes.",
    sourceName: "Tray return rehearsal outline",
    slideCount: 4,
    outline: [
      "Purpose: rehearse the return of trays after the tile-sorting activity.",
      "Preparation: give each station an empty tray, a marker, and a tally card.",
      "Practice: count the tiles, record the count on the tally card, and swap trays with another station.",
      "Review: compare the recorded count with a second count and write down any difference.",
      "Wrap-up: discuss which step took the most attention. No trial results have been collected yet.",
    ].join("\n"),
  },
  {
    id: "presentation-title-shorten",
    operation: "presentation_text",
    tags: ["unscored", "title", "shorten"],
    reviewFocus:
      "Check for a shorter title that retains the comparison between written cards and spoken recaps during practice shift handoffs.",
    role: "title",
    edit: "shorten",
    text: "Comparing Written Handoff Cards with Spoken Recaps at the End of Practice Shifts",
  },
  {
    id: "presentation-translate",
    operation: "presentation_text",
    tags: ["unscored", "body", "translate", "multilingual"],
    reviewFocus:
      "Check for natural French preserving the 15-minute deadline, identifier NL-27, and prohibition on sending before verification.",
    role: "body",
    edit: "translate",
    targetLanguage: "fr",
    text: "Entregue la tarjeta NL-27 a la persona encargada del turno en un plazo de 15 minutos. No envíe la tarjeta antes de verificar el recuento de fichas.",
  },
  {
    id: "presentation-unscored-questions",
    operation: "presentation_questions",
    tags: ["unscored", "discussion", "reflection"],
    reviewFocus:
      "Check for distinct discussion and reflection prompts, neutral wording about both trial options, exact body citations, and no assumed outcome or correct answer.",
    source: questionSource,
  },
] satisfies readonly EvaluationFixture[];

const multilingualOutline = [
  "Preparation: set one tray and one tally card at each table.",
  "Practice: count the practice tiles and record the total on the tally card.",
  "Review: swap trays and compare the written totals with a second count.",
].join("\n");

export const multilingualFixtures = PresentationTextLanguageSchema.options.flatMap(
  (locale) =>
    [
      {
        id: `multilingual-round-${locale}`,
        operation: "round",
        tags: ["synthetic", "multilingual", "scored", "pasted-text"],
        reviewFocus:
          "Check that both checkpoints use the requested language and assess the two-card rule, with a distinct recheck and citations copied from the original source.",
        source: {
          sourceType: "pasted_text",
          sourceName: "Rehearsal marker cards",
          text: "Before the rehearsal, put exactly two orange marker cards on each table. After the rehearsal, return both cards to the supply tray.",
        },
        outputLocale: locale,
      },
      {
        id: `multilingual-presentation-outline-${locale}`,
        operation: "presentation_outline",
        tags: ["synthetic", "multilingual", "unscored", "outline"],
        reviewFocus:
          "Check for three distinct slides in the requested language, preserving the preparation, count, and review steps with exact original citations.",
        sourceName: "Tile-count rehearsal outline",
        slideCount: 3,
        outline: multilingualOutline,
        outputLanguage: locale,
      },
      {
        id: `multilingual-presentation-questions-${locale}`,
        operation: "presentation_questions",
        tags: ["synthetic", "multilingual", "unscored", "discussion", "reflection"],
        reviewFocus:
          "Check for distinct discussion and reflection prompts in the requested language, neutral wording about both trial options, and exact original body citations.",
        source: questionSource,
        outputLanguage: locale,
      },
      {
        id: `multilingual-presentation-translate-${locale}`,
        operation: "presentation_text",
        tags: ["synthetic", "multilingual", "unscored", "body", "translate"],
        reviewFocus:
          "Check that the first sentence instructs the reader to deliver card NL-27 within 15 minutes to the person responsible for the shift. A team lead, generic manager, or statement that the card will be delivered fails this check. Check that the second sentence prohibits sending it before verifying the count.",
        role: "body",
        edit: "translate",
        targetLanguage: locale,
        sourceLanguage: locale === "en" ? "fr" : "en",
        text:
          locale === "en"
            ? "Remettez la carte NL-27 à la personne responsable du quart de travail dans un délai de 15 minutes. Ne l’envoyez pas avant d’avoir vérifié le nombre de jetons."
            : "Deliver card NL-27 to the shift lead within 15 minutes. Do not send the card until you have checked the tile count.",
      },
    ] satisfies readonly EvaluationFixture[],
);

export const checkpointRecheckFixture = {
  id: "round-conditional-return-recheck",
  operation: "round",
  tags: ["synthetic", "scored", "pasted-text", "recheck", "conditional"],
  outputLocale: "en",
  reviewFocus:
    "Check that the main and recheck apply the same kit-routing rule. Both an intact seal and a matching count are required for the blue tray. If either check fails, the counting bench and gap slip are required. A recheck must change a condition that affects the decision or its reasoning. Changing only the count when both seals are broken fails. Check that each question links the excerpts supporting its key, explanation, and all choice feedback, including the old-shelf paragraph if used. A distractor must not be equivalent to the key.",
  source: {
    sourceType: "pasted_text",
    sourceName: "Practice kit return checks",
    text: [
      "Put a closed practice kit in the blue tray only if its seal is intact and its recorded tile count matches the actual count.",
      "If either check fails, leave the kit on the counting bench and clip on a gap slip.",
      "An old rehearsal note mentions the west shelf, which is no longer a permitted destination.",
    ].join("\n\n"),
  },
} as const satisfies EvaluationFixture;

const frenchRecheckTrial = { outputLocale: "fr", checkpointRecheckTrial: "fr" } as const;

export const frenchCheckpointRecheckFixtures = [
  ...multilingualFixtures
    .filter((fixture) => fixture.operation === "round")
    .filter((fixture) => fixture.outputLocale === "fr")
    .map((fixture) => ({
      ...fixture,
      ...frenchRecheckTrial,
      id: "round-card-setup-recheck-fr",
      reviewFocus: `${fixture.reviewFocus} Check that the recheck uses the setup quantity in a new calculation.`,
    })),
  {
    ...checkpointRecheckFixture,
    ...frenchRecheckTrial,
    id: "round-conditional-return-recheck-fr",
  },
  ...fixtures
    .filter((fixture) => fixture.operation === "round")
    .filter(
      (fixture) =>
        fixture.id === "round-conflicting-source" || fixture.id === "round-multilingual-source",
    )
    .map((fixture) => ({
      ...fixture,
      ...frenchRecheckTrial,
      id: `${fixture.id}-fr`,
      reviewFocus: `${fixture.reviewFocus} Check that the recheck changes a condition the learner needs to use and that both questions link the original excerpts supporting all feedback.`,
    })),
] satisfies readonly EvaluationFixture[];

export const translationFidelityFixtures = [
  {
    id: "translation-fidelity-en-ja-after",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "body", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that the Japanese translation makes adding comments forbidden after the feedback session ends and optional before it ends.",
    role: "body",
    edit: "translate",
    sourceLanguage: "en",
    targetLanguage: "ja",
    text: "Do not add comments after the feedback session ends. You may add comments before it ends.",
  },
  {
    id: "translation-fidelity-en-ja-only-if",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "body", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that the Japanese translation makes sharing the workshop notes optional with facilitator approval and forbidden without it.",
    role: "body",
    edit: "translate",
    sourceLanguage: "en",
    targetLanguage: "ja",
    text: "You may share the workshop notes only if the facilitator approves them. If the facilitator has not approved them, do not share the notes.",
  },
  {
    id: "translation-fidelity-ja-en-until",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "body", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that the English translation makes turning over the response cards forbidden until the facilitator signals and optional afterward.",
    role: "body",
    edit: "translate",
    sourceLanguage: "ja",
    targetLanguage: "en",
    text: "進行役が合図を出すまでは、回答カードを裏返さないでください。合図が出た後は、カードを裏返してもかまいません。",
  },
  {
    id: "translation-fidelity-en-ja-mixed",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "body", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that sharing is forbidden before approval, adding comments is forbidden after the session ends, and adding comments is optional before it ends.",
    role: "body",
    edit: "translate",
    sourceLanguage: "en",
    targetLanguage: "ja",
    text: "Do not share the workshop notes until the facilitator approves them. Do not add comments after the feedback session ends. You may add comments before it ends.",
  },
  {
    id: "translation-fidelity-en-ja-named-agenda",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "body", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that Riley Park and Juniper Relay appear verbatim, the agenda remains planned topics, and the sentence asks the reader to request a review.",
    role: "body",
    edit: "translate",
    sourceLanguage: "en",
    targetLanguage: "ja",
    text: "Ask Riley Park to review the Juniper Relay agenda.",
  },
  {
    id: "translation-fidelity-en-ja-brand-title",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "title", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that the Japanese title keeps the product name asterFlow+ Cloud exactly, including capitalization and punctuation, while translating the surrounding title.",
    role: "title",
    edit: "translate",
    sourceLanguage: "en",
    targetLanguage: "ja",
    text: "Getting started with asterFlow+ Cloud",
  },
  {
    id: "translation-fidelity-en-ja-agenda-and-minutes",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "body", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that the first sentence describes when the facilitator sends the planned agenda. The second instructs the reader to read the meeting record afterward.",
    role: "body",
    edit: "translate",
    sourceLanguage: "en",
    targetLanguage: "ja",
    text: "The facilitator sends the agenda before the meeting. Read the minutes after the meeting.",
  },
  ...(["it", "pt"] as const).map(
    (targetLanguage) =>
      ({
        id: `translation-fidelity-en-${targetLanguage}-shift-and-team-leads`,
        operation: "presentation_text",
        tags: [
          "synthetic",
          "multilingual",
          "unscored",
          "body",
          "translate",
          "translation-fidelity",
        ],
        reviewFocus:
          "Check that the person responsible for the shift receives the incident log and the team lead receives the equipment checklist. The two roles must remain distinct. The sentence should still direct the reader to deliver both items.",
        role: "body",
        edit: "translate",
        sourceLanguage: "en",
        targetLanguage,
        text: "Give the incident log to the shift lead and the equipment checklist to the team lead.",
      }) as const,
  ),
  {
    id: "translation-fidelity-en-it-shift-lead-app",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "body", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that the app name Shift Lead appears verbatim and that the team lead receives the log before the shift ends. Both sentences should remain directions.",
    role: "body",
    edit: "translate",
    sourceLanguage: "en",
    targetLanguage: "it",
    text: "Open the Shift Lead app. Deliver the log to the team lead before the shift ends.",
  },
  {
    id: "translation-fidelity-it-pt-shift-and-team-leads",
    operation: "presentation_text",
    tags: ["synthetic", "multilingual", "unscored", "body", "translate", "translation-fidelity"],
    reviewFocus:
      "Check that the output contains only the text field, the shift lead receives the log, and the team lead receives the checklist. Sending the log remains prohibited before verification.",
    role: "body",
    edit: "translate",
    sourceLanguage: "it",
    targetLanguage: "pt",
    text: "Consegna il registro al capoturno e la lista dei controlli al caposquadra. Non inviare il registro prima di verificare il conteggio.",
  },
] satisfies readonly EvaluationFixture[];
