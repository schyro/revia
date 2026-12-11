import { EmbedTab, FilePanel, useBlockNoteEditor, useDictionary, type FilePanelProps } from "@blocknote/react";

export function LocalImagePanel(props: FilePanelProps) {
  const editor = useBlockNoteEditor();
  const dictionary = useDictionary();
  if (editor.getBlock(props.blockId)?.type === "image") return <FilePanel {...props} />;

  return (
    <FilePanel
      {...props}
      tabs={[{ name: dictionary.file_panel.embed.title, tabPanel: <EmbedTab blockId={props.blockId} /> }]}
    />
  );
}
