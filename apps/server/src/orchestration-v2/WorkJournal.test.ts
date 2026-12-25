import * as Layer from "effect/Layer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as WorkJournal from "./WorkJournal.ts";

const localTime = (input: string) =>
  DateTime.toUtc(
    DateTime.makeZonedUnsafe(input, {
      timeZone: DateTime.zoneMakeLocal(),
      adjustForTimeZone: true,
    }),
  );

const entry: WorkJournal.WorkJournalEntry = {
  runKey: "run:work-journal-example",
  finishedAt: localTime("2026-12-08T21:04:00Z"),
  status: "completed",
  title: "工作日志\n\t验收",
  provider: "codex",
  model: "gpt-6.2-sol",
  summary: "  已通过\n回归测试。\t分支 stardust/work-journal，提交 `a1b2c3d`。",
  thread: "thread:example",
};

it("formats a single local-time line with revision metadata", () => {
  assert.equal(
    WorkJournal.formatWorkJournalLine(entry),
    "- 2026-12-08 21:04 · 完成 · 工作日志 验收 · codex/gpt-6.2-sol · 已通过 回归测试。 分支 stardust/work-journal，提交 `a1b2c3d`。 · thread:example · 分支 stardust/work-journal / 提交 a1b2c3d",
  );
});

it("keeps CJK, joined emoji, and combining marks intact at the 120-grapheme limit", () => {
  const prefix = `${"测".repeat(117)}𠮷👩🏽‍💻e\u0301`;
  const line = WorkJournal.formatWorkJournalLine({
    ...entry,
    status: "interrupted",
    summary: `${prefix}\r\n后续内容`,
  });
  assert.include(line, ` · 取消 · 工作日志 验收 · codex/gpt-6.2-sol · ${prefix}… · thread:example`);
  assert.notInclude(line, "后续内容");
  assert.notMatch(line, /[\r\n]/u);
  assert.isTrue(line.endsWith("thread:example"));
});

it("redacts recognizable secrets and keeps angle brackets inert", () => {
  const line = WorkJournal.formatWorkJournalLine({
    ...entry,
    title: "<!-- placeholder -->",
    summary: "Token sk-examplecredential187239",
  });
  assert.notInclude(line, "examplecredential");
  assert.include(line, "Token [redacted]");
  assert.include(line, "&lt;!-- placeholder --&gt;");
});

const withJournalDirectory = <E>(
  run: (
    directory: string,
  ) => Effect.Effect<void, E, FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig>,
) =>
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    yield* run(path.join(stateDir, "journal"));
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "work-journal-test-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

it.effect("deduplicates concurrent appends and a new writer, even in another month", () =>
  withJournalDirectory((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const parallelWrite = Effect.gen(function* () {
        const journal = yield* WorkJournal.WorkJournal;
        yield* Effect.all(
          [
            journal.append(entry),
            journal.append(entry),
            journal.append({ ...entry, runKey: "run:second" }),
          ],
          { concurrency: "unbounded" },
        );
      });
      yield* parallelWrite.pipe(Effect.provide(WorkJournal.layer));
      yield* WorkJournal.WorkJournal.use((journal) =>
        journal.append({ ...entry, finishedAt: localTime("2027-01-01T12:00:00Z") }),
      ).pipe(Effect.provide(WorkJournal.layer));

      const contents = yield* fs.readFileString(path.join(directory, "2026-12.md"));
      const [heading, blank, ...lines] = contents.trimEnd().split("\n");
      assert.equal(heading, "# 工作日志 2026-12");
      assert.equal(blank, "");
      assert.lengthOf(lines, 2);
      assert.isTrue(
        lines.every((line) => line.startsWith(WorkJournal.formatWorkJournalLine(entry))),
      );
      assert.notEqual(lines[0], lines[1]);
      assert.deepEqual(yield* fs.readDirectory(directory), ["2026-12.md"]);
    }),
  ),
);

it.effect("swallows a filesystem error and retries the same entry successfully", () =>
  withJournalDirectory((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fs.makeDirectory(directory);
      const monthFile = path.join(directory, "2026-12.md");
      const journal = yield* WorkJournal.WorkJournal;
      yield* journal.append({
        ...entry,
        runKey: "run:previous-month",
        finishedAt: localTime("2026-11-01T12:00:00Z"),
      });
      yield* fs.makeDirectory(monthFile);
      yield* journal.append(entry);
      yield* fs.remove(monthFile, { recursive: true });
      yield* journal.append(entry);
      const contents = yield* fs.readFileString(monthFile);
      assert.include(contents, WorkJournal.formatWorkJournalLine(entry));
      assert.lengthOf(
        contents
          .trimEnd()
          .split("\n")
          .filter((line) => line.startsWith("- ")),
        1,
      );
    }).pipe(Effect.provide(WorkJournal.layer)),
  ),
);
