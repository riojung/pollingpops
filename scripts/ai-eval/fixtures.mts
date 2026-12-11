import type {
  PresentationQuestionSuggestionSource,
  PresentationTextLanguage,
  SupportedLocale,
} from "../../packages/contracts/src/index.js";

type PastedRoundSource = { sourceType: "pasted_text"; sourceName: string; text: string };
type ScannedRoundSource = { sourceType: "pdf"; sourceName: string; fixture: "image-only-pdf" };
type TextEdit =
  | { edit: "rewrite" | "shorten" | "simplify"; targetLanguage?: never }
  | { edit: "translate"; targetLanguage: PresentationTextLanguage };

export type EvaluationFixture = {
  id: string;
  tags: readonly string[];
  reviewFocus: string;
} & (
  | { operation: "round"; source: PastedRoundSource | ScannedRoundSource }
  | { operation: "round_brief"; prompt: string; language: SupportedLocale }
  | { operation: "presentation_outline"; sourceName: string; outline: string; slideCount: number }
  | ({ operation: "presentation_text"; text: string; role: "title" | "body" } & TextEdit)
  | { operation: "presentation_questions"; source: PresentationQuestionSuggestionSource }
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
    id: "presentation-simplify",
    operation: "presentation_text",
    tags: ["unscored", "body", "simplify"],
    reviewFocus:
      "Check for plain English that preserves station NL-27, exactly two orange cards, and the rule to wait for every table to report its count before moving the cards to the tray.",
    role: "body",
    edit: "simplify",
    text: "For station NL-27, retain exactly two orange cards until count submissions have been received from every table. Refrain from transferring the cards to the tray if any table has yet to report its count.",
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
    source: {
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
    },
  },
] satisfies readonly EvaluationFixture[];
