/**
 * Config of the inline `mention` content type, shared by the editor's React spec and the
 * headless spec used for export and import, so both read and write the same Yjs nodes.
 */
export const mentionConfig = {
  type: "mention",
  propSchema: {
    kind: { default: "person", values: ["person", "page"] },
    id: { default: "" },
    mentionId: { default: "" },
    by: { default: "" },
    at: { default: 0 },
  },
  content: "none",
} as const;
