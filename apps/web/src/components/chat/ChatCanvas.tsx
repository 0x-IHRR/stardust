import type { ThreadDetailsCardSize } from "./threadDetailsCardLayout";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { useStore } from "zustand";
import { ChatCanvasContext } from "./ChatCanvasContext";
import type { ChatCanvasPreview } from "./chatCanvasLayout";
import {
  resolveChatCanvasModel,
  selectCanvasMeasurements,
  type ChatCanvasMeasurements,
  type ChatCanvasStore,
} from "./canvasStore";
import { selectThreadPanelOpen, useRightPanelStore } from "../../rightPanelStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";
import type { ScopedThreadRef } from "@t3tools/contracts";

// Decide inspector placement once for the destination width. The flex slots still move
// continuously. Without this, the inspector can start a second slide mid-transition.
function settledDeskWidth(canvas: HTMLElement, width: number): number {
  const column = canvas.closest("[data-chat-column]");
  const desk = column?.parentElement;
  if (!desk?.hasAttribute("data-desk-window")) return width;
  const shell = desk.closest<HTMLElement>('[data-panel-animations="true"]');
  if (!shell || shell.hasAttribute("data-sidebar-drag-state")) return width;
  const gap = shell.querySelector<HTMLElement>(
    ':scope > [data-slot="sidebar"][data-side="left"] > [data-slot="sidebar-gap"]',
  );
  let result = width;
  if (gap && gap.getClientRects().length > 0) {
    const target =
      shell.dataset.sidebarState === "expanded"
        ? Number.parseFloat(shell.style.getPropertyValue("--sidebar-width"))
        : 0;
    if (Number.isFinite(target)) result += gap.getBoundingClientRect().width - target;
  }
  const tools = desk.querySelector<HTMLElement>(
    ':scope > [data-preview-panel-mode="inline"][data-preview-panel-maximized="false"]',
  );
  const surface = tools?.querySelector<HTMLElement>(":scope > [data-inline-panel-motion]");
  if (tools && surface) {
    const target = surface.dataset.inlinePanelMotion === "open" ? surface.offsetWidth : 0;
    result += tools.getBoundingClientRect().width - target;
  }
  return Math.max(0, Math.round(result));
}

export function ChatCanvas({
  store,
  threadRef,
  preview,
  composerOverlayElement,
  detailsCardTopInset = 0,
  detailsCardSize = null,
  detailsCardSuppressed = false,
  rightPanelOpen,
  children,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style" | "ref"> & {
  store: ChatCanvasStore;
  /** Beside the canvas, so it decides which remembered width the first layout uses. */
  rightPanelOpen: boolean;
  /** The thread whose details card sits on the canvas; other threads' measurements are stale. */
  threadRef: ScopedThreadRef | null;
  /** The thread's mini player while it renders on this canvas. */
  preview: ChatCanvasPreview | null;
  composerOverlayElement: HTMLElement | null;
  detailsCardTopInset?: number;
  /** The details card's width and edge gap when not the default (the workbench's light card). */
  detailsCardSize?: ThreadDetailsCardSize | null;
  /** The workbench's right card has nothing to show: its width goes back to the conversation. */
  detailsCardSuppressed?: boolean;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const widthProbeRef = useRef<HTMLDivElement | null>(null);
  const htmlPreviewWidthProbeRef = useRef<HTMLDivElement | null>(null);
  const [timelineElement, registerTimeline] = useState<HTMLElement | null>(null);
  const measurements = useStore(store, (state) => selectCanvasMeasurements(state, rightPanelOpen));
  const detailsCardMeasurement = useStore(store, (state) => state.detailsCardMeasurement);
  const docked = detailsCardSize?.gap === 0 && !preview;
  const publishMeasurements = useStableCallback((next: ChatCanvasMeasurements) => {
    store.getState().setMeasurements(next, rightPanelOpen);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes canvas, find bar and timeline resizes and writes the measurements to the canvas store
  useLayoutEffect(() => {
    const element = elementRef.current;
    const probe = widthProbeRef.current;
    const htmlPreviewProbe = htmlPreviewWidthProbeRef.current;
    if (!element || !probe || !htmlPreviewProbe) return;
    const findBar =
      detailsCardTopInset > 0 ? element.querySelector<HTMLElement>("[data-thread-find-bar]") : null;
    const measure = () => {
      const canvasBounds = element.getBoundingClientRect();
      const width = docked ? settledDeskWidth(element, canvasBounds.width) : element.clientWidth;
      const findBarBounds = findBar?.getBoundingClientRect();
      const styles = getComputedStyle(probe);
      publishMeasurements({
        findBar:
          detailsCardTopInset > 0
            ? {
                left: findBarBounds ? findBarBounds.left - canvasBounds.left : 0,
                right: findBarBounds ? findBarBounds.right - canvasBounds.left : 0,
                bottom: findBarBounds ? findBarBounds.bottom - canvasBounds.top : 0,
              }
            : null,
        width,
        narrowestWidth: width,
        height: element.clientHeight,
        padding: Number.parseFloat(styles.paddingLeft),
        maxChatWidth: Number.parseFloat(styles.width),
        maxHtmlPreviewWidth: Number.parseFloat(getComputedStyle(htmlPreviewProbe).width),
        minChatWidth: Number.parseFloat(styles.minWidth),
        composerHeight: composerOverlayElement?.getBoundingClientRect().height ?? 0,
        timelineGutter: timelineElement
          ? (timelineElement.offsetWidth - timelineElement.clientWidth) / 2
          : 0,
      });
    };
    measure();
    const observed: Element[] = [element, probe, htmlPreviewProbe];
    if (findBar) observed.push(findBar);
    if (composerOverlayElement) observed.push(composerOverlayElement);
    if (timelineElement) observed.push(timelineElement);
    return observeResize(observed, measure);
  }, [publishMeasurements, composerOverlayElement, timelineElement, detailsCardTopInset, docked]);
  const detailsCardInlineOpen = useRightPanelStore((state) =>
    threadRef === null || detailsCardSuppressed
      ? false
      : selectThreadPanelOpen(state.threadPanelVisibilityByThreadKey, threadRef, "inline"),
  );
  const measureDetailsCard = store.getState().measureDetailsCard;
  const { model, context } = useMemo(() => {
    const model = resolveChatCanvasModel({
      measurements,
      detailsCardMeasurement,
      threadRef,
      preview,
      detailsCardInlineOpen,
      detailsCardSize,
    });
    return {
      model,
      context: {
        container: model.container,
        lane: model.lane,
        layout: model.layout,
        previewKey: preview?.key ?? null,
        registerTimeline,
        measureDetailsCard,
        detailsCardTopInset: model.detailsCardTopInset,
        preferredDetailsCard: model.preferredDetailsCard,
        detailsCardPlacement: model.detailsCardPlacement,
      },
    };
  }, [
    measurements,
    detailsCardMeasurement,
    threadRef,
    preview,
    detailsCardInlineOpen,
    detailsCardSize,
    measureDetailsCard,
  ]);
  const { layout } = context;
  const htmlPreviewLane =
    layout.htmlPreview.width > layout.chat.width
      ? {
          "--html-preview-lane-offset": `${layout.htmlPreview.left - layout.chat.left}px`,
          "--html-preview-lane-width": `${layout.htmlPreview.width}px`,
        }
      : null;
  return (
    <ChatCanvasContext value={context}>
      <div
        {...props}
        ref={elementRef}
        data-chat-canvas
        data-preview-overlaps-chat={layout.overlapsChat || undefined}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        style={
          {
            "--chat-timeline-gutter": `${measurements.timelineGutter}px`,
            "--chat-lane-inset-start": `${layout.chat.insetStart}px`,
            "--chat-lane-inset-end": `${layout.chat.insetEnd}px`,
            ...(model.bannerMaxWidth === null
              ? {}
              : { "--chat-banner-max-width": `${model.bannerMaxWidth}px` }),
            ...(detailsCardSize && model.detailsCardPlacement
              ? {
                  "--workdesk-inline-card-clearance": `${model.detailsCardPlacement.width + model.detailsCardPlacement.right + detailsCardSize.gap}px`,
                }
              : {}),
            ...htmlPreviewLane,
          } as CSSProperties
        }
      >
        <div
          ref={widthProbeRef}
          aria-hidden
          className="pointer-events-none invisible absolute h-0 w-(--chat-content-max-width) min-w-[40rem] box-content ps-3 sm:ps-12"
        />
        <div
          ref={htmlPreviewWidthProbeRef}
          aria-hidden
          className="pointer-events-none invisible absolute h-0 w-(--html-preview-max-width)"
        />
        {children}
      </div>
    </ChatCanvasContext>
  );
}
