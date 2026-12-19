import { z } from "zod";

// Data read from Yjs is validated with these schemas. They are loose objects so
// that fields written by newer clients survive a round trip through older ones.

export const propertyTypes = [
  "text",
  "number",
  "select",
  "multiSelect",
  "status",
  "date",
  "person",
  "checkbox",
  "url",
] as const;

export const PropertyType = z.enum(propertyTypes);
export type PropertyType = z.infer<typeof PropertyType>;

export const optionColors = [
  "gray",
  "slate",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

export const SelectOption = z.looseObject({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  /** Status options only: rows in this option count as done (no due-date reminders). */
  complete: z.boolean().optional(),
  /**
   * Fractional order key. Options without one (written by older clients) follow the
   * ranked ones in array order; see `sortOptions`.
   */
  rank: z.string().optional(),
});
export type SelectOption = z.infer<typeof SelectOption>;

export const PropertyDefinition = z.looseObject({
  id: z.string(),
  name: z.string(),
  type: PropertyType,
  rank: z.string(),
  options: z.array(SelectOption).optional(),
});
export type PropertyDefinition = z.infer<typeof PropertyDefinition>;

/** Property id used by filters and sorts for the row title, which lives in the workspace doc. */
export const TITLE_PROPERTY = "title";

/**
 * One filter condition of a view. `op` is a plain string, not an enum, so a view
 * written by a newer client with an unknown operator still parses; evaluation
 * ignores conditions it does not understand.
 */
export const ViewFilter = z.looseObject({
  id: z.string(),
  propertyId: z.string(),
  op: z.string(),
  value: z.unknown().optional(),
});
export type ViewFilter = z.infer<typeof ViewFilter>;

export const ViewSort = z.looseObject({
  propertyId: z.string(),
  direction: z.enum(["asc", "desc"]),
});
export type ViewSort = z.infer<typeof ViewSort>;

export const DatabaseView = z.looseObject({
  id: z.string(),
  name: z.string(),
  type: z.enum(["board", "table"]),
  rank: z.string(),
  groupBy: z.string().nullable().optional(),
  hiddenProperties: z.array(z.string()).default([]),
  /** Conditions that all must match (AND). */
  filters: z.array(ViewFilter).catch([]).default([]),
  /** Applied in order; the first entry is the primary sort. Empty = manual order (row rank). */
  sorts: z.array(ViewSort).catch([]).default([]),
});
export type DatabaseView = z.infer<typeof DatabaseView>;

/** Database-wide settings, in the database doc's `settings` map. */
export const DatabaseSettings = z.looseObject({
  /**
   * Date property used for due-date reminders. Missing: a date property named "Due",
   * else the first date property. Null: reminders are off for this database.
   */
  dueProperty: z.string().nullable().optional(),
});
export type DatabaseSettings = z.infer<typeof DatabaseSettings>;

/**
 * Who last added someone to a person value of a row, in the row's `assignedBy` map keyed by
 * property id. `by` is the writer's user id, `at` a ms timestamp. Written in the same
 * transaction as the person value; see `setValue` and ADR 0010.
 */
export const RowAssignment = z.looseObject({
  by: z.string(),
  at: z.number(),
});
export type RowAssignment = z.infer<typeof RowAssignment>;

/** A local wall-clock time, "HH:MM" (24 h). */
const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Who added a participant to a meeting (user id) and when (ms). */
export const MeetingParticipant = z.looseObject({
  by: z.string(),
  at: z.number(),
});
export type MeetingParticipant = z.infer<typeof MeetingParticipant>;

/**
 * Makes a page a meeting, in the page entry's nested `meeting` map; see meetings.ts. Dates
 * and times are local wall-clock values without a time zone, like date properties. No
 * `start` means an all-day meeting.
 */
export const MeetingInfo = z.looseObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  start: TimeOfDay.optional().catch(undefined),
  end: TimeOfDay.optional().catch(undefined),
  description: z.string().optional().catch(undefined),
  /** Keyed by user id, so concurrent invitations of different people all survive. */
  participants: z.record(z.string(), MeetingParticipant).catch({}).default({}),
});
export type MeetingInfo = z.infer<typeof MeetingInfo>;

export const PageMeta = z.looseObject({
  id: z.string(),
  title: z.string(),
  /** An emoji. `iconName` wins over it when both are set. */
  icon: z.string().optional(),
  /** Name of a built-in sidebar icon (see the desktop app's page-icons). Unknown names fall back to `icon`. */
  iconName: z.string().optional(),
  /** An option color name (`optionColors`) that tints `iconName`. */
  color: z.string().optional(),
  parentId: z.string().nullable(),
  rank: z.string(),
  kind: z.enum(["page", "database"]),
  createdAt: z.number(),
  createdBy: z.string(),
  archived: z.boolean().default(false),
  /** Template pages are hidden from the tree, views, search and reminders; see templates.ts. */
  isTemplate: z.boolean().optional(),
  /**
   * A folder groups pages in the tree and has no content of its own (no page doc).
   * Older clients see it as an empty page that still holds its children (ADR 0007).
   */
  folder: z.boolean().optional(),
  /**
   * A whiteboard: a canvas of notes, shapes and images instead of editor content, stored in
   * the page doc's `whiteboard` map (see whiteboard.ts). Older clients see an empty page.
   */
  whiteboard: z.boolean().optional(),
  /** Last content change (ms, throttled). Lets clients re-sync only pages that changed. */
  updatedAt: z.number().optional(),
  /** User id of whoever made the change recorded in `updatedAt`. Older clients do not set it. */
  updatedBy: z.string().optional(),
  /**
   * Set when the page was moved to the Trash (ms). Only the trashed page carries it; its
   * descendants go with it. A trashed page is also `archived`, so clients that do not know
   * the Trash still hide it. See trash.ts.
   */
  deletedAt: z.number().optional(),
  /** User id of whoever moved the page to the Trash. */
  deletedBy: z.string().optional(),
  /** The page's `archived` value before it went to the Trash; restoring puts it back. */
  archivedBeforeTrash: z.boolean().optional(),
  /**
   * Set on meeting pages, which the Meetings calendar lists instead of the tree. A malformed
   * value turns the entry back into a plain page rather than hiding it.
   */
  meeting: MeetingInfo.optional().catch(undefined),
});
export type PageMeta = z.infer<typeof PageMeta>;

/** Teamspace-wide settings, in the workspace doc's `settings` map. */
export const WorkspaceSettings = z.looseObject({
  /**
   * Days a page stays in the Trash before any client purges it. Missing: the default
   * (`DEFAULT_TRASH_RETENTION_DAYS`). Null: never purge automatically.
   */
  trashRetentionDays: z.number().int().positive().nullable().optional().catch(undefined),
  /**
   * Days the relay keeps an image after no page references it. Missing or not one of
   * `IMAGE_RETENTION_CHOICES`: `DEFAULT_IMAGE_RETENTION_DAYS`. The relay validates it again.
   */
  imageRetentionDays: z.number().int().positive().optional().catch(undefined),
});
export type WorkspaceSettings = z.infer<typeof WorkspaceSettings>;

/** Yjs document names: one workspace doc per teamspace, one doc per page, one doc per database. */
export const docName = {
  workspace: (workspaceId: string) => `workspace:${workspaceId}`,
  page: (pageId: string) => `page:${pageId}`,
  database: (databaseId: string) => `database:${databaseId}`,
};
