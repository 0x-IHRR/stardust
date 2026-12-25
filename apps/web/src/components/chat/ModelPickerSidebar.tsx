import { useUiText } from "~/i18n/useUiText";

import { Toolbar } from "@base-ui/react/toolbar";
import { type ProviderInstanceId } from "@t3tools/contracts";
import { ChevronLeftIcon, ChevronRightIcon, StarIcon } from "~/components/stardust-icons";
import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { observeResize } from "~/lib/observeResize";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import "./composerV9.css";
import {
  isProviderInstancePickerReady,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";

export type ModelPickerTabId = ProviderInstanceId | "favorites" | "all";

function describeUnavailableInstance(entry: ProviderInstanceEntry): string {
  const label = entry.displayName;
  // An unavailable instance (a driver this build lacks or the policy leaves out) says why instead.
  if ((!entry.enabled && entry.isAvailable) || entry.status === "disabled") {
    return `${label}: Disabled in settings.`;
  }
  if (entry.status === "ready" && entry.isAvailable) {
    return label;
  }
  const kind =
    entry.status === "error" ? "Unavailable" : entry.status === "warning" ? "Limited" : "Not ready";
  const msg = entry.snapshot.message?.trim();
  return msg ? `${label}: ${kind}. ${msg}` : `${label}: ${kind}.`;
}

/** One click on ‹ or › moves the strip by this many icons. */
const PAGE_ICONS = 4;

/**
 * The picker's icon strip (DESIGN.md 选模型弹窗 B+): 「常用」 as a star first, then each account's
 * brand logo with its number badge; the full name shows on hover. ‹ and › page through the strip,
 * so ten or more accounts work with a mouse.
 */
export const ModelPickerSidebar = memo(function ModelPickerSidebar(props: {
  selectedInstanceId: ModelPickerTabId;
  onSelectInstance: (instanceId: ModelPickerTabId) => void;
  onFocusSearch: () => void;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  showFavorites?: boolean;
  disabledInstanceIds?: ReadonlySet<ProviderInstanceId>;
  selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId>;
  getDisabledInstanceTooltip?: (entry: ProviderInstanceEntry) => string;
}) {
  const uiText = useUiText();
  const showFavorites = props.showFavorites ?? true;
  const strip = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- enables ‹ › from the strip's scroll position and size
  useLayoutEffect(() => {
    const node = strip.current;
    if (!node) return;
    const update = () => {
      const start = node.scrollLeft <= 1;
      const end = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
      setEdges((previous) =>
        previous.start === start && previous.end === end ? previous : { start, end },
      );
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    const stop = observeResize(node, update);
    return () => {
      node.removeEventListener("scroll", update);
      stop();
    };
  }, [props.instanceEntries.length, showFavorites]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the selected icon in view
  useLayoutEffect(() => {
    const node = strip.current;
    const selected = node?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!node || !selected) return;
    if (selected.offsetLeft < node.scrollLeft) node.scrollLeft = selected.offsetLeft;
    else if (selected.offsetLeft + selected.offsetWidth > node.scrollLeft + node.clientWidth)
      node.scrollLeft = selected.offsetLeft + selected.offsetWidth - node.clientWidth;
  }, [props.selectedInstanceId, props.instanceEntries.length, showFavorites]);

  const page = (direction: 1 | -1) => {
    const node = strip.current;
    if (!node) return;
    const icon = node.querySelector<HTMLElement>("[data-v9-mp-tab]");
    const step = (icon?.offsetWidth ?? 32) + 4;
    node.scrollBy({
      left: direction * step * PAGE_ICONS,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };

  const tab = (input: {
    readonly id: ModelPickerTabId;
    readonly name: string;
    readonly tooltip: string;
    readonly disabled?: boolean;
    readonly focusable?: boolean;
    readonly accentColor?: string | undefined;
    readonly children: ReactNode;
  }) => (
    <SharedTooltipTrigger
      key={input.id}
      render={
        <Toolbar.Button
          data-model-picker-provider={input.id}
          data-provider-accent-color={input.accentColor}
          data-v9-mp-tab
          type="button"
          disabled={input.disabled ?? false}
          focusableWhenDisabled={input.focusable ?? false}
          aria-pressed={props.selectedInstanceId === input.id}
          aria-label={input.name}
          onClick={() => {
            if (!input.disabled) props.onSelectInstance(input.id);
          }}
        />
      }
      label={input.tooltip}
      side="top"
    >
      {input.children}
    </SharedTooltipTrigger>
  );

  return (
    <div data-v9-mp-strip="">
      <button
        type="button"
        data-v9-mp-page="previous"
        aria-label={uiText("Previous")}
        disabled={edges.start}
        tabIndex={-1}
        onClick={() => page(-1)}
      >
        <ChevronLeftIcon aria-hidden strokeWidth={1.9} />
      </button>
      <Toolbar.Root
        ref={strip}
        data-model-picker-sidebar="true"
        data-v9-mp-tabs
        aria-label={uiText("Providers")}
        orientation="horizontal"
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            props.onFocusSearch();
          }
        }}
      >
        {showFavorites
          ? tab({
              id: "favorites",
              name: uiText("Frequent"),
              tooltip: uiText("Frequent"),
              children: <StarIcon data-v9-mp-fav-icon="" aria-hidden strokeWidth={1.9} />,
            })
          : null}
        {props.instanceEntries.map((entry) => {
          const isUnavailable = !isProviderInstancePickerReady(entry);
          const isContextDisabled = props.disabledInstanceIds?.has(entry.instanceId) ?? false;
          const reachable = props.selectableUnavailableInstanceIds?.has(entry.instanceId) ?? false;
          const isDisabled = (isUnavailable && !reachable) || isContextDisabled;
          const tooltip = isUnavailable
            ? describeUnavailableInstance(entry)
            : isContextDisabled
              ? (props.getDisabledInstanceTooltip?.(entry) ?? entry.displayName)
              : entry.displayName;
          return tab({
            id: entry.instanceId,
            name: entry.displayName,
            tooltip,
            disabled: isDisabled,
            focusable: !isDisabled,
            accentColor: entry.accentColor,
            children: (
              <span data-v9-mp-tile="" aria-hidden>
                <ProviderInstanceIcon
                  driverKind={entry.driverKind}
                  displayName={entry.displayName}
                  accentColor={entry.accentColor}
                  acpRegistryAgentId={entry.acpRegistryAgentId}
                  acpRegistryIconUrl={entry.acpRegistryIconUrl}
                  showBadge={shouldShowInstanceBadge(entry, props.instanceEntries)}
                  size="compact"
                  className="size-3.5"
                  iconClassName="size-3.5"
                  badgeClassName="right-[-0.45rem] bottom-[-0.45rem] h-3 min-w-3 px-0.5 text-5xs"
                />
              </span>
            ),
          });
        })}
      </Toolbar.Root>
      <button
        type="button"
        data-v9-mp-page="next"
        aria-label={uiText("Next")}
        disabled={edges.end}
        tabIndex={-1}
        onClick={() => page(1)}
      >
        <ChevronRightIcon aria-hidden strokeWidth={1.9} />
      </button>
    </div>
  );
});
