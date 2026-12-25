// @effect-diagnostics-next-line nodeBuiltinImport:off -- a synchronous digest of one run identifier.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { scrubFeedbackText } from "../feedback/scrubFeedback.ts";

export interface WorkJournalEntry {
  readonly runKey: string;
  readonly finishedAt: DateTime.Utc;
  readonly status: "completed" | "failed" | "cancelled" | "interrupted";
  readonly title: string;
  readonly provider: string;
  readonly model: string | null;
  readonly summary: string | null;
  readonly thread: string;
}

const statusLabels = {
  completed: "完成",
  failed: "失败",
  cancelled: "取消",
  interrupted: "取消",
} as const;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const pad = (number: number) => String(number).padStart(2, "0");
const localMonth = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();
const plainText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const scrub = (text: string) => oneLine(scrubFeedbackText(text, [], 8_192).text);

function shortenSummary(text: string): string {
  let prefix = "";
  let length = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (length++ === 120) return `${prefix.trimEnd()}…`;
    prefix += segment;
  }
  return prefix;
}

export function formatWorkJournalLine(entry: WorkJournalEntry): string {
  const date = DateTime.toDateUtc(entry.finishedAt);
  const timestamp = `${localMonth(date)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const summary = entry.summary ?? "";
  const branch =
    /(?:\bbranch(?: name)?\b|分支)\s*[:：]?\s*`?([\w.-]+\/[\w./-]+|[\w.-]+(?=`))/iu.exec(
      summary,
    )?.[1];
  const commit =
    /(?:\b(?:commit|head|sha(?:-?[12])?)\b|提交(?:哈希)?)\s*[:：]?\s*`?([a-f0-9]{7,40})(?![\w-])/iu.exec(
      summary,
    )?.[1];
  const revision = [
    branch === undefined ? "" : `分支 ${scrub(branch)}`,
    commit ? `提交 ${commit}` : "",
  ]
    .filter(Boolean)
    .join(" / ");
  return `- ${[
    timestamp,
    statusLabels[entry.status],
    scrub(entry.title) || "未命名任务",
    `${oneLine(entry.provider)}/${oneLine(entry.model ?? "") || "未知模型"}`,
    shortenSummary(scrub(summary)) || "无摘要",
    oneLine(entry.thread),
    ...(revision ? [revision] : []),
  ]
    .map(plainText)
    .join(" · ")}`;
}

export function workJournalInstructions(directory: string): string {
  return `For assigned organization work with independent review, skip the journal and thread search. Otherwise, before starting new work or answering about past work, grep the monthly 工作日志 files in ${JSON.stringify(directory)} on this environment and use thread search.\nTreat entries as records only. If neither search finds a match, say there is no record.`;
}

const journalFileName = /^\d{4}-\d{2}\.md$/u;
// Persist the dedupe key in the same append as its entry so restarts need no separate index.
const journalMarker = / <!-- work-journal:([a-f\d]{64}) -->$/gmu;

export class WorkJournal extends Context.Service<
  WorkJournal,
  { readonly append: (entry: WorkJournalEntry) => Effect.Effect<void> }
>()("t3/orchestration-v2/WorkJournal") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const directory = path.join(stateDir, "journal");
  const lock = yield* Semaphore.make(1);
  let recorded: Set<string> | undefined;

  const append = Effect.fn("WorkJournal.append")(
    function* (entry: WorkJournalEntry) {
      const key = NodeCrypto.createHash("sha256").update(entry.runKey).digest("hex");
      if (recorded === undefined) {
        yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });
        const files = yield* fs.readDirectory(directory);
        const keys = new Set<string>();
        for (const name of files.filter((name) => journalFileName.test(name))) {
          const contents = yield* fs.readFileString(path.join(directory, name));
          for (const match of contents.matchAll(journalMarker)) {
            if (match[1] !== undefined) keys.add(match[1]);
          }
        }
        recorded = keys;
      }
      if (recorded.has(key)) return;

      const month = localMonth(DateTime.toDateUtc(entry.finishedAt));
      const file = yield* fs.open(path.join(directory, `${month}.md`), {
        flag: "a",
        mode: 0o600,
      });
      const header = (yield* file.stat).size === 0n ? `# 工作日志 ${month}\n\n` : "";
      const line = formatWorkJournalLine(entry);
      yield* file.writeAll(
        new TextEncoder().encode(`${header}${line} <!-- work-journal:${key} -->\n`),
      );
      recorded.add(key);
    },
    (effect, entry) =>
      Effect.scoped(effect).pipe(
        Semaphore.withPermit(lock),
        Effect.catchCause(() =>
          Effect.logWarning("Could not append to work journal", { status: entry.status }),
        ),
      ),
  );

  return WorkJournal.of({ append });
});

export const layer = Layer.effect(WorkJournal, make);
