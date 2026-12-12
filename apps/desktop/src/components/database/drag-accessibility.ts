import type { DndContextProps } from "@dnd-kit/core";
import { useLanguage, useTranslation } from "../../lib/i18n";

export function useDragAccessibility(): DndContextProps["accessibility"] {
  const t = useTranslation();
  const language = useLanguage((state) => state.language);
  if (language === "en") return undefined;
  return {
    screenReaderInstructions: { draggable: t("database.drag.instructions") },
    announcements: {
      onDragStart: () => t("database.drag.started"),
      onDragOver: ({ over }) => t(over ? "database.drag.overDropArea" : "database.drag.outsideDropArea"),
      onDragEnd: ({ over }) => t(over ? "database.drag.dropped" : "database.drag.outsideDropArea"),
      onDragCancel: () => t("database.drag.cancelled"),
    },
  };
}
