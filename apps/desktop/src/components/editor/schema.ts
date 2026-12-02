import { BlockNoteSchema, defaultInlineContentSpecs } from "@blocknote/core";
import { MentionSpec } from "./Mention";

/** Default blocks and styles, plus the inline `mention` content type. */
export const editorSchema = BlockNoteSchema.create({
  inlineContentSpecs: { ...defaultInlineContentSpecs, mention: MentionSpec },
});
