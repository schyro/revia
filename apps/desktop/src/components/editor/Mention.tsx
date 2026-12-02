import { createReactInlineContentSpec } from "@blocknote/react";
import { useNavigate } from "@tanstack/react-router";
import { FileText, SquareKanban } from "lucide-react";
import { memberAvatar, useMembers } from "../../lib/members";
import { usePage } from "../../lib/workspace";

const chip = "mx-px inline-flex max-w-full items-center gap-1 rounded px-1 align-baseline leading-[inherit]";

function PersonMention({ id }: { id: string }) {
  const members = useMembers();
  const { login } = memberAvatar(members, id);
  return <span className={`${chip} bg-accent/10 font-medium text-accent`}>@{login}</span>;
}

function PageMention({ id }: { id: string }) {
  const page = usePage(id);
  const navigate = useNavigate();
  const available = page !== undefined && !page.archived;
  const Icon = page?.kind === "database" ? SquareKanban : FileText;
  const title = page?.title.trim() ? page.title : "Untitled";

  if (!available) {
    return (
      <span className={`${chip} text-muted line-through`}>
        <FileText className="size-[0.9em] shrink-0" />
        <span className="truncate">{page ? title : "Unknown page"}</span>
      </span>
    );
  }
  return (
    <span
      role="link"
      tabIndex={-1}
      onClick={() => void navigate({ to: "/p/$pageId", params: { pageId: id } })}
      className={`${chip} cursor-pointer bg-hover hover:bg-line`}
    >
      {page.icon ? <span className="shrink-0">{page.icon}</span> : <Icon className="size-[0.9em] shrink-0 text-muted" />}
      <span className="truncate underline decoration-line-strong underline-offset-2">{title}</span>
    </span>
  );
}

/** Inline @mention of a person or a page. The props are read by `extractPageText` in `@revia/core`. */
export const MentionSpec = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: {
      kind: { default: "person", values: ["person", "page"] },
      id: { default: "" },
      mentionId: { default: "" },
      by: { default: "" },
      at: { default: 0 },
    },
    content: "none",
  } as const,
  {
    render: ({ inlineContent }) =>
      inlineContent.props.kind === "page" ? (
        <PageMention id={inlineContent.props.id} />
      ) : (
        <PersonMention id={inlineContent.props.id} />
      ),
  },
);
