import { BlockNoteEditor, BlockNoteSchema, createInlineContentSpec, defaultInlineContentSpecs } from "@blocknote/core";
import { mentionConfig } from "../../components/editor/mention-config";

/** The editor schema with a DOM-only `mention` spec, so it works outside React and the router. */
const MentionPlainSpec = createInlineContentSpec(mentionConfig, {
  render: (inlineContent) => {
    const span = document.createElement("span");
    span.textContent = inlineContent.props.kind === "page" ? "page" : "@";
    return { dom: span };
  },
});

export const headlessSchema = BlockNoteSchema.create({
  inlineContentSpecs: { ...defaultInlineContentSpecs, mention: MentionPlainSpec },
});

export type HeadlessEditor = BlockNoteEditor<
  typeof headlessSchema.blockSchema,
  typeof headlessSchema.inlineContentSchema,
  typeof headlessSchema.styleSchema
>;

let editor: HeadlessEditor | null = null;

/** A never-mounted editor used to convert between Yjs fragments, blocks and Markdown. */
export function headlessEditor(): HeadlessEditor {
  editor ??= BlockNoteEditor.create({ schema: headlessSchema });
  return editor;
}

/** A block of the editor schema, as BlockNote's JSON. */
export type HeadlessBlock = ReturnType<HeadlessEditor["tryParseMarkdownToBlocks"]>[number];
