import { commands } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { SidebarAssistantAvatar } from "./SidebarAssistantAvatar";

const bot = { id: "bot-chief", name: "星尘总管家", isChief: true };

it("plays the waiting ring once and keeps the amber badge after it ends", async () => {
  await using _view = await render(<SidebarAssistantAvatar bot={bot} state="waiting" />, {
    router: false,
  });
  const ring = document.querySelector(".sidebar-assistant-avatar .ring")!;
  const badge = document.querySelector(".sidebar-assistant-avatar .badge")!;
  expect(getComputedStyle(ring).animationIterationCount).toBe("1");
  const ping = ring.getAnimations()[0]!;
  ping.finish();
  expect(getComputedStyle(ring).opacity).toBe("0");
  expect(ring.getAnimations()[0]).toBe(ping);
  expect(getComputedStyle(badge).opacity).toBe("1");
});

it("keeps the static thinking dots and waiting badge with reduced motion", async () => {
  await commands.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  try {
    await using _view = await render(
      <>
        <SidebarAssistantAvatar bot={bot} state="thinking" />
        <SidebarAssistantAvatar bot={bot} state="waiting" />
      </>,
      { router: false },
    );
    for (const avatar of document.querySelectorAll(".sidebar-assistant-avatar")) {
      expect(avatar.getAnimations({ subtree: true })).toHaveLength(0);
    }
    expect(getComputedStyle(document.querySelector(".sidebar-assistant-avatar .d3")!).opacity).toBe(
      "1",
    );
    expect(
      getComputedStyle(document.querySelector('[data-assistant-mascot-state="waiting"] .badge')!)
        .opacity,
    ).toBe("1");
  } finally {
    await commands.emulateMediaFeatures([]);
  }
});
