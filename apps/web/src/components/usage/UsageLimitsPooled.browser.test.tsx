import { testUiLocale } from "../../../test/uiLocale";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

describe("UsageLimitsPooled ChatGPT usage card", () => {
  it("keeps readable and unreadable Codex accounts in separate cards", async () => {
    const native = {
      ...managedChatGpt("codex", "Codex"),
      usageLimits: {
        checkedAt,
        windows: [
          { id: "primary", label: "5h", kind: "session" as const, usedPercent: 27 },
          { id: "secondary", label: "Weekly", kind: "weekly" as const, usedPercent: 60 },
        ],
      },
    };
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              native,
              {
                ...native,
                instanceId: ProviderInstanceId.make("codex_work"),
                displayName: "Codex Work",
                usageLimits: {
                  checkedAt,
                  windows: [
                    { id: "secondary", label: "Weekly", kind: "weekly" as const, usedPercent: 20 },
                  ],
                },
              },
              managedChatGpt("chatgpt_kun", "ChatGPT - 坤"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    const unavailable = screen.getByRole("heading", { name: "ChatGPT - 坤", exact: true });
    await expect.element(unavailable).toBeVisible();
    expect(unavailable.element().closest("[data-codex-quota-unavailable]")?.textContent).toContain(
      "This ChatGPT connection does not expose quota readings.",
    );
    await expect
      .element(screen.getByRole("link", { name: "Manage usage" }))
      .toHaveAttribute("href", CHATGPT_USAGE_URL);
    await expect.element(screen.getByText("Codex Work", { exact: true }).first()).toBeVisible();
    await expect
      .element(screen.getByText("ChatGPT usage", { exact: true }))
      .not.toBeInTheDocument();
  });
});

describe("UsageLimitsPooled next refill", () => {
  it("skips elapsed resets while waiting for refreshed account data", async () => {
    function account(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
      return {
        ...managedChatGpt(instanceId, instanceId),
        driver: ProviderDriverKind.make("grok"),
        usageLimits: {
          checkedAt,
          windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt }],
        },
      };
    }
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              account("Work", 20, "2026-10-25T17:00:00.000Z"),
              account("Personal", 60, "2026-10-25T18:00:00.000Z"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T17:30:00Z")} />,
    );
    await expect.element(screen.getByText("↻ +30%", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("↻ +30% in 30m")).toBeVisible();

    await screen.rerender(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T18:00:00Z")} />,
    );
    await expect.element(screen.getByText(/^↻ \+\d+%$/)).not.toBeInTheDocument();
  });
});

it("only surfaces provider quota notices after enabling and authenticating the account", async () => {
  const cursor = {
    ...managedChatGpt("cursor", "Cursor"),
    driver: ProviderDriverKind.make("cursor"),
    usageLimits: undefined,
  };
  const grok = {
    ...cursor,
    instanceId: ProviderInstanceId.make("grok"),
    driver: ProviderDriverKind.make("grok"),
    displayName: "Grok",
  };
  const codex = managedChatGpt("codex", "Codex test account");
  const page = (providers: ServerProvider[]) => (
    <UsageLimitsPooled
      presentations={
        new Map([
          [
            EnvironmentId.make("desk"),
            { entry: { target: { label: "Desk" } }, serverConfig: { providers } },
          ],
        ])
      }
      now={Date.parse(checkedAt)}
    />
  );
  const signedIn = [cursor, grok, codex];
  await using screen = await render(
    page(signedIn.map((provider) => ({ ...provider, enabled: false }))),
  );
  const assertHidden = () => {
    expect(document.querySelector("[data-usage-cursor-notice]")).toBeNull();
    expect(document.querySelector("[data-usage-no-reading]")).toBeNull();
    expect(document.querySelector("[data-codex-quota-unavailable]")).toBeNull();
  };
  assertHidden();

  for (const status of ["unauthenticated", "unknown"] as const) {
    await screen.rerender(page(signedIn.map((provider) => ({ ...provider, auth: { status } }))));
    assertHidden();
  }

  await screen.rerender(page(signedIn));
  await expect.element(screen.getByText(/Cursor quota is unavailable/)).toBeVisible();
  await expect.element(screen.getByText(/No quota reported by Grok/)).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Codex test account" })).toBeVisible();
});

it("suppresses stale and failed quota predictions while keeping last readings visible", async () => {
  using _locale = testUiLocale("zh-CN");
  const provider = managedChatGpt("sample", "Sample quota");
  const limit = {
    checkedAt,
    windows: [
      {
        id: "weekly",
        kind: "weekly" as const,
        label: "Weekly",
        usedPercent: 90,
        windowDurationMins: 10080,
        resetsAt: "2026-10-26T16:00:00.000Z",
      },
    ],
  };
  for (const unavailable of [undefined, { reason: "probeFailed" as const }]) {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              { ...provider, usageLimits: { ...limit, ...(unavailable ? { unavailable } : {}) } },
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt) + 600001} />,
    );
    const text = screen.container.textContent;
    expect(text).toContain("暂不预测");
    expect(text).not.toContain("部分额度按当前速度会提前用完");
    expect(text).not.toContain("充足");
  }
});

it("gives each Claude login its own card, titled by its instance name", async () => {
  const claude = (instanceId: string, displayName: string, email: string, used: number) => ({
    ...managedChatGpt(instanceId, displayName),
    driver: ProviderDriverKind.make("claudeAgent"),
    auth: { status: "authenticated" as const, email },
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "seven_day",
          kind: "weekly" as const,
          label: "Weekly",
          usedPercent: used,
          windowDurationMins: 10080,
          resetsAt: "2026-10-27T16:00:00.000Z",
        },
      ],
    },
  });
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: {
          providers: [
            claude("sample-sub-a", "Claude 示例甲", "a@example.invalid", 10),
            claude("sample-sub-b", "Claude 示例乙", "b@example.invalid", 60),
          ],
        },
      },
    ],
  ]);
  await using screen = await render(
    <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
  );
  const cards = [...screen.container.querySelectorAll<HTMLElement>("[data-usage-card]")];
  // The classic view uses a heading and the compact card has a distinct front-face title.
  const titles = cards.map(
    (card) => card.querySelector("h2, .usage-limit-brand-name")?.textContent ?? "",
  );
  expect(titles.filter((title) => title.startsWith("Claude 示例甲"))).toHaveLength(1);
  expect(titles.filter((title) => title.startsWith("Claude 示例乙"))).toHaveLength(1);
  expect(cards.filter((card) => card.id.startsWith("usage-limit-claudeAgent:"))).toHaveLength(2);
  if (screen.container.querySelector("[data-lv9-root]")) {
    const remaining = (name: string) =>
      cards[titles.indexOf(name)]
        ?.querySelector("[data-usage-figure] [data-usage-value]")
        ?.getAttribute("data-usage-value");
    expect(remaining("Claude 示例乙")).toBe("40%");
    expect(remaining("Claude 示例甲")).toBe("90%");
  } else {
    const timeline = cards.map((card) => card.textContent ?? "").join("");
    expect(timeline).toContain("Claude 示例乙Lowest remaining 40%");
    expect(timeline).toContain("Claude 示例甲Lowest remaining 90%");
  }
});
