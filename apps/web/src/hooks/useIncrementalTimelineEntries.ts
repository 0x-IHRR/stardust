import { useLocale, useMessages } from "gt-react";
import { useState } from "react";
import {
  deriveTimelineEntriesFromVisibleTurnItemsWithState,
  type TimelineEntriesInput,
  type TimelineEntriesProjection,
} from "../session-logic";

function sameInput(left: TimelineEntriesInput, right: TimelineEntriesInput): boolean {
  return (
    left.visibleTurnItems === right.visibleTurnItems &&
    left.optimisticMessages === right.optimisticMessages &&
    left.anchoredMessages === right.anchoredMessages &&
    left.attachmentUrlById === right.attachmentUrlById &&
    left.attempts === right.attempts &&
    left.nodes === right.nodes &&
    left.plans === right.plans
  );
}

export function useIncrementalTimelineEntries(
  threadKey: string | null,
  timelineInput: TimelineEntriesInput,
): TimelineEntriesProjection["entries"] {
  // Keyed on the locale: without a GTProvider, useMessages() returns a new function every render.
  const locale = useLocale();
  const resolve = useMessages();
  const input = { ...timelineInput, resolve: timelineInput.resolve ?? resolve };
  const [recent, setRecent] = useState(() => [
    { threadKey, locale, projection: deriveTimelineEntriesFromVisibleTurnItemsWithState(input) },
  ]);
  const previous = recent.find((entry) => entry.threadKey === threadKey && entry.locale === locale);
  if (previous === recent[0] && previous && sameInput(previous.projection.input, input)) {
    return previous.projection.entries;
  }
  const projection = deriveTimelineEntriesFromVisibleTurnItemsWithState(
    input,
    previous?.projection ?? null,
  );
  // Retain the last nonempty timeline through a transient empty detail while reconnecting.
  const keepPrevious = previous !== undefined && projection.entries.length === 0;
  if (!keepPrevious) {
    setRecent([
      { threadKey, locale, projection },
      ...recent
        .filter(
          (entry) => entry !== previous && entry.threadKey !== null && entry.locale === locale,
        )
        .slice(0, 3),
    ]);
  }
  return projection.entries;
}
