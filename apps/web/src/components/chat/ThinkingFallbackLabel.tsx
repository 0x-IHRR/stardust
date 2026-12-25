import { useEffect, useState, type ReactNode } from "react";

const phrases = ["顺着星光看", "把这句话转一转", "在轨道上停一下", "星星还亮着", "慢慢掂量"];
const fadeMs = 160;
const intervalMs = 10_000;
type LabelState = { phrase: string | null; fading: boolean };
const initial: LabelState = { phrase: null, fading: false };

export function observeThinkingLabel(
  preference: MediaQueryList,
  update: (state: LabelState) => void,
) {
  let timer: ReturnType<typeof setTimeout>;
  const restart = () => {
    clearTimeout(timer);
    update(initial);
    if (preference.matches) return;

    let index = 0;
    let phrase: string | null = null;
    const fade = () => {
      update({ phrase, fading: true });
      timer = setTimeout(() => {
        phrase = phrases[index++]!;
        update({ phrase, fading: false });
        if (index < phrases.length) timer = setTimeout(fade, intervalMs - fadeMs);
      }, fadeMs);
    };
    timer = setTimeout(fade, intervalMs - fadeMs);
  };

  restart();
  preference.addEventListener("change", restart);
  return () => {
    clearTimeout(timer);
    preference.removeEventListener("change", restart);
  };
}

export function shouldRotateThinkingLabel(
  live: boolean,
  locale: string,
  specificLabel: string | null | undefined,
) {
  return live && locale.startsWith("zh") && specificLabel == null;
}

export function ThinkingFallbackLabel({
  label,
  children,
}: {
  label: string;
  children: (label: ReactNode) => ReactNode;
}) {
  const [{ phrase, fading }, setState] = useState(initial);
  useEffect(
    () => observeThinkingLabel(window.matchMedia("(prefers-reduced-motion: reduce)"), setState),
    [],
  );
  return children(
    <span
      className="motion-safe:transition-opacity motion-safe:duration-[160ms]"
      style={{ opacity: fading ? 0 : 1 }}
    >
      {phrase ?? label}
    </span>,
  );
}
