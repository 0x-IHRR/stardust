import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  DEFAULT_AUTO_SHELF_HOURS,
  type AutoShelfHoursOption,
  type BotAccent,
  type OrcaBot,
} from "./orcaBotLogic";

export type OrcaRailTab = "overview" | "org" | "tasks" | "projects" | "duties";

export type OrcaCommandPanel =
  | null
  | {
      readonly kind: "chief";
      readonly botId?: string;
      readonly itemId?: string;
      readonly decisionId?: string;
      readonly all?: boolean;
    }
  | { readonly kind: "overview" }
  | { readonly kind: "inbox" }
  | { readonly kind: "tasks" }
  | { readonly kind: "automations"; readonly taskId?: string }
  | { readonly kind: "skills" }
  | { readonly kind: "team"; readonly create?: boolean }
  | { readonly kind: "bot"; readonly botId: string };

export interface NewBotInput {
  readonly name: string;
  readonly avatar: string;
  readonly accent: BotAccent;
  readonly role: string;
  readonly soul: string;
  readonly memory: string;
  readonly projectKeys: readonly string[];
  readonly keywords: readonly string[];
}

export const CHIEF_BOT_ID = "bot-chief";

/** The chief butler plans and dispatches on Claude Opus 5.5: terse, decisive orchestration. Workers keep auto routing. */
export const CHIEF_BUTLER_MODEL = { driver: "claudeAgent", model: "claude-opus-5-5" } as const;

const DEFAULT_BOTS: readonly OrcaBot[] = [
  {
    id: CHIEF_BOT_ID,
    name: "星尘总管家",
    avatar: "星",
    accent: "violet",
    isChief: true,
    primaryThreadKey: null,
    role: "统筹全局任务、协调下属岗位 Bot、盯进度并在关键卡点提醒你拍板",
    soul: "拆分任务并核实结果，外发或删除前先确认。",
    memory: "优先汇报需要用户决策的事项。",
    projectKeys: [],
    keywords: [],
    threadKeys: [],
    excludedThreadKeys: [],
    collapsed: false,
    createdAt: "2026-11-29T00:00:00.000Z",
  },
  {
    id: "bot-release",
    name: "星尘发版官",
    avatar: "发",
    accent: "blue",
    primaryThreadKey: null,
    role: "负责构建、测试与发布协调",
    soul: "优先小步可回滚改动；任何对外发布、推送或覆盖生产安装包前必须先停下等我拍板。",
    memory: "升级前备份并检查磁盘空间。",
    projectKeys: [],
    keywords: ["星尘", "stardust", "发版", "侧边栏", "打包", "上游"],
    threadKeys: [],
    excludedThreadKeys: [],
    collapsed: false,
    createdAt: "2026-11-29T00:00:00.000Z",
  },
  {
    id: "bot-media",
    name: "自媒体主编",
    avatar: "媒",
    accent: "amber",
    primaryThreadKey: null,
    role: "负责内容策划与排期",
    soul: "按用户提供的品牌规范制作草稿，发布前请用户确认。",
    memory: "记录渠道、受众和交付时间。",
    projectKeys: [],
    keywords: ["自媒体", "公众号", "twitter", "小红书", "壁纸", "官网", "个人网站", "宣传", "视频"],
    threadKeys: [],
    excludedThreadKeys: [],
    collapsed: true,
    createdAt: "2026-11-29T00:00:00.000Z",
  },
  {
    id: "bot-radar",
    name: "巡检与雷达",
    avatar: "巡",
    accent: "emerald",
    primaryThreadKey: null,
    role: "跟踪平台更新并检查服务状态",
    soul: "只汇报有实质价值的新增变化与可复现证据，无增量则静默收口，不打扰主线工作。",
    memory: "记录上次成功检查的时间。",
    projectKeys: [],
    keywords: ["巡检", "雷达", "orca", "自动化", "监控", "磁盘", "竞品"],
    threadKeys: [],
    excludedThreadKeys: [],
    collapsed: true,
    createdAt: "2026-11-29T00:00:00.000Z",
  },
];

interface OrcaBotStoreState {
  bots: OrcaBot[];
  railTab: OrcaRailTab;
  selectedBotId: string;
  activePanel: OrcaCommandPanel;
  autoShelfHours: AutoShelfHoursOption;
  expandedProjectKeys: Record<string, boolean>;
  setRailTab: (tab: OrcaRailTab) => void;
  setSelectedBotId: (botId: string) => void;
  setActivePanel: (panel: OrcaCommandPanel) => void;
  setAutoShelfHours: (hours: AutoShelfHoursOption) => void;
  toggleBotCollapsed: (botId: string) => void;
  toggleProjectExpanded: (projectKey: string) => void;
  createBot: (input: NewBotInput) => OrcaBot;
  updateBot: (botId: string, patch: Partial<Omit<OrcaBot, "id" | "createdAt">>) => void;
  setBotPrimaryThread: (botId: string, threadKey: string | null) => void;
  deleteBot: (botId: string) => void;
  assignThreadToBot: (botId: string, threadKey: string) => void;
  unassignThreadFromBot: (botId: string, threadKey: string) => void;
  resetDefaultBots: () => void;
}

/** Older builds stored 管家 / 定时; they are 组织 / 职责 now, and the overview leads. */
export function migrateRailTab(stored: string | undefined): OrcaRailTab {
  switch (stored) {
    case "org":
    case "bots":
      return "org";
    case "tasks":
    case "projects":
      return stored;
    case "duties":
    case "automations":
      return "duties";
    default:
      return "overview";
  }
}

function makeBotId(): string {
  return `bot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function ensureChiefBot(bots: OrcaBot[]): OrcaBot[] {
  const hasChief = bots.some((bot) => bot.isChief || bot.id === CHIEF_BOT_ID);
  if (hasChief) {
    return bots.map((bot) => (bot.id === CHIEF_BOT_ID ? { ...bot, isChief: true } : bot));
  }
  const chief = DEFAULT_BOTS[0];
  return chief ? [chief, ...bots] : bots;
}

export const useOrcaBotStore = create<OrcaBotStoreState>()(
  persist(
    (set) => ({
      bots: [...DEFAULT_BOTS],
      railTab: "overview",
      selectedBotId: CHIEF_BOT_ID,
      // The app opens on the last work item; overlay pages open only on request.
      activePanel: null,
      autoShelfHours: DEFAULT_AUTO_SHELF_HOURS,
      expandedProjectKeys: {},
      setRailTab: (railTab) => set({ railTab }),
      setSelectedBotId: (selectedBotId) => set({ selectedBotId }),
      setActivePanel: (activePanel) => set({ activePanel }),
      setAutoShelfHours: (autoShelfHours) => set({ autoShelfHours }),
      toggleBotCollapsed: (botId) =>
        set((state) => ({
          bots: state.bots.map((bot) =>
            bot.id === botId ? { ...bot, collapsed: !bot.collapsed } : bot,
          ),
        })),
      toggleProjectExpanded: (projectKey) =>
        set((state) => ({
          expandedProjectKeys: {
            ...state.expandedProjectKeys,
            [projectKey]: !state.expandedProjectKeys[projectKey],
          },
        })),
      createBot: (input) => {
        const created: OrcaBot = {
          id: makeBotId(),
          name: input.name.trim() || "未命名 BOT",
          avatar: input.avatar.trim().slice(0, 2) || "B",
          accent: input.accent,
          primaryThreadKey: null,
          role: input.role.trim(),
          soul: input.soul.trim(),
          memory: input.memory.trim(),
          projectKeys: [...input.projectKeys],
          keywords: input.keywords.map((k) => k.trim()).filter(Boolean),
          threadKeys: [],
          excludedThreadKeys: [],
          collapsed: false,
          createdAt: new Date().toISOString(),
        };
        set((state) => ({
          bots: [...state.bots, created],
          railTab: "org",
          selectedBotId: created.id,
          activePanel: { kind: "bot", botId: created.id },
        }));
        return created;
      },
      updateBot: (botId, patch) =>
        set((state) => ({
          bots: state.bots.map((bot) => (bot.id === botId ? { ...bot, ...patch } : bot)),
        })),
      setBotPrimaryThread: (botId, primaryThreadKey) =>
        set((state) => ({
          bots: state.bots.map((bot) => (bot.id === botId ? { ...bot, primaryThreadKey } : bot)),
        })),
      deleteBot: (botId) =>
        set((state) => {
          if (botId === CHIEF_BOT_ID) return state;
          return {
            bots: state.bots.filter((bot) => bot.id !== botId),
            selectedBotId: state.selectedBotId === botId ? CHIEF_BOT_ID : state.selectedBotId,
            activePanel:
              state.activePanel?.kind === "bot" && state.activePanel.botId === botId
                ? null
                : state.activePanel,
          };
        }),
      assignThreadToBot: (botId, threadKey) =>
        set((state) => ({
          bots: state.bots.map((bot) => {
            if (bot.isChief) return bot;
            if (bot.id !== botId) {
              // Ensure unique explicit assignment across specialist bots.
              return {
                ...bot,
                threadKeys: bot.threadKeys.filter((k) => k !== threadKey),
              };
            }
            const threadKeys = bot.threadKeys.includes(threadKey)
              ? bot.threadKeys
              : [threadKey, ...bot.threadKeys];
            const excludedThreadKeys = bot.excludedThreadKeys.filter((k) => k !== threadKey);
            return { ...bot, threadKeys, excludedThreadKeys };
          }),
        })),
      unassignThreadFromBot: (botId, threadKey) =>
        set((state) => ({
          bots: state.bots.map((bot) => {
            if (bot.id !== botId) return bot;
            const threadKeys = bot.threadKeys.filter((k) => k !== threadKey);
            const excludedThreadKeys = bot.excludedThreadKeys.includes(threadKey)
              ? bot.excludedThreadKeys
              : [...bot.excludedThreadKeys, threadKey];
            return { ...bot, threadKeys, excludedThreadKeys };
          }),
        })),
      resetDefaultBots: () =>
        set({
          bots: [...DEFAULT_BOTS],
          railTab: "overview",
          selectedBotId: CHIEF_BOT_ID,
          autoShelfHours: DEFAULT_AUTO_SHELF_HOURS,
        }),
    }),
    {
      name: "stardust:orca-bots:v2",
      partialize: ({ bots, railTab, selectedBotId, autoShelfHours, expandedProjectKeys }) => ({
        bots,
        railTab,
        selectedBotId,
        autoShelfHours,
        expandedProjectKeys,
      }),
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<OrcaBotStoreState> | undefined;
        return {
          ...currentState,
          ...persisted,
          bots: ensureChiefBot(persisted?.bots ?? currentState.bots),
          railTab: migrateRailTab(persisted?.railTab as string | undefined),
          autoShelfHours: persisted?.autoShelfHours ?? currentState.autoShelfHours,
        };
      },
    },
  ),
);

/** True for the chief butler's own console thread, which never auto-routes its model. */
export function isChiefConsoleThread(threadKey: string): boolean {
  return useOrcaBotStore
    .getState()
    .bots.some((bot) => bot.isChief === true && bot.primaryThreadKey === threadKey);
}
