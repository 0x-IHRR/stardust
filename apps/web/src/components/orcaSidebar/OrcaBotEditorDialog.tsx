import { readLocalApi } from "../../localApi";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection, OrgBot } from "@t3tools/contracts";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { OrgModelChip } from "../organization/OrgDispatch";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { cn } from "../../lib/utils";
import type { BotAccent, OrcaBot } from "./orcaBotLogic";
import type { NewBotInput } from "./orcaBotStore";

const ACCENTS: readonly {
  readonly id: BotAccent;
  readonly label: string;
  readonly swatch: string;
}[] = [
  { id: "blue", label: "海蓝", swatch: "bg-sky-500" },
  { id: "amber", label: "琥珀", swatch: "bg-amber-500" },
  { id: "emerald", label: "翡翠", swatch: "bg-emerald-500" },
  { id: "violet", label: "星紫", swatch: "bg-violet-500" },
  { id: "rose", label: "绯红", swatch: "bg-rose-500" },
];

export function botAccentClasses(accent: BotAccent): string {
  switch (accent) {
    case "amber":
      return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/25";
    case "emerald":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/25";
    case "violet":
      return "bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/25";
    case "rose":
      return "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/25";
    default:
      return "bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/25";
  }
}

export interface OrgBotSettingsPatch {
  readonly name: string;
  readonly avatar: string;
  readonly role: string;
  readonly soul: string;
  readonly memory: string;
  readonly modelSelection: ModelSelection | null;
  readonly authority: string;
  readonly dailyBudgetUsd: number | null;
}

export function OrcaBotEditorDialog({
  open,
  onOpenChange,
  initialBot,
  projects,
  onSubmit,
  onDelete,
  orgBot,
  onSubmitOrg,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly initialBot: OrcaBot | null;
  readonly projects: readonly EnvironmentProject[];
  readonly onSubmit: (input: NewBotInput) => void;
  readonly onDelete?: (() => void) | undefined;
  /** The server's copy of this Bot; adds model, authority and budget to the form. */
  readonly orgBot?: OrgBot | null;
  readonly onSubmitOrg?: (patch: OrgBotSettingsPatch) => void;
}) {
  const [modelSelection, setModelSelection] = useState<ModelSelection | null>(
    orgBot?.modelSelection ?? null,
  );
  const [authority, setAuthority] = useState(orgBot?.authority ?? "");
  const [budgetText, setBudgetText] = useState(
    orgBot?.dailyBudgetUsd == null ? "" : String(orgBot.dailyBudgetUsd),
  );
  const [name, setName] = useState(initialBot?.name ?? "");
  const [avatar, setAvatar] = useState(initialBot?.avatar ?? "");
  const [accent, setAccent] = useState<BotAccent>(initialBot?.accent ?? "blue");
  const [role, setRole] = useState(initialBot?.role ?? "");
  const [soul, setSoul] = useState(initialBot?.soul ?? "");
  const [memory, setMemory] = useState(initialBot?.memory ?? "");
  const [keywordsText, setKeywordsText] = useState((initialBot?.keywords ?? []).join("，"));
  const [projectKeys, setProjectKeys] = useState<string[]>([...(initialBot?.projectKeys ?? [])]);
  // A new assistant needs a name and a job; editing one shows everything it already has.
  const [more, setMore] = useState(initialBot !== null);

  const liveProjects = projects.filter((project) => project.archivedAt == null);

  const toggleProject = (projectKey: string) => {
    setProjectKeys((prev) =>
      prev.includes(projectKey) ? prev.filter((k) => k !== projectKey) : [...prev, projectKey],
    );
  };

  const handleSave = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const parsedKeywords = keywordsText
      .split(/[,，、\n]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const badge = avatar.trim().slice(0, 2) || trimmedName.slice(0, 1);
    onSubmit({
      name: trimmedName,
      avatar: badge,
      accent,
      role,
      soul,
      memory,
      projectKeys,
      keywords: parsedKeywords,
    });
    if (orgBot && onSubmitOrg) {
      const budget = Number.parseFloat(budgetText);
      onSubmitOrg({
        name: trimmedName,
        avatar: badge,
        role,
        soul,
        memory,
        modelSelection,
        authority: authority.trim(),
        dailyBudgetUsd: Number.isFinite(budget) && budget > 0 ? budget : null,
      });
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className={more ? "max-w-lg" : "max-w-[400px]"} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{initialBot ? `编辑助手 · ${initialBot.name}` : "新建助手"}</DialogTitle>
          {initialBot ? null : (
            <DialogDescription>给一类长期的活找个固定负责人。</DialogDescription>
          )}
        </DialogHeader>

        <DialogPanel
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            if (!(event.target instanceof HTMLInputElement)) return;
            event.preventDefault();
            handleSave();
          }}
        >
          <div className="space-y-1">
            <label htmlFor="assistant-name" className="text-xs text-muted-foreground">
              名称
            </label>
            <Input
              id="assistant-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：视觉总监"
              autoFocus
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="assistant-role" className="text-xs text-muted-foreground">
              负责什么
            </label>
            <Input
              id="assistant-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="例如：界面和配图，发布前先问我"
            />
          </div>

          <Collapsible open={more} onOpenChange={setMore}>
            <CollapsibleTrigger
              data-assistant-more=""
              className="flex cursor-pointer items-center gap-0.5 rounded-sm text-xs text-muted-foreground hover:text-foreground"
            >
              更多设置
              <ChevronRight
                aria-hidden
                className={cn("size-3.5 transition-transform", more && "rotate-90")}
              />
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="space-y-3 pt-3">
                {orgBot ? (
                  <div
                    data-org-bot-settings=""
                    className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 rounded-lg bg-muted/40 p-3"
                  >
                    <span className="text-xs font-medium text-muted-foreground">模型</span>
                    <span>
                      <OrgModelChip
                        bot={{ ...orgBot, modelSelection: null }}
                        value={modelSelection}
                        onChange={setModelSelection}
                      />
                    </span>
                    <label
                      htmlFor="org-bot-authority"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      授权
                    </label>
                    <Input
                      id="org-bot-authority"
                      value={authority}
                      onChange={(e) => setAuthority(e.target.value)}
                      placeholder="例如：可改代码、本地提交；不发布、不删数据"
                    />
                    <label
                      htmlFor="org-bot-budget"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      每日预算
                    </label>
                    <Input
                      id="org-bot-budget"
                      inputMode="decimal"
                      value={budgetText}
                      onChange={(e) => setBudgetText(e.target.value.replace(/[^0-9.]/g, ""))}
                      placeholder="美元，留空表示不设上限"
                    />
                  </div>
                ) : null}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">徽章字</label>
                  <Input
                    value={avatar}
                    onChange={(e) => setAvatar(e.target.value.slice(0, 2))}
                    placeholder="发"
                    maxLength={2}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">色标</label>
                  <div className="flex flex-wrap gap-2">
                    {ACCENTS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setAccent(item.id)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
                          accent === item.id
                            ? "border-foreground/50 bg-accent text-foreground font-medium"
                            : "border-border bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <span className={cn("size-2 rounded-full", item.swatch)} />
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">
                    行为准则和红线
                  </label>
                  <Textarea
                    value={soul}
                    onChange={(e) => setSoul(e.target.value)}
                    rows={3}
                    placeholder="派发任务时会自动注入，例如：修改前先核对现有实现；对外发布必须先停下来等我审批。"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">长期记忆</label>
                  <Textarea
                    value={memory}
                    onChange={(e) => setMemory(e.target.value)}
                    rows={2}
                    placeholder="持续积累的踩坑点、目录位置、风格偏好…"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">
                    自动收编关键词（逗号分隔，命中标题/项目名即归到这个助手）
                  </label>
                  <Input
                    value={keywordsText}
                    onChange={(e) => setKeywordsText(e.target.value)}
                    placeholder="例如：星尘, stardust, 发版, 侧边栏"
                  />
                </div>

                {liveProjects.length > 0 ? (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">
                      绑定项目工作区（可选，绑定的项目会话自动归到这个助手）
                    </label>
                    <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-md border border-border/70 bg-muted/30 p-2">
                      {liveProjects.map((project) => {
                        const key = scopedProjectKey(
                          scopeProjectRef(project.environmentId, project.id),
                        );
                        const selected = projectKeys.includes(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => toggleProject(key)}
                            className={cn(
                              "rounded-md border px-2 py-0.5 text-xs transition-colors",
                              selected
                                ? "border-primary bg-primary/15 text-primary font-medium"
                                : "border-border bg-background text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {project.title}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </DialogPanel>

        <DialogFooter className="sm:justify-between">
          {initialBot && onDelete ? (
            <Button
              type="button"
              size="sm"
              variant="destructive-outline"
              onClick={async () => {
                const confirmed = await readLocalApi()?.dialogs.confirm(
                  `删除助手“${initialBot.name}”？\n助手设定、记忆和预算会删除。会话和任务保留，已有定时任务仍按原配置执行。运行中的助手不能删除。`,
                  { variant: "destructive", confirmLabel: "删除助手" },
                );
                if (!confirmed) return;
                onDelete();
                onOpenChange(false);
              }}
            >
              删除助手
            </Button>
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="button" size="sm" disabled={!name.trim()} onClick={handleSave}>
              {initialBot ? "保存修改" : "创建助手"}
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
