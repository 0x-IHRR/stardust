import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { runtimeModeConfig } from "./runtimeModeConfig";
import { testUiLocale } from "../../../test/uiLocale";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "./ComposerModelEffort";
import type { TraitsSelectionInput } from "./TraitsPicker";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Column() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = traitsInput(options, (next) => setOptions(next ?? []));
  return (
    <>
      <div data-model-picker-effort>
        <ComposerEffortColumn traits={traits} />
      </div>
      <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>
    </>
  );
}

it("draws an agent's reasoning as bars and keeps its mode out of the levels", async () => {
  await using screen = await render(<Column />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");

  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  await expect.element(slider).toHaveAttribute("aria-valuemax", "2");
  // The 168×24 capsule (DESIGN.md 推理条), labelled 推理 with a lightbulb.
  const band = slider.element().querySelector(".gx-ch")!;
  expect(band.getBoundingClientRect().height).toBe(24);
  expect(band.getBoundingClientRect().width).toBe(168);
  expect(slider.element().querySelector(".gx-thumb .gx-star")).not.toBeNull();
  expect(
    slider.element().closest(".gx")!.querySelector('.gx-t svg[data-stardust-icon="lightbulb"]'),
  ).not.toBeNull();
  await expect.element(screen.getByRole("radio", { name: "Plan" })).not.toBeInTheDocument();

  await userEvent.tab();
  await expect.element(slider).toHaveFocus();
  const firstOther = screen.getByRole("button", { name: "Session Mode: Bypass Permissions" });
  (firstOther.element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowDown}");
  const speed = screen.getByRole("button", { name: "Speed: Standard" });
  await expect.element(speed).toHaveFocus();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitemradio", { name: "Standard" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect.element(speed).toHaveFocus();

  await userEvent.click(screen.getByText("Auto-approve tools"));
  await expect
    .element(screen.getByRole("switch", { name: "Auto-approve tools" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("selects reasoning levels with keyboard arrows and Home and End", async () => {
  await using screen = await render(<Column />, { router: false });
  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  await userEvent.tab();
  await expect.element(slider).toHaveFocus();
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");

  await userEvent.keyboard("{ArrowDown}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.keyboard("{Home}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  await expect.element(slider).toHaveFocus();
});

it("follows a held pointer between stops and settles on the selected level after release", async () => {
  await using screen = await render(<Column />, { router: false });
  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  const stage = slider.element() as HTMLElement;
  const thumb = stage.querySelector(".gx-thumb")!;
  const width = stage.getBoundingClientRect().width;
  const x = Math.round(width * 0.44);
  const thumbCenter = () => {
    const box = thumb.getBoundingClientRect();
    return box.left + box.width / 2 - stage.getBoundingClientRect().left;
  };
  const eye = stage.querySelector("[data-eye] path")!;
  let heldExpression: string | null;
  await userEvent.hover(slider, { position: { x: 12, y: 12 } });
  await commands.pointerDown();
  try {
    await userEvent.hover(slider, { position: { x, y: 12 } });
    await expect.poll(thumbCenter).toBeCloseTo(x, 0);
    heldExpression = eye.getAttribute("d");
    await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  } finally {
    await commands.pointerUp();
  }
  await expect.poll(thumbCenter).toBeCloseTo(width / 2, 0);
  // The same High selection has a different face between stops than at its detent.
  expect(eye.getAttribute("d")).not.toEqual(heldExpression);
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await expect.element(slider).toHaveFocus();
});

it("keeps the full reasoning label visible at the model picker's width", async () => {
  const container = document.createElement("div");
  container.style.cssText = "box-sizing:border-box;width:386px;padding:12px";
  await using screen = await render(<Column />, { container, router: false });
  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  const row = slider.element().closest(".gx")!;
  const label = row.querySelector(".gx-t") as HTMLElement;
  const value = row.querySelector(".gx-v") as HTMLElement;
  expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth + 1);
  expect(value.scrollWidth).toBeLessThanOrEqual(value.clientWidth + 1);
  expect(slider.element().querySelector(".gx-ch")!.getBoundingClientRect().width).toBe(168);
});

it("moves the reasoning slider with transform only and stands still under reduced motion", async () => {
  await using screen = await render(<Column />, { router: false });
  const stage = screen.getByRole("slider", { name: "Reasoning effort" }).element() as HTMLElement;
  const style = (selector: string) => getComputedStyle(stage.querySelector(selector)!);
  // Two drifting star layers and a sheen about every 2.6s; the thumb and the rest of the track
  // move by transform, so nothing resizes on a level change.
  expect(style('.gx-stars[data-layer="near"]').animationName).toBe("gx-drift-near");
  expect(style('.gx-stars[data-layer="far"]').animationName).toBe("gx-drift-far");
  expect(style(".gx-sheen").animationName).toBe("gx-sweep");
  expect(style(".gx-sheen").animationDuration).toBe("2.6s");
  expect(style(".gx-thumb").transitionProperty).toBe("transform");
  expect(style(".gx-rest").transitionProperty).toBe("transform");
  const fillWidth = stage.querySelector(".gx-fill")!.getBoundingClientRect().width;
  await userEvent.click(stage);
  await userEvent.keyboard("{End}");
  expect(stage.querySelector(".gx-fill")!.getBoundingClientRect().width).toBe(fillWidth);
  await commands.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  try {
    for (const selector of [".gx-stars", ".gx-sheen", ".gx-thumb", ".gx-rest"]) {
      expect(style(selector).animationName, selector).toBe("none");
      expect(Number.parseFloat(style(selector).transitionDuration), selector).toBe(0);
    }
  } finally {
    await commands.emulateMediaFeatures([]);
  }
});

it("keeps Standard and Fast beside permissions and changes only the chosen tier", async () => {
  using _locale = testUiLocale("zh-CN");
  const available = [
    {
      slug: "test-tier",
      name: "Test tier",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "serviceTier",
            label: "Speed",
            type: "select",
            currentValue: "default",
            options: [
              { id: "default", label: "Standard", isDefault: true },
              { id: "fast", label: "Fast" },
            ],
          },
        ],
      }),
    },
  ];
  const changes: string[] = [];
  function Card() {
    const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
    const traits = {
      ...traitsInput(options, (next) => setOptions(next ?? [])),
      provider: ProviderDriverKind.make("codex"),
      instanceId: ProviderInstanceId.make("codex"),
      models: available,
      model: "test-tier",
    };
    return (
      <div style={{ width: "274px" }}>
        <ComposerPickerFooter
          traits={traits}
          runtimeMode="auto"
          runtimeModeOptions={(["full-access", "auto", "approval-required"] as const).map(
            (mode) => ({ mode, ...runtimeModeConfig[mode] }),
          )}
          onRuntimeModeChange={(mode) => changes.push(mode)}
        />
        <output data-selected-fast="">
          {String(describeComposerEffort(traits, "bars", "sm").fast ?? false)}
        </output>
      </div>
    );
  }
  await using screen = await render(<Card />, { router: false });
  const root = screen.container;
  const speed = root.querySelector<HTMLElement>("[data-picker-speed]")!;
  const permissions = root.querySelector<HTMLElement>("[data-composer-permissions-segment]")!;
  const warning = root.querySelector<HTMLElement>("[data-picker-fast-cost]")!;
  expect(permissions.innerText.replace(/\s/g, "")).toBe("完全自动审批");
  expect(permissions.getBoundingClientRect().right).toBeLessThanOrEqual(
    root.getBoundingClientRect().left + 274,
  );
  expect(speed.getBoundingClientRect().top).toBeCloseTo(permissions.getBoundingClientRect().top, 0);
  expect(speed.getBoundingClientRect().right).toBeLessThan(
    permissions.getBoundingClientRect().left,
  );
  expect(speed.querySelector('[aria-checked="true"]')?.textContent).toContain("标准");
  expect(getComputedStyle(warning).display).toBe("none");
  await userEvent.click(speed.querySelector<HTMLElement>("[data-speed-fast]")!);
  expect(root.querySelector("[data-selected-fast]")?.textContent).toBe("true");
  expect(getComputedStyle(warning).display).not.toBe("none");
  expect(
    permissions
      .querySelector('[aria-checked="true"]')
      ?.getAttribute("data-composer-permission-option"),
  ).toBe("auto");
  expect(changes).toEqual([]);
  await userEvent.click(speed.querySelector<HTMLElement>('[role="radio"]:not([data-speed-fast])')!);
  expect(root.querySelector("[data-selected-fast]")?.textContent).toBe("false");
  expect(getComputedStyle(warning).display).toBe("none");
});
