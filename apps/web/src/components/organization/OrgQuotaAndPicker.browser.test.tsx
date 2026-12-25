import { ProviderDriverKind, ProviderInstanceId, type OrgBot } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { applyThemePalette } from "~/themePalette";

async function shoot(name: string) {
  const dir = import.meta.env.VITE_ORG_SHOTS;
  if (!dir) return;
  for (const appearance of ["dark", "light"] as const) {
    document.documentElement.classList.toggle("dark", appearance === "dark");
    applyThemePalette("stardust", appearance);
    // oxlint-disable-next-line t3code/no-real-time-wait-in-tests, t3code/no-frame-waits-in-browser-tests -- screenshot mode only: lets the theme repaint before the capture
    await new Promise((resolve) => setTimeout(resolve, 250));
    await page.screenshot({
      path: `${dir === "1" ? "__org_shots__" : dir}/${name}-${appearance}.png`,
      animations: "disabled",
    });
  }
  document.documentElement.classList.remove("dark");
}
import "~/index.css";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { QuotaTopbarView, type QuotaBotUsage, type QuotaRules } from "../usage/QuotaTopbar";
import { DEFAULT_QUOTA_PREFERENCES, type QuotaAccount } from "../usage/quotaTopbarModel";
import { orgUsageSummary } from "./orgLogic";
import { sampleOrgSnapshot } from "./orgFixtures";

const upserts = vi.hoisted(() => [] as OrgBot[]);
vi.mock(import("../../state/organization"), async (original) => ({
  ...(await original()),
  useOrgCommands: () =>
    ({
      upsertBot: async (bot: OrgBot) => {
        upserts.push(bot);
        return { ok: true as const, value: {} };
      },
    }) as never,
}));

import { OrgPickerBotSection } from "./OrgPickerBotSection";

const now = Date.parse("2026-12-03T08:20:00");
const account = (
  id: string,
  driver: string,
  label: string,
  usedPercent: number,
  instanceId: string,
): QuotaAccount => ({
  id,
  label,
  title: label,
  name: "",
  instances: [
    { environmentId: "env-local" as never, instanceId: ProviderInstanceId.make(instanceId) },
  ],
  driver: ProviderDriverKind.make(driver),
  alias: "1",
  connected: true,
  failed: false,
  limits: {
    checkedAt: new Date(now).toISOString(),
    windows: [
      {
        id: "short",
        kind: "session",
        label: "5h",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: new Date(now + 3_600_000).toISOString(),
      },
    ],
  },
});
const accounts = [
  account("a", "claudeAgent", "Claude", 16, "claudeAgent"),
  account("b", "codex", "Codex", 38, "codex"),
  account("c", "claudeAgent", "Claude 2", 38, "claude-2"),
];

function Capsule({
  bots,
  rules,
  shown = accounts,
}: {
  readonly bots: QuotaBotUsage | null;
  readonly rules: QuotaRules;
  readonly shown?: readonly QuotaAccount[];
}) {
  const [prefs, setPrefs] = useState(DEFAULT_QUOTA_PREFERENCES);
  return (
    <div style={{ containerType: "inline-size", containerName: "quota-header", width: "100%" }}>
      <QuotaTopbarView
        accounts={shown}
        now={now}
        preferences={prefs}
        onPreferences={setPrefs}
        onRefresh={() => {}}
        onUsage={() => {}}
        bots={bots}
        rules={rules}
      />
    </div>
  );
}

const rulesWith = (calls: string[], pause: boolean | null = true): QuotaRules => ({
  pauseLowPriority: pause,
  onPauseLowPriority: (value) => calls.push(`pause:${value}`),
});

describe("quota capsule, organization parts", () => {
  it("appends the overnight segment, folds 谁在用 under its total and only offers the low-priority rule", async () => {
    await page.viewport(1280, 800);
    const calls: string[] = [];
    const bots = orgUsageSummary(sampleOrgSnapshot(now));
    await using screen = await render(<Capsule bots={bots} rules={rulesWith(calls)} />);
    const chip = screen.getByRole("button", { name: "夜间 Bot 用量 $3.2" });
    await expect.element(chip).toBeVisible();
    await userEvent.click(chip);

    // Every quota source keeps its own row; accounts are not listed a second time.
    await vi.waitFor(() =>
      expect(page.getByRole("group").elements().length).toBeGreaterThanOrEqual(2),
    );
    expect(page.getByRole("region", { name: "用哪个账号" }).elements()).toHaveLength(0);

    // Folded by default, with the total in the header.
    const section = page.getByRole("region", { name: "谁在用（今天）" });
    await expect.element(section).toBeVisible();
    const head = section.getByRole("button", { name: /谁在用（今天）/ });
    await expect.element(head).toHaveAttribute("aria-expanded", "false");
    expect(head.element().textContent).toContain("Bot 今日 $4.9 / $10");
    expect(section.element().textContent).not.toContain("你自己的会话");

    const rules = page.getByRole("region", { name: "额度规则" });
    await expect.element(rules).toBeVisible();
    expect(rules.getByRole("switch").elements()).toHaveLength(1);
    expect(rules.getByRole("switch", { name: "额度不够时自动换号" }).elements()).toHaveLength(0);
    await shoot("quota-popover");

    await userEvent.click(head);
    await expect.element(head).toHaveAttribute("aria-expanded", "true");
    await vi.waitFor(() => {
      const text = section.element().textContent ?? "";
      expect(text).toContain("你自己的会话$2.1");
      expect(text).toContain("巡检与雷达$3.2");
      expect(text).toContain("Bot 预算");
      expect(text).toContain("$4.9 / $10");
    });
    await shoot("quota-popover-expanded");

    await userEvent.click(rules.getByRole("switch", { name: "快用完时先暂停低优先级职责" }));
    expect(calls).toEqual(["pause:false"]);
  });

  it("hides the segment when Bots spent nothing overnight", async () => {
    await using screen = await render(
      <Capsule
        bots={{ overnight: 0, botsToday: 0, budget: null, rows: [] }}
        rules={rulesWith([])}
      />,
    );
    expect(screen.container.querySelector("[data-quota-bots]")).toBeNull();
  });

  it("omits the rule section when no organization is live", async () => {
    await using screen = await render(<Capsule bots={null} rules={rulesWith([], null)} />);
    await userEvent.click(page.getByRole("button", { name: /Claude/ }).first());
    const rules = page.getByRole("region", { name: "额度规则" });
    expect(rules.elements()).toHaveLength(0);
    expect(page.getByRole("region", { name: "谁在用（今天）" }).elements()).toHaveLength(0);
  });
});

describe("Bot thread model question", () => {
  it("asks whether a model change in a Bot thread becomes the Bot's default", async () => {
    const chief = sampleOrgSnapshot(now).bots.find((bot) => bot.isChief)!;
    const sonnet = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-5-5",
    };
    await using screen = await render(<OrgPickerBotSection bot={chief} selection={sonnet} />);
    await vi.waitFor(() =>
      expect(screen.container.textContent).toContain(
        "这是「星尘总管家」的会话：改动只对本会话生效",
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: "设为总管家默认" }));
    await vi.waitFor(() => expect(upserts.at(-1)?.modelSelection).toEqual(sonnet));
    await expect.element(screen.getByRole("button", { name: "已是总管家默认" })).toBeDisabled();
  });
});

describe("composer model picker in a Bot thread", () => {
  it("keeps the plain card in a Bot thread: no 自动选择, no 用哪个账号, with the Bot badge and question", async () => {
    await page.viewport(1280, 900);
    const provider = (instanceId: string) => ({
      instanceId: ProviderInstanceId.make(instanceId),
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    });
    const entries = deriveProviderInstanceEntries([
      provider("claudeAgent"),
      { ...provider("claude-2"), displayName: "Claude 82 号" } as never,
    ]);
    const options = new Map(
      entries.map((entry) => [
        entry.instanceId,
        [
          { slug: "claude-opus-5-5", name: "Claude Opus 5.5" },
          { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        ],
      ]),
    );
    const chief = sampleOrgSnapshot(now).bots.find((bot) => bot.isChief)!;
    const picks: string[] = [];
    await using screen = await render(
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={ProviderInstanceId.make("claudeAgent")}
        model="claude-opus-5-5"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        isComposerOwned
        chipBadge="Bot 设定"
        extraFooter={<OrgPickerBotSection bot={chief} selection={chief.modelSelection} />}
        onInstanceModelChange={(instanceId, model) => picks.push(`${instanceId}/${model}`)}
      />,
    );
    await vi.waitFor(() =>
      expect(screen.container.querySelector("[data-model-chip-badge]")?.textContent).toBe(
        "Bot 设定",
      ),
    );
    await screen.container
      .querySelector<HTMLElement>('[data-chat-provider-model-picker="true"]')!
      .click();
    await expect.element(page.getByPlaceholder("Search models...")).toBeVisible();
    expect(document.querySelector("[data-auto-routing-row]")).toBeNull();
    expect(page.getByRole("switch", { name: "自动按任务选模型" }).elements()).toHaveLength(0);
    expect(page.getByRole("region", { name: "用哪个账号" }).elements()).toHaveLength(0);
    expect(document.querySelector("[data-model-account-section]")).toBeNull();
    expect(page.getByRole("switch", { name: "额度不够自动换" }).elements()).toHaveLength(0);
    await expect.element(page.getByRole("region", { name: "Bot 模型设定" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "已是总管家默认" })).toBeDisabled();
    await shoot("model-picker");
    await userEvent.click(page.getByRole("option", { name: /Sonnet 5\.5/ }));
    expect(picks).toEqual(["claudeAgent/claude-sonnet-5-5"]);
  });
});
