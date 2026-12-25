import { useLayoutEffect, useRef } from "react";

import { animateWorkbenchOnce, workbenchEase } from "../../lib/workbenchMotion";

/**
 * A sentence just sent travels from where it was typed to where it lands. It only moves the bubble,
 * so typing and scrolling carry on, and reduced motion leaves it in place.
 */
export function useSendArrival(messages: ReadonlyArray<{ readonly id: string }>) {
  const seen = useRef<ReadonlySet<string> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the DOM row once when a send first appears
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = new Set(messages.map((message) => message.id));
    const sent = before && messages.findLast((message) => !before.has(message.id));
    if (!sent) return;
    let stop = () => {};
    let tries = 3;
    let frame = 0;
    const play = () => {
      const bubble = document.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(sent.id)}"] [data-user-message-bubble]`,
      );
      const editor = document.querySelector<HTMLElement>('[data-testid="composer-editor"]');
      // The virtual list places a new row a frame or two after it exists.
      if (!bubble || !editor) {
        if (tries > 0) {
          tries = tries - 1;
          frame = requestAnimationFrame(play);
        }
        return;
      }
      const from = editor.getBoundingClientRect();
      const to = bubble.getBoundingClientRect();
      stop = animateWorkbenchOnce(
        bubble,
        [
          { translate: `${from.left - to.left}px ${from.top - to.top}px`, opacity: 0.4 },
          { translate: "0px 0px", opacity: 1 },
        ],
        { duration: 240, easing: workbenchEase },
      );
    };
    play();
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [messages]);
}
