import { createHash } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import {
  ContentSlideRegionSchema,
  LIBRARY_SLIDE_MATCH_EXCERPT_MAX,
  LibraryItemSummarySchema,
  LibraryItemsQuerySchema,
  type LibraryArtifactKind,
  type LibraryItemSummary,
  type LibraryItemsQuery,
  type LibraryItemsResponse,
  type LibraryPublishedSlide,
  type LibrarySlideMatch,
  type PresentationContent,
} from "@openround/contracts";
import { libraryDateRangeFilter } from "./library-date-range.js";
import { MemoryRepository } from "./memory.js";
import { PostgresRepository } from "./postgres.js";
import { getMemoryPlatformRepository } from "./platform-memory.js";
import type { OrganizationRecord, OrganizationWorkspaceRecord } from "./platform-types.js";
import { MemoryPresentationRepository } from "./presentations.js";
import type { LibraryMetadataRepository } from "./library-metadata.js";
import type { PresentationRepository } from "./presentation-types.js";
import type { SurveyRepository } from "./surveys.js";
import type { Repository } from "./types.js";

interface WorkspaceActor {
  workspaceId: string;
  userId: string;
}
export interface LibraryDiscoveryInput extends WorkspaceActor {
  allowedKinds: readonly LibraryArtifactKind[];
  query: LibraryItemsQuery;
}
export interface LibraryPublishedSlideInput extends WorkspaceActor {
  presentationId: string;
  versionId: string;
  slideId: string;
}
export interface LibraryDiscoveryRepository {
  list(input: LibraryDiscoveryInput): Promise<LibraryItemsResponse>;
  readPublishedSlide(input: LibraryPublishedSlideInput): Promise<LibraryPublishedSlide | null>;
}
export class LibraryDiscoveryCursorError extends Error {
  constructor() {
    super("The Library cursor is invalid or belongs to different filters or access context");
    this.name = "LibraryDiscoveryCursorError";
  }
}
export class LibraryDiscoveryAuthorizationError extends Error {
  constructor() {
    super("Your workspace access is no longer available");
    this.name = "LibraryDiscoveryAuthorizationError";
  }
}

interface Cursor {
  version: 1;
  scope: string;
  key: string;
  artifactType: LibraryArtifactKind;
  id: string;
}
function parseCursor(value: unknown): Cursor {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("shape");
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).sort().join(",") !== "artifactType,id,key,scope,version" ||
    row.version !== 1 ||
    typeof row.scope !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.scope) ||
    typeof row.key !== "string" ||
    row.key.length > 1000 ||
    !LibraryItemSummarySchema.shape.id.safeParse(row.id).success ||
    !LibraryItemSummarySchema.shape.artifactType.safeParse(row.artifactType).success
  )
    throw new Error("shape");
  return row as unknown as Cursor;
}

// Lowercasing can introduce combining sequences, so normalize again to keep
// cursor keys canonical and idempotent. SQL mirrors this with ICU root lowercase
// and C comparison, independently of database/user locale.
function normalized(value: string) {
  return value.normalize("NFC").toLowerCase().normalize("NFC");
}
const excerptSegments = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function slideExcerpt(value: string, needle: string): string {
  const source = value.trim().normalize("NFC");
  if (source.length <= LIBRARY_SLIDE_MATCH_EXCERPT_MAX) return source;

  // Match against whole fields with their original casing and context. Map folded offsets
  // back to the stored text using graphemes, including case expansions and combining marks.
  const found = normalized(source).indexOf(needle);
  let matchStart = 0;
  let matchEnd = 0;
  let foldedEnd = 0;
  for (const { segment, index } of excerptSegments.segment(source)) {
    if (foldedEnd <= found) matchStart = index;
    foldedEnd += normalized(segment).length;
    if (foldedEnd >= found + needle.length) {
      matchEnd = index + segment.length;
      break;
    }
  }
  const width = LIBRARY_SLIDE_MATCH_EXCERPT_MAX - 2; // Reserve space for truncation marks.
  const lead = Math.max(0, Math.floor((width - (matchEnd - matchStart)) / 2));
  let start = Math.min(Math.max(0, matchStart - lead), source.length - width);
  let end = start + width;
  if (/^[\uDC00-\uDFFF]$/.test(source.charAt(start))) start++;
  if (/^[\uDC00-\uDFFF]$/.test(source.charAt(end))) end--;
  return `${start ? "…" : ""}${source.slice(start, end).trim()}${end < source.length ? "…" : ""}`;
}

type SlideTexts = LibraryPublishedSlide["texts"];
const classicSlideRegions = ContentSlideRegionSchema.options;

function visibleSlideTexts(block: PresentationContent["blocks"][number]): SlideTexts | null {
  if (block.kind !== "content" || block.hidden) return null;
  const { scene } = block;
  if (scene) {
    return scene.nodes
      .filter((node) => node.type === "text")
      .sort(
        (left, right) => scene.readingOrder.indexOf(left.id) - scene.readingOrder.indexOf(right.id),
      )
      .map(({ role, text, lang }) => ({ role, text, ...(lang !== undefined ? { lang } : {}) }));
  }
  return block.textElements
    .toSorted(
      (left, right) =>
        classicSlideRegions.indexOf(left.region) - classicSlideRegions.indexOf(right.region) ||
        left.order - right.order,
    )
    .map(({ role, text }) => ({ role, text }));
}

function publishedSlide(
  { presentationId, versionId, slideId }: LibraryPublishedSlideInput,
  presentationTitle: string,
  fields: SlideTexts,
): LibraryPublishedSlide | null {
  const texts = fields.filter(({ text }) => text.trim());
  return texts.length ? { presentationId, versionId, slideId, presentationTitle, texts } : null;
}

function compareText(left: string, right: string) {
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}
function scopeFingerprint(input: LibraryDiscoveryInput, query: LibraryItemsQuery) {
  const filters = {
    q: query.q,
    kind: query.kind,
    status: query.status,
    sort: query.sort,
    favorites: query.favorites ?? null,
    folder: query.folder,
    limit: query.limit,
    from: query.from,
    to: query.to,
    ...(query.includeSlideMatches ? { includeSlideMatches: true } : {}),
  };
  return createHash("sha256")
    .update(
      JSON.stringify({
        version: 1,
        userId: input.userId,
        workspaceId: input.workspaceId,
        allowedKinds: [...new Set(input.allowedKinds)].sort(),
        filters,
      }),
    )
    .digest("hex");
}
function readCursor(query: LibraryItemsQuery, scope: string): Cursor | null {
  if (!query.cursor) return null;
  try {
    const decoded = Buffer.from(query.cursor, "base64url");
    if (decoded.toString("base64url") !== query.cursor) throw new Error("encoding");
    if (!Buffer.from(decoded.toString("utf8")).equals(decoded)) throw new Error("encoding");
    const cursor = parseCursor(JSON.parse(decoded.toString("utf8")));
    if (
      cursor.scope !== scope ||
      cursor.key.includes("\u0000") ||
      Buffer.from(cursor.key).toString("utf8") !== cursor.key ||
      (query.sort === "recent"
        ? !/^[0-9]{4}-/.test(cursor.key) ||
          cursor.key.startsWith("0000-") ||
          new Date(cursor.key).toISOString() !== cursor.key
        : normalized(cursor.key) !== cursor.key)
    )
      throw new Error("scope");
    return cursor;
  } catch {
    throw new LibraryDiscoveryCursorError();
  }
}
function sortKey(item: LibraryItemSummary, query: LibraryItemsQuery) {
  return query.sort === "recent" ? item.updatedAt : normalized(item.title);
}
function compareItem(
  left: LibraryItemSummary,
  right: Pick<Cursor, "key" | "artifactType" | "id">,
  query: LibraryItemsQuery,
) {
  const primary = compareText(sortKey(left, query), right.key);
  return (
    (query.sort === "title_asc" ? primary : -primary) ||
    compareText(left.artifactType, right.artifactType) ||
    compareText(left.id, right.id)
  );
}
function finish(
  items: LibraryItemSummary[],
  facets: LibraryItemsResponse["facets"],
  query: LibraryItemsQuery,
  scope: string,
): LibraryItemsResponse {
  const page = items.slice(0, query.limit);
  const last = page.at(-1);
  return {
    items: page,
    facets,
    nextCursor:
      items.length > query.limit && last
        ? Buffer.from(
            JSON.stringify({
              version: 1,
              scope,
              key: sortKey(last, query),
              artifactType: last.artifactType,
              id: last.id,
            } satisfies Cursor),
          ).toString("base64url")
        : null,
  };
}
function matchesFinal(item: LibraryItemSummary, query: LibraryItemsQuery) {
  return (
    (query.kind === "all" || item.artifactType === query.kind) &&
    (query.status === "all" ||
      (query.status === "active" ? item.status !== "archived" : item.status === query.status))
  );
}

interface Dependencies {
  repository: Repository;
  presentations: PresentationRepository;
  surveys: SurveyRepository;
  libraryMetadata: LibraryMetadataRepository;
}

export class MemoryLibraryDiscoveryRepository implements LibraryDiscoveryRepository {
  constructor(
    private readonly dependencies: Dependencies & {
      repository: MemoryRepository;
      presentations: MemoryPresentationRepository;
    },
  ) {}

  private authorized({ workspaceId, userId }: WorkspaceActor) {
    const { repository } = this.dependencies;
    const actor = repository.users.get(userId);
    const store = getMemoryPlatformRepository(repository).memoryStore;
    const workspace = store.getSync<OrganizationWorkspaceRecord>("workspace", workspaceId);
    const organization =
      workspace && store.getSync<OrganizationRecord>("organization", workspace.organizationId);
    return (
      !!actor?.emailVerifiedAt &&
      !actor.deletedAt &&
      repository.workspaces.has(workspaceId) &&
      repository.workspaceMembers.has(`${workspaceId}:${userId}`) &&
      workspace?.status === "active" &&
      organization?.status === "active"
    );
  }

  private currentPublication(workspaceId: string, presentationId: string, versionId: string) {
    const { presentations } = this.dependencies;
    const deck = presentations.presentations.get(presentationId);
    if (
      deck?.workspaceId !== workspaceId ||
      deck.status !== "published" ||
      deck.currentVersionId !== versionId
    )
      return null;
    const version = presentations.versions.get(versionId);
    return version?.workspaceId === workspaceId && version.presentationId === presentationId
      ? version
      : null;
  }

  private matchSlide(workspaceId: string, item: LibraryItemSummary, needle: string) {
    if (
      item.artifactType !== "presentation" ||
      item.status !== "published" ||
      !item.currentVersionId
    )
      return undefined;
    const version = this.currentPublication(workspaceId, item.id, item.currentVersionId);
    for (const block of version?.content.blocks ?? []) {
      const match = visibleSlideTexts(block)?.find(({ text }) => normalized(text).includes(needle));
      if (match) return { slideId: block.id, text: match.text };
    }
    return undefined;
  }

  async readPublishedSlide(input: LibraryPublishedSlideInput) {
    if (!this.authorized(input)) return null;
    const version = this.currentPublication(
      input.workspaceId,
      input.presentationId,
      input.versionId,
    );
    const block = version?.content.blocks.find((candidate) => candidate.id === input.slideId);
    const fields = block && visibleSlideTexts(block);
    return version && fields ? publishedSlide(input, version.content.title, fields) : null;
  }

  async list(input: LibraryDiscoveryInput) {
    const query = LibraryItemsQuerySchema.parse(input.query);
    const scope = scopeFingerprint(input, query);
    const cursor = readCursor(query, scope);
    const { repository, presentations, surveys, libraryMetadata } = this.dependencies;
    if (!this.authorized(input)) throw new LibraryDiscoveryAuthorizationError();
    const favorites = new Set(
      (await libraryMetadata.listFavorites(input.workspaceId, input.userId)).map(
        (favorite) => `${favorite.artifactType}:${favorite.artifactId}`,
      ),
    );
    const sources = await Promise.all([
      input.allowedKinds.includes("round") ? repository.listQuizzes(input.workspaceId, true) : [],
      input.allowedKinds.includes("presentation")
        ? presentations.listPresentations(input.workspaceId, true)
        : [],
      input.allowedKinds.includes("survey") ? surveys.list(input.workspaceId) : [],
    ]);
    // Eligibility and the publication pointer are checked synchronously after metadata I/O.
    if (!this.authorized(input)) throw new LibraryDiscoveryAuthorizationError();
    const items: LibraryItemSummary[] = [
      ...sources[0].map((item) => ({
        id: item.id,
        artifactType: "round" as const,
        title: item.title,
        description: item.description,
        status: item.status,
        updatedAt: item.updatedAt.toISOString(),
        folderId: item.folderId ?? null,
        currentVersionId: item.currentVersionId,
        itemCount: item.draft.questions.length,
        favorite: favorites.has(`round:${item.id}`),
      })),
      ...sources[1].map((item) => ({
        id: item.id,
        artifactType: "presentation" as const,
        title: item.title,
        description: item.description,
        status: item.status,
        updatedAt: item.updatedAt.toISOString(),
        folderId: item.folderId,
        currentVersionId: item.currentVersionId,
        itemCount: item.blockCount,
        favorite: favorites.has(`presentation:${item.id}`),
      })),
      ...sources[2].map((item) => ({
        id: item.id,
        artifactType: "survey" as const,
        title: item.draft.title,
        description: item.draft.description,
        status: item.status,
        updatedAt: item.updatedAt ?? new Date(0).toISOString(),
        folderId: item.folderId ?? null,
        currentVersionId: item.versionId,
        itemCount: item.draft.items.length,
        favorite: favorites.has(`survey:${item.id}`),
      })),
    ];
    const needle = normalized(query.q);
    const includeSlideMatches = query.includeSlideMatches === true && needle !== "";
    const matchesDate = libraryDateRangeFilter(query);
    const slideMatches = new Map<string, { slideId: string; text: string }>();
    const matches = items.filter((item) => {
      if (
        !matchesDate(item.updatedAt) ||
        (query.favorites !== undefined && item.favorite !== query.favorites) ||
        (query.folder !== "all" &&
          item.folderId !== (query.folder === "unfiled" ? null : query.folder))
      )
        return false;
      const match = includeSlideMatches
        ? this.matchSlide(input.workspaceId, item, needle)
        : undefined;
      if (match) slideMatches.set(item.id, match);
      return (
        !!match || !needle || normalized(`${item.title}\n${item.description}`).includes(needle)
      );
    });
    const facets: LibraryItemsResponse["facets"] = {
      kinds: { round: 0, presentation: 0, survey: 0 },
      statuses: { draft: 0, published: 0, archived: 0 },
      total: 0,
    };
    for (const item of matches) {
      facets.kinds[item.artifactType]++;
      facets.statuses[item.status]++;
    }
    const filtered = matches.filter((item) => matchesFinal(item, query));
    facets.total = filtered.length;
    filtered.sort((left, right) =>
      compareItem(
        left,
        { key: sortKey(right, query), artifactType: right.artifactType, id: right.id },
        query,
      ),
    );
    const response = finish(
      filtered.filter((item) => !cursor || compareItem(item, cursor, query) > 0),
      facets,
      query,
      scope,
    );
    for (const item of response.items) {
      const match = item.artifactType === "presentation" && slideMatches.get(item.id);
      if (match && item.currentVersionId) {
        item.slideMatch = {
          versionId: item.currentVersionId,
          slideId: match.slideId,
          excerpt: slideExcerpt(match.text, needle),
        };
      }
    }
    return response;
  }
}

function mapItem(row: QueryResultRow, needle: string): LibraryItemSummary {
  const slideMatch: LibrarySlideMatch | undefined = row.slide_id
    ? {
        versionId: row.current_version_id,
        slideId: row.slide_id,
        excerpt: slideExcerpt(row.match_text, needle),
      }
    : undefined;
  return {
    id: row.id,
    artifactType: row.artifact_type,
    title: row.title,
    description: row.description,
    status: row.status,
    updatedAt: new Date(row.updated_at).toISOString(),
    folderId: row.folder_id,
    favorite: row.favorite,
    currentVersionId: row.current_version_id,
    itemCount: Number(row.item_count),
    ...(slideMatch ? { slideMatch } : {}),
  };
}

function foldSql(value: string) {
  return `normalize(lower(normalize((${value}), NFC) COLLATE "und-x-icu"), NFC) COLLATE "C"`;
}

const visibleContentSlideSql = `block.value->>'kind' = 'content'
  AND block.value->'hidden' IS DISTINCT FROM 'true'::jsonb`;

const classicSlideRegionsSql = classicSlideRegions.map((region) => `'${region}'`).join(", ");

// Both discovery and the exact reader project only authored text from the same shapes.
// Version 1 was persisted before textElements; reuse its title/body upcast at this boundary.
const publishedSlideTextRowsSql = `
  SELECT field.value->>'role' AS role, field.value->>'text' AS text, field.position,
    CASE WHEN block.value ? 'scene' THEN field.value->>'lang' END AS lang,
    CASE WHEN NOT (block.value ? 'scene') THEN
      array_position(ARRAY[${classicSlideRegionsSql}], field.value->>'region')
    END AS region_order,
    CASE WHEN block.value ? 'scene' THEN coalesce((
      SELECT reading.position
      FROM jsonb_array_elements_text(block.value #> '{scene,readingOrder}') WITH ORDINALITY AS reading(id, position)
      WHERE reading.id = field.value->>'id'
    ), field.position) ELSE coalesce((field.value->>'order')::int, field.position) END AS text_order
  FROM jsonb_array_elements(
    CASE
      WHEN block.value ? 'scene' THEN block.value #> '{scene,nodes}'
      WHEN block.value ? 'textElements' THEN block.value->'textElements'
      WHEN version.content_schema_version = 1 THEN jsonb_build_array(
        jsonb_build_object('role', 'title', 'text', block.value->'title'),
        jsonb_build_object('role', 'body', 'text', block.value->'body')
      )
    END
  ) WITH ORDINALITY AS field(value, position)
  WHERE (NOT (block.value ? 'scene') OR field.value->>'type' = 'text')
    AND field.value->>'role' IN ('title', 'body')
    AND jsonb_typeof(field.value->'text') = 'string'`;

const slideMatchJoinSql = `
  LEFT JOIN LATERAL (
    SELECT block.value->>'id' AS slide_id, field.text AS match_text
    FROM presentation_versions version
    CROSS JOIN LATERAL jsonb_array_elements(version.content->'blocks') WITH ORDINALITY AS block(value, position)
    CROSS JOIN LATERAL (${publishedSlideTextRowsSql}) field
    WHERE metadata.artifact_type = 'presentation' AND metadata.status = 'published'
      AND version.workspace_id = $1 AND version.presentation_id = metadata.id
      AND version.id = metadata.current_version_id
      AND ${visibleContentSlideSql}
      AND ${foldSql("field.text")} LIKE $4 ESCAPE '!'
    ORDER BY block.position, field.region_order, field.text_order, field.position
    LIMIT 1
  ) slide_match ON true`;

export class PostgresLibraryDiscoveryRepository implements LibraryDiscoveryRepository {
  constructor(private readonly repository: PostgresRepository) {}

  private async readWorkspace<T>(
    input: WorkspaceActor,
    operation: (client: PoolClient) => Promise<T>,
  ) {
    const client = await this.repository.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query(
        "SELECT set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)",
        [input.workspaceId, input.userId],
      );
      // Recheck current membership in the same snapshot as discovery and published reads.
      // Principal identity tables are system-only; content reads retain workspace RLS.
      await client.query("SELECT set_config('app.system_access', 'on', true)");
      const authorized = await client.query(
        `SELECT 1 FROM workspace_members member
         JOIN users actor ON actor.id = member.user_id AND actor.deleted_at IS NULL AND actor.email_verified_at IS NOT NULL
         JOIN workspaces workspace ON workspace.id = member.workspace_id AND workspace.platform_status = 'active'
         JOIN organizations organization ON organization.id = workspace.organization_id AND organization.status = 'active'
         WHERE member.workspace_id = $1 AND member.user_id = $2`,
        [input.workspaceId, input.userId],
      );
      if (!authorized.rowCount) throw new LibraryDiscoveryAuthorizationError();
      await client.query("SELECT set_config('app.system_access', 'off', true)");
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async readPublishedSlide(input: LibraryPublishedSlideInput) {
    try {
      return await this.readWorkspace(input, async (client) => {
        const result = await client.query<{ presentation_title: string; texts: SlideTexts }>(
          `SELECT version.content->>'title' AS presentation_title,
            jsonb_agg(
              jsonb_strip_nulls(jsonb_build_object('role', field.role, 'text', field.text, 'lang', field.lang))
              ORDER BY field.region_order, field.text_order, field.position
            ) AS texts
          FROM presentations deck
          JOIN presentation_versions version ON version.workspace_id = deck.workspace_id
            AND version.presentation_id = deck.id AND version.id = deck.current_version_id
          CROSS JOIN LATERAL jsonb_array_elements(version.content->'blocks') AS block(value)
          CROSS JOIN LATERAL (${publishedSlideTextRowsSql}) field
          WHERE deck.workspace_id = $1 AND deck.id = $2 AND deck.status = 'published' AND version.id = $3
            AND (block.value->>'id') COLLATE "C" = $4 AND ${visibleContentSlideSql}
          GROUP BY version.id`,
          [input.workspaceId, input.presentationId, input.versionId, input.slideId],
        );
        const row = result.rows[0];
        return row ? publishedSlide(input, row.presentation_title, row.texts) : null;
      });
    } catch (error) {
      if (error instanceof LibraryDiscoveryAuthorizationError) return null;
      throw error;
    }
  }

  async list(input: LibraryDiscoveryInput) {
    const query = LibraryItemsQuerySchema.parse(input.query);
    const scope = scopeFingerprint(input, query);
    const cursor = readCursor(query, scope);
    const needle = normalized(query.q);
    const includeSlideMatches = query.includeSlideMatches === true && needle !== "";
    return this.readWorkspace(input, async (client) => {
      const key = query.sort === "recent" ? "updated_at" : foldSql("title");
      const direction = query.sort === "title_asc" ? "ASC" : "DESC";
      const operator = direction === "ASC" ? ">" : "<";
      const cursorKey = query.sort === "recent" ? "$9::timestamptz" : '$9::text COLLATE "C"';
      const order = `${key} ${direction}, artifact_type COLLATE "C" ASC, id ASC`;
      // Include the entire millisecond represented by the upper bound.
      const updatedDuringRange = `($13::timestamptz IS NULL OR updated_at >= $13)
        AND ($14::timestamptz IS NULL OR updated_at < ($14 + interval '1 millisecond'))`;
      const result = await client.query(
        `
        WITH raw AS (
          SELECT id, 'round'::text artifact_type, title, description, status,
            date_trunc('milliseconds', updated_at) updated_at, folder_id, current_version_id,
            jsonb_array_length(draft->'questions') item_count
          FROM quizzes WHERE workspace_id = $1 AND 'round' = ANY($3::text[])
            AND ${updatedDuringRange}
          UNION ALL
          SELECT id, 'presentation', title, description, status,
            date_trunc('milliseconds', updated_at), folder_id, current_version_id,
            jsonb_array_length(draft->'blocks')
          FROM presentations WHERE workspace_id = $1 AND 'presentation' = ANY($3::text[])
            AND ${updatedDuringRange}
          UNION ALL
          SELECT id, 'survey', data->'draft'->>'title', coalesce(data->'draft'->>'description', ''), data->>'status',
            date_trunc('milliseconds', updated_at), folder_id, (data->>'versionId')::uuid,
            jsonb_array_length(data->'draft'->'items')
          FROM surveys WHERE workspace_id = $1 AND 'survey' = ANY($3::text[])
            AND ${updatedDuringRange}
        ), with_favorites AS (
          SELECT raw.*, EXISTS(SELECT 1 FROM library_favorites f WHERE f.workspace_id = $1 AND f.user_id = $2 AND f.artifact_type = raw.artifact_type AND f.artifact_id = raw.id) favorite
          FROM raw
        ), metadata AS (
          SELECT * FROM with_favorites WHERE ($5::boolean IS NULL OR favorite = $5)
            AND ($6::text = 'all' OR ($6 = 'unfiled' AND folder_id IS NULL) OR folder_id::text = $6)
        ), matches AS MATERIALIZED (
          SELECT metadata.*${includeSlideMatches ? ", slide_match.slide_id, slide_match.match_text" : ""}
          FROM metadata ${includeSlideMatches ? slideMatchJoinSql : ""}
          WHERE ($4::text = '' OR ${foldSql("title || E'\\n' || description")} LIKE $4 ESCAPE '!'
            ${includeSlideMatches ? "OR slide_match.slide_id IS NOT NULL" : ""})
        ), filtered AS (
          SELECT * FROM matches WHERE ($7::text = 'all' OR artifact_type = $7)
            AND ($8::text = 'all' OR ($8 = 'active' AND status <> 'archived') OR status = $8)
        ), page AS (
          SELECT * FROM filtered WHERE ($9::text IS NULL OR ${key} ${operator} ${cursorKey}
            OR (${key} = ${cursorKey} AND (artifact_type COLLATE "C", id) > ($10::text COLLATE "C", $11::uuid)))
          ORDER BY ${order} LIMIT $12
        )
        SELECT coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY ${order}) FROM page), '[]'::jsonb) items,
          (SELECT count(*) FROM filtered) total,
          count(*) FILTER (WHERE artifact_type = 'round') round_count,
          count(*) FILTER (WHERE artifact_type = 'presentation') presentation_count,
          count(*) FILTER (WHERE artifact_type = 'survey') survey_count,
          count(*) FILTER (WHERE status = 'draft') draft_count,
          count(*) FILTER (WHERE status = 'published') published_count,
          count(*) FILTER (WHERE status = 'archived') archived_count
        FROM matches`,
        [
          input.workspaceId,
          input.userId,
          [...new Set(input.allowedKinds)],
          needle ? `%${needle.replace(/[!%_]/g, (character) => `!${character}`)}%` : "",
          query.favorites ?? null,
          query.folder,
          query.kind,
          query.status,
          cursor?.key ?? null,
          cursor?.artifactType ?? null,
          cursor?.id ?? null,
          query.limit + 1,
          query.from ?? null,
          query.to ?? null,
        ],
      );
      const row = result.rows[0]!;
      return finish(
        row.items.map((item: QueryResultRow) => mapItem(item, needle)),
        {
          kinds: {
            round: Number(row.round_count),
            presentation: Number(row.presentation_count),
            survey: Number(row.survey_count),
          },
          statuses: {
            draft: Number(row.draft_count),
            published: Number(row.published_count),
            archived: Number(row.archived_count),
          },
          total: Number(row.total),
        },
        query,
        scope,
      );
    });
  }
}

export function createLibraryDiscoveryRepository(
  dependencies: Dependencies,
): LibraryDiscoveryRepository {
  if (dependencies.repository instanceof PostgresRepository)
    return new PostgresLibraryDiscoveryRepository(dependencies.repository);
  if (
    dependencies.repository instanceof MemoryRepository &&
    dependencies.presentations instanceof MemoryPresentationRepository
  )
    return new MemoryLibraryDiscoveryRepository({
      ...dependencies,
      repository: dependencies.repository,
      presentations: dependencies.presentations,
    });
  throw new Error("Unsupported Library discovery repository adapter");
}
