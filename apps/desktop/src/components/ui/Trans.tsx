import { Fragment, type ReactNode } from "react";
import { useTranslation, type MessageKey } from "../../lib/i18n";

/** Inserts inline elements into a message in the order used by the active language. */
export function Trans({ messageKey, values }: { messageKey: MessageKey; values: Record<string, ReactNode> }) {
  const t = useTranslation();
  return t(messageKey).split(/\{(\w+)\}/g).map((part, index) =>
    index % 2 === 0 ? part : <Fragment key={index}>{values[part]}</Fragment>,
  );
}
