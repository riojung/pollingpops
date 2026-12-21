import { z } from "zod";
import { AuthoringContentHashSchema } from "./authoring-ai";
import { SupportedLocaleSchema } from "./locales";
import { IdeaBoardCanvasSchema, type IdeaBoardCanvas } from "./idea-board-canvas";
export * from "./idea-board-canvas";

export const IDEA_BOARD_MAX_IDEAS = 200;
export const IDEA_BOARD_MAX_GUEST_IDEAS = 10;
export const IDEA_BOARD_MAX_GROUPS = 20;
export const IDEA_BOARD_MAX_RECEIPTS = 5_000;
export const IDEA_BOARD_MAX_ROUNDS = 20;
const roundNumber = z.number().int().min(1).max(IDEA_BOARD_MAX_ROUNDS);
const id = z.string().uuid();
const plain = (limit: number, minimum = 1) =>
  z
    .string()
    .normalize("NFC")
    .trim()
    .min(minimum)
    .max(limit)
    .refine(
      (value) =>
        !Array.from(value).some((character) => {
          const code = character.codePointAt(0)!;
          return code === 127 || (code < 32 && code !== 9 && code !== 10 && code !== 13);
        }),
      "Use plain text without control characters",
    );
export const IdeaBoardBodySchema = plain(1_000);
export const IdeaBoardAliasSchema = plain(40);
export const IDEA_BOARD_MAX_ATTACHMENTS = 3;
export const IDEA_BOARD_MAX_LINKS = 3;
export const IDEA_BOARD_MAX_SKETCH_ELEMENTS = 32;
export const IDEA_BOARD_MAX_SKETCH_BYTES = 16 * 1024;
export const IdeaBoardAttachmentSchema = z.object({ mediaId: id, alt: plain(300) }).strict();
export type IdeaBoardAttachment = z.infer<typeof IdeaBoardAttachmentSchema>;
export const IdeaBoardLinkSchema = z
  .object({
    url: z
      .string()
      .trim()
      .min(1)
      .max(2_048)
      .refine((value) => {
        if (
          Array.from(value).some((character) => {
            const code = character.codePointAt(0)!;
            return code <= 32 || code === 127;
          })
        )
          return false;
        try {
          const parsed = new URL(value);
          return (
            ["https:", "http:"].includes(parsed.protocol) &&
            Boolean(parsed.hostname) &&
            !parsed.username &&
            !parsed.password
          );
        } catch {
          return false;
        }
      }, "Use an HTTP or HTTPS link without credentials")
      .transform((value) => new URL(value).href)
      .pipe(z.string().max(2_048)),
    label: plain(160).optional(),
    imageMediaId: id.optional(),
  })
  .strict();
export type IdeaBoardLink = z.infer<typeof IdeaBoardLinkSchema>;
const sketchX = z.number().int().min(0).max(1_000);
const sketchY = z.number().int().min(0).max(600);
const sketchStyle = {
  id,
  color: z.enum(["ink", "blue", "green", "orange", "red", "purple"]),
  strokeWidth: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]),
};
const sketchBox = z
  .object({
    ...sketchStyle,
    x: sketchX,
    y: sketchY,
    width: z.number().int().min(1).max(1_000),
    height: z.number().int().min(1).max(600),
  })
  .strict();
const sketchLine = z
  .object({
    ...sketchStyle,
    x1: sketchX,
    y1: sketchY,
    x2: sketchX,
    y2: sketchY,
  })
  .strict();
export const IdeaBoardSketchElementSchema = z.discriminatedUnion("type", [
  sketchBox.extend({ type: z.literal("rect") }),
  sketchBox.extend({ type: z.literal("ellipse") }),
  sketchLine.extend({ type: z.literal("line") }),
  sketchLine.extend({ type: z.literal("arrow") }),
  z
    .object({
      ...sketchStyle,
      type: z.literal("text"),
      x: sketchX,
      y: sketchY,
      text: plain(300),
      fontSize: z.union([z.literal(16), z.literal(24), z.literal(32), z.literal(48)]),
    })
    .strict(),
  z
    .object({
      ...sketchStyle,
      type: z.literal("freehand"),
      points: z
        .array(z.tuple([sketchX, sketchY]))
        .min(2)
        .max(128),
    })
    .strict(),
]);
export type IdeaBoardSketchElement = z.infer<typeof IdeaBoardSketchElementSchema>;
export const IdeaBoardSketchSchema = z
  .object({
    schemaVersion: z.literal(1),
    width: z.literal(1_000),
    height: z.literal(600),
    elements: z.array(IdeaBoardSketchElementSchema).max(IDEA_BOARD_MAX_SKETCH_ELEMENTS),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.elements.map((element) => element.id)).size !== value.elements.length)
      context.addIssue({ code: "custom", message: "Use unique drawing element identifiers" });
    let points = 0;
    for (const element of value.elements) {
      if (
        (element.type === "rect" || element.type === "ellipse") &&
        (element.x + element.width > 1_000 || element.y + element.height > 600)
      )
        context.addIssue({ code: "custom", message: "Keep drawing shapes inside the canvas" });
      if (element.type === "freehand") points += element.points.length;
    }
    if (points > 1_024)
      context.addIssue({ code: "custom", message: "Use up to 1,024 drawing points" });
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > IDEA_BOARD_MAX_SKETCH_BYTES)
      context.addIssue({ code: "custom", message: "This drawing is too large" });
  });
export type IdeaBoardSketch = z.infer<typeof IdeaBoardSketchSchema>;
function validateLinkImages(
  value: {
    attachments?: Array<{ mediaId: string }>;
    links?: Array<{ imageMediaId?: string }>;
    sketch?: IdeaBoardSketch | null;
    canvas?: IdeaBoardCanvas;
  },
  context: z.RefinementCtx,
) {
  const images = new Set(value.attachments?.map((item) => item.mediaId));
  value.links?.forEach((link, index) => {
    if (link.imageMediaId && !images.has(link.imageMediaId))
      context.addIssue({
        code: "custom",
        path: ["links", index, "imageMediaId"],
        message: "Choose a link image from this idea's attachments",
      });
  });
  value.canvas?.objects.forEach((object, index) => {
    if (object.type === "image" && !images.has(object.mediaId))
      context.addIssue({
        code: "custom",
        path: ["canvas", "objects", index, "mediaId"],
        message: "Choose a canvas image from this idea's attachments",
      });
  });
  if (value.canvas && value.sketch?.elements.length)
    context.addIssue({
      code: "custom",
      path: ["canvas"],
      message: "Submit a canvas or a legacy drawing, not both",
    });
}
export const IdeaBoardRichContentSchema = z
  .object({
    attachments: z
      .array(IdeaBoardAttachmentSchema)
      .max(IDEA_BOARD_MAX_ATTACHMENTS)
      .refine(
        (items) => new Set(items.map((item) => item.mediaId)).size === items.length,
        "Choose each image only once",
      )
      .optional(),
    links: z.array(IdeaBoardLinkSchema).max(IDEA_BOARD_MAX_LINKS).optional(),
    sketch: IdeaBoardSketchSchema.nullable().optional(),
    canvas: IdeaBoardCanvasSchema.optional(),
  })
  .strict()
  .superRefine(validateLinkImages);
export type IdeaBoardRichContent = z.infer<typeof IdeaBoardRichContentSchema>;
/** Omit empty additions to preserve the original text-only wire shape and receipt hash. */
export function ideaBoardRichContent(value: IdeaBoardRichContent): IdeaBoardRichContent {
  return {
    ...(value.attachments?.length
      ? { attachments: value.attachments.map((item) => ({ ...item })) }
      : {}),
    ...(value.links?.length ? { links: value.links.map((item) => ({ ...item })) } : {}),
    ...(value.sketch?.elements.length ? { sketch: structuredClone(value.sketch) } : {}),
    ...(value.canvas ? { canvas: structuredClone(value.canvas) } : {}),
  };
}
export const IdeaBoardCreateSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    title: plain(160),
    description: z.string().max(2_000).default(""),
    identityMode: z.enum(["anonymous", "alias"]).default("anonymous"),
    moderationEnabled: z.boolean().default(true),
    voteBudget: z.number().int().min(1).max(10).default(3),
    windowDays: z.number().int().min(1).max(30).default(7),
    ideasVisible: z.boolean().default(false),
  })
  .strict();
export type IdeaBoardCreate = z.infer<typeof IdeaBoardCreateSchema>;
export const IdeaBoardFacilitatorNotesSchema = z.strictObject({
  agenda: plain(400, 0),
  suggestedGroups: z.array(plain(80)).max(3),
  starterIdeas: z.array(plain(300)).max(3),
});
export type IdeaBoardFacilitatorNotes = z.infer<typeof IdeaBoardFacilitatorNotesSchema>;
const reviewedBriefIdeaBoardSetup = IdeaBoardFacilitatorNotesSchema.extend({
  source: z.literal("reviewed_brief"),
  version: z.literal(1),
  language: SupportedLocaleSchema,
});
export const IdeaBoardFacilitatorSetupSchema = z.discriminatedUnion("source", [
  reviewedBriefIdeaBoardSetup,
  IdeaBoardFacilitatorNotesSchema.extend({
    source: z.literal("private_template"),
    version: z.literal(1),
    language: SupportedLocaleSchema.optional(),
  }),
]);
export type IdeaBoardFacilitatorSetup = z.infer<typeof IdeaBoardFacilitatorSetupSchema>;
const ideaBoardSetupMutation = z.strictObject({
  idempotencyKey: id,
  setupContext: z.strictObject({ userId: id, workspaceId: id }),
  title: plain(160),
  description: plain(2_000, 0),
  notes: IdeaBoardFacilitatorNotesSchema,
});
export const CreateReviewedBriefIdeaBoardSchema = ideaBoardSetupMutation.extend({
  reviewed: z.literal(true),
  language: SupportedLocaleSchema,
});
export type CreateReviewedBriefIdeaBoard = z.infer<typeof CreateReviewedBriefIdeaBoardSchema>;
export const UpdateIdeaBoardSetupSchema = ideaBoardSetupMutation.extend({
  expectedRevision: z.number().int().nonnegative(),
});
export type UpdateIdeaBoardSetup = z.infer<typeof UpdateIdeaBoardSetupSchema>;
export const IdeaBoardStatusSchema = z.enum(["draft", "collecting", "voting", "closed"]);
export const IdeaBoardRoundStoredSchema = z
  .object({
    roundNumber,
    closedAt: z.string().datetime().nullable(),
    ballotCount: z.number().int().min(0).max(250),
    results: z
      .array(z.object({ ideaId: id, voteCount: z.number().int().min(0).max(250) }).strict())
      .max(IDEA_BOARD_MAX_IDEAS),
  })
  .strict();
export const IdeaBoardRoundSchema = IdeaBoardRoundStoredSchema;
export const IdeaBoardGroupSchema = z.object({ id, name: plain(80) }).strict();
export const IdeaBoardIdeaSchema = z
  .object({
    id,
    body: z.string().max(1_000).nullable(),
    alias: z.string().max(40).nullable(),
    groupId: id.nullable(),
    status: z.enum(["pending", "approved", "removed"]),
    createdAt: z.string().datetime(),
    voteCount: z.number().int().nonnegative().nullable(),
    ...IdeaBoardRichContentSchema.shape,
  })
  .strict();
export type IdeaBoardIdea = z.infer<typeof IdeaBoardIdeaSchema>;
export const IdeaBoardPublicInfoSchema = z
  .object({
    schemaVersion: z.literal(1),
    id,
    title: z.string().max(160),
    description: z.string().max(2_000),
    identityMode: z.enum(["anonymous", "alias"]),
    moderationEnabled: z.boolean(),
    voteBudget: z.number().int().min(1).max(10),
    ideasVisible: z.boolean(),
    status: IdeaBoardStatusSchema,
    closesAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    roundNumber: roundNumber.default(1),
  })
  .strict();
export type IdeaBoardPublicInfo = z.infer<typeof IdeaBoardPublicInfoSchema>;
export const IdeaBoardViewSchema = IdeaBoardPublicInfoSchema.extend({
  revision: z.number().int().nonnegative(),
  participantLimit: z.number().int().positive(),
  createdAt: z.string().datetime(),
  groups: z.array(IdeaBoardGroupSchema).max(IDEA_BOARD_MAX_GROUPS),
  ideas: z.array(IdeaBoardIdeaSchema).max(IDEA_BOARD_MAX_IDEAS),
  participantCount: z.number().int().nonnegative().nullable(),
  totalIdeas: z.number().int().nonnegative(),
  countsVisible: z.boolean(),
  roundHistory: z
    .array(IdeaBoardRoundSchema)
    .max(IDEA_BOARD_MAX_ROUNDS - 1)
    .default([]),
  roundHistoryIdeas: z
    .array(z.object({ ideaId: id, body: z.string().max(1_000).nullable() }).strict())
    .max(IDEA_BOARD_MAX_IDEAS)
    .default([]),
}).strict();
export type IdeaBoardView = z.infer<typeof IdeaBoardViewSchema>;
/** For authorized standalone Board hosts. Shared workshop and guest views use IdeaBoardView. */
export const IdeaBoardHostViewSchema = IdeaBoardViewSchema.extend({
  facilitatorSetup: IdeaBoardFacilitatorSetupSchema.optional(),
});
export type IdeaBoardHostView = z.infer<typeof IdeaBoardHostViewSchema>;
export const CreateReviewedBriefIdeaBoardResponseSchema = z.strictObject({
  board: IdeaBoardHostViewSchema.extend({ facilitatorSetup: reviewedBriefIdeaBoardSetup }),
});
export const IdeaBoardReceiptSchema = z
  .object({
    id,
    kind: z.string().max(40),
    ideaId: id.nullable(),
    revision: z.number().int().nonnegative(),
  })
  .strict();
export type IdeaBoardReceipt = z.infer<typeof IdeaBoardReceiptSchema>;
export const UpdateIdeaBoardSetupResponseSchema = z.strictObject({
  board: IdeaBoardHostViewSchema.required({ facilitatorSetup: true }),
  receipt: IdeaBoardReceiptSchema,
});
export const IdeaBoardGuestViewSchema = z
  .object({
    board: IdeaBoardViewSchema,
    ownIdeas: z.array(IdeaBoardIdeaSchema).max(IDEA_BOARD_MAX_GUEST_IDEAS),
    votedIdeaIds: z.array(id).max(10),
    revision: z.number().int().nonnegative(),
    receipt: IdeaBoardReceiptSchema.optional(),
    imageUploadsAvailable: z.boolean().optional(),
    hasVoted: z.boolean().optional(),
  })
  .strict()
  .transform((value) => ({
    ...value,
    hasVoted: value.hasVoted ?? (value.board.roundNumber === 1 && value.revision > 0),
  }));
export type IdeaBoardGuestView = z.infer<typeof IdeaBoardGuestViewSchema>;
const hostRound = { roundNumber: roundNumber.optional() };
export const IdeaBoardHostCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("collect"), ...hostRound }).strict(),
  z.object({ type: z.literal("start_voting"), ...hostRound }).strict(),
  z.object({ type: z.literal("close"), ...hostRound }).strict(),
  z
    .object({
      type: z.literal("reopen"),
      windowDays: z.number().int().min(1).max(30).optional(),
      ...hostRound,
    })
    .strict(),
  z.object({ type: z.literal("visibility"), visible: z.boolean(), ...hostRound }).strict(),
  z
    .object({
      type: z.literal("moderate"),
      ideaId: id,
      status: z.enum(["approved", "removed"]),
      ...hostRound,
    })
    .strict(),
  z.object({ type: z.literal("group.create"), id, name: plain(80), ...hostRound }).strict(),
  z
    .object({ type: z.literal("group.rename"), groupId: id, name: plain(80), ...hostRound })
    .strict(),
  z.object({ type: z.literal("group.delete"), groupId: id, ...hostRound }).strict(),
  z
    .object({ type: z.literal("idea.group"), ideaId: id, groupId: id.nullable(), ...hostRound })
    .strict(),
]);
export type IdeaBoardHostCommand = z.infer<typeof IdeaBoardHostCommandSchema>;
export const IdeaBoardJoinSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    alias: IdeaBoardAliasSchema.nullable().optional(),
  })
  .strict();
export const IdeaBoardSubmitSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    body: IdeaBoardBodySchema,
    idempotencyKey: id,
    roundNumber: roundNumber.optional(),
    ...IdeaBoardRichContentSchema.shape,
  })
  .strict()
  .superRefine(validateLinkImages);
export const IdeaBoardVoteSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    ideaIds: z.array(id).max(10),
    expectedRevision: z.number().int().nonnegative(),
    idempotencyKey: id,
    roundNumber: roundNumber.optional(),
  })
  .strict()
  .refine(
    (value) => new Set(value.ideaIds).size === value.ideaIds.length,
    "Choose each idea only once",
  );

/** Server-private durable state. Never serialize this record into an API or account export. */
export const IdeaBoardStoredSchema = IdeaBoardPublicInfoSchema.extend({
  facilitatorSetup: IdeaBoardFacilitatorSetupSchema.optional(),
  roundHistory: z
    .array(IdeaBoardRoundStoredSchema)
    .max(IDEA_BOARD_MAX_ROUNDS - 1)
    .default([]),
  closedAt: z.string().datetime().nullable().optional(),
  workspaceId: id,
  revision: z.number().int().nonnegative(),
  participantLimit: z.number().int().positive().max(250),
  createdAt: z.string().datetime(),
  creationKey: id,
  creationHash: z.string().regex(/^[a-f0-9]{64}$/),
  uploadCount: z.number().int().nonnegative().max(600).optional(),
  uploadBytes: z
    .number()
    .int()
    .nonnegative()
    .max(200 * 1024 * 1024)
    .optional(),
  groups: z.array(IdeaBoardGroupSchema).max(IDEA_BOARD_MAX_GROUPS),
  ideas: z
    .array(IdeaBoardIdeaSchema.omit({ voteCount: true }).extend({ guestId: id }))
    .max(IDEA_BOARD_MAX_IDEAS),
  guests: z
    .array(
      z
        .object({
          id,
          tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
          alias: z.string().max(40).nullable(),
          revision: z.number().int().nonnegative(),
          ideaIds: z.array(id).max(IDEA_BOARD_MAX_GUEST_IDEAS),
          votedIdeaIds: z.array(id).max(10),
          votedRound: z.number().int().min(0).max(IDEA_BOARD_MAX_ROUNDS).optional(),
          uploadCount: z.number().int().nonnegative().max(40).optional(),
        })
        .strict(),
    )
    .max(250),
  receipts: z
    .array(
      z
        .object({
          owner: z.string().max(40),
          key: id,
          hash: z.string().regex(/^[a-f0-9]{64}$/),
          receipt: IdeaBoardReceiptSchema,
        })
        .strict(),
    )
    .max(IDEA_BOARD_MAX_RECEIPTS),
}).strict();
export type IdeaBoardStored = z.infer<typeof IdeaBoardStoredSchema>;

export const privateIdeaBoardTemplateLimit = 100;
const templateId = id.toLowerCase();
const templateTitle = plain(160);
const templateDescription = plain(2_000, 0);
const templateRevision = z.number().int().nonnegative();
const templateNotes = IdeaBoardFacilitatorNotesSchema.extend({
  language: SupportedLocaleSchema.optional(),
});
export const PrivateIdeaBoardTemplateSettingsSchema = z.strictObject({
  identityMode: IdeaBoardCreateSchema.shape.identityMode.unwrap(),
  moderationEnabled: IdeaBoardCreateSchema.shape.moderationEnabled.unwrap(),
  voteBudget: IdeaBoardCreateSchema.shape.voteBudget.unwrap(),
});
export type PrivateIdeaBoardTemplateSettings = z.infer<
  typeof PrivateIdeaBoardTemplateSettingsSchema
>;

const privateIdeaBoardTemplateDraftSchema = z.strictObject({
  title: templateTitle,
  description: templateDescription,
  ...PrivateIdeaBoardTemplateSettingsSchema.shape,
  facilitatorNotes: templateNotes.optional(),
});
export type PrivateIdeaBoardTemplateDraft = z.infer<typeof privateIdeaBoardTemplateDraftSchema>;

export const PrivateIdeaBoardTemplateSettingsRefSchema = z.strictObject({
  id: templateId,
  digest: AuthoringContentHashSchema,
});
export type PrivateIdeaBoardTemplateSettingsRef = z.infer<
  typeof PrivateIdeaBoardTemplateSettingsRefSchema
>;

export const PrivateIdeaBoardTemplateSettingsResponseSchema = z.strictObject({
  settings: PrivateIdeaBoardTemplateSettingsSchema.extend({
    ref: PrivateIdeaBoardTemplateSettingsRefSchema,
  }),
});

/** Reuse workshop settings without exposing the template's prompt or facilitator notes. */
export function privateIdeaBoardTemplateSettings(
  draft: PrivateIdeaBoardTemplateDraft,
): PrivateIdeaBoardTemplateSettings {
  const { identityMode, moderationEnabled, voteBudget } = draft;
  return { identityMode, moderationEnabled, voteBudget };
}

const templateSummary = z.object({
  id: templateId,
  title: templateTitle,
  description: templateDescription,
  createdAt: z.iso.datetime(),
});

export const PrivateIdeaBoardTemplateListResponseSchema = z.object({
  templates: z.array(templateSummary).max(privateIdeaBoardTemplateLimit),
});
export const PrivateIdeaBoardTemplateSourceResponseSchema = z.object({
  sourceRevision: templateRevision,
  draft: privateIdeaBoardTemplateDraftSchema,
});
export const PrivateIdeaBoardTemplateDetailResponseSchema = z.object({
  template: templateSummary.extend({ draft: privateIdeaBoardTemplateDraftSchema }),
});
export const PrivateIdeaBoardTemplateSaveSchema = z.strictObject({
  id: templateId,
  sourceId: templateId,
  sourceRevision: templateRevision,
});
export const PrivateIdeaBoardTemplateSaveResponseSchema = z.object({ template: templateSummary });
export const PrivateIdeaBoardTemplateUseSchema = z.strictObject({
  requestId: templateId,
  title: templateTitle,
  description: templateDescription,
});
export const PrivateIdeaBoardTemplateUseResponseSchema = z.object({
  board: z.object({ id: templateId }),
});

/** Project workshop setup only. Participant content and canvas state belong to the original Board. */
export function privateIdeaBoardTemplateDraft(row: IdeaBoardStored): PrivateIdeaBoardTemplateDraft {
  const { title, description, identityMode, moderationEnabled, voteBudget, facilitatorSetup } = row;
  return privateIdeaBoardTemplateDraftSchema.parse({
    title,
    description,
    identityMode,
    moderationEnabled,
    voteBudget,
    facilitatorNotes: facilitatorSetup && {
      agenda: facilitatorSetup.agenda,
      suggestedGroups: facilitatorSetup.suggestedGroups,
      starterIdeas: facilitatorSetup.starterIdeas,
      language: facilitatorSetup.language,
    },
  });
}

/** Explicit projection prevents guest credentials, linkable identities and ballots escaping. */
export function ideaBoardProjection(
  record: IdeaBoardStored,
  now: Date,
  moderator = false,
): IdeaBoardView {
  const status = Date.parse(record.closesAt) <= now.getTime() ? "closed" : record.status;
  const countsVisible = status === "closed";
  const visible = moderator || record.ideasVisible || status === "voting" || status === "closed";
  const ideas = visible
    ? record.ideas.filter((idea) => moderator || idea.status === "approved")
    : [];
  return {
    schemaVersion: 1,
    id: record.id,
    title: record.title,
    description: record.description,
    identityMode: record.identityMode,
    moderationEnabled: record.moderationEnabled,
    voteBudget: record.voteBudget,
    ideasVisible: record.ideasVisible,
    status,
    closesAt: record.closesAt,
    expiresAt: record.expiresAt,
    roundNumber: record.roundNumber,
    roundHistory: record.roundHistory.map((round) => ({
      ...round,
      results: round.results.map((result) => ({ ...result })),
    })),
    roundHistoryIdeas: [
      ...new Set(
        record.roundHistory.flatMap((round) => round.results.map((result) => result.ideaId)),
      ),
    ].map((ideaId) => {
      const idea = record.ideas.find((idea) => idea.id === ideaId);
      return { ideaId, body: idea?.status === "approved" ? idea.body : null };
    }),
    revision: record.revision,
    participantLimit: record.participantLimit,
    createdAt: record.createdAt,
    groups: visible ? record.groups.map((group) => ({ ...group })) : [],
    ideas: ideas.map(
      ({ id: ideaId, body, alias, groupId, status: ideaStatus, createdAt, ...content }) => ({
        id: ideaId,
        body: ideaStatus === "removed" ? null : body,
        alias: record.identityMode === "alias" && ideaStatus !== "removed" ? alias : null,
        groupId,
        status: ideaStatus,
        createdAt,
        ...(ideaStatus !== "removed" ? ideaBoardRichContent(content) : {}),
        voteCount:
          countsVisible && ideaStatus === "approved"
            ? record.guests.filter((guest) => guest.votedIdeaIds.includes(ideaId)).length
            : null,
      }),
    ),
    participantCount: moderator ? record.guests.length : null,
    totalIdeas: moderator ? record.ideas.length : ideas.length,
    countsVisible,
  };
}
