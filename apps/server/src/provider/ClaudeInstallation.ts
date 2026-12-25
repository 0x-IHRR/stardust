import { ProviderDriverKind, type ProviderInstallState } from "@t3tools/contracts";
import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  CommandResolutionCache,
  resolveCommandPath,
  resolveSpawnCommand,
} from "@t3tools/shared/shell";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { withClaudeInstallPath } from "./Drivers/ClaudeHome.ts";

const command = {
  win32: {
    program: "powershell.exe",
    args: ["-NoProfile", "-NonInteractive", "-Command", "irm https://claude.ai/install.ps1 | iex"],
  },
  posix: {
    program: "/bin/bash",
    args: ["-o", "pipefail", "-c", "curl -fsSL https://claude.ai/install.sh | bash"],
  },
};

export const make = Effect.fn("ClaudeInstallation.make")(function* () {
  const scope = yield* Effect.scope;
  const services = yield* Effect.context<
    Effect.Services<ReturnType<typeof resolveCommandPath>> | ChildProcessSpawner.ChildProcessSpawner
  >();
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const cache = yield* CommandResolutionCache;
  const random = yield* SecureRandom.SecureRandom;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  const env = yield* withClaudeInstallPath(yield* HostProcess.Environment);
  const gate = yield* Semaphore.make(1);
  const initialState: ProviderInstallState = {
    driver: ProviderDriverKind.make("claudeAgent"),
    operationId: null,
    phase: "idle",
    version: null,
    installedVersion: null,
    downloadedBytes: 0,
    totalBytes: null,
    canRemove: false,
    message: null,
  };
  const state = yield* SubscriptionRef.make(initialState);
  let active: Fiber.Fiber<void> | undefined;

  const probe = Effect.gen(function* () {
    const executable = yield* resolveCommandPath("claude", { env });
    if (executable === null) return undefined;
    const spawn = yield* resolveSpawnCommand(executable, ["--version"], { env });
    const child = yield* spawner.spawn(
      ChildProcess.make(spawn.command, spawn.args, {
        cwd: home,
        env,
        extendEnv: false,
        shell: spawn.shell,
        stdin: "ignore",
        forceKillAfter: "2 seconds",
      }),
    );
    const [output, exitCode] = yield* Effect.all(
      [
        collectUint8StreamText({ stream: child.stdout, maxBytes: 4096 }),
        child.exitCode,
        Stream.runDrain(child.stderr),
      ],
      { concurrency: "unbounded" },
    );
    return Number(exitCode) === 0
      ? { version: /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/u.exec(output.text)?.[0] ?? null }
      : undefined;
  }).pipe(
    Effect.scoped,
    Effect.timeoutOption("30 seconds"),
    Effect.map(Option.getOrUndefined),
    Effect.orElseSucceed(() => undefined),
  );

  const install = Effect.gen(function* () {
    const script = platform === "win32" ? command.win32 : command.posix;
    const child = yield* spawner.spawn(
      ChildProcess.make(script.program, script.args, {
        cwd: home,
        env,
        extendEnv: false,
        stdin: "ignore",
        forceKillAfter: "5 seconds",
      }),
    );
    yield* child.all.pipe(Stream.runDrain, Effect.forkScoped);
    return Number(yield* child.exitCode);
  }).pipe(Effect.scoped, Effect.timeout("15 minutes"));

  const start = Effect.fn("ClaudeInstallation.start")(function* (onInstalled: Effect.Effect<void>) {
    return yield* gate.withPermit(
      Effect.gen(function* () {
        const current = yield* SubscriptionRef.get(state);
        if (current.phase === "downloading" || current.phase === "verifying") return current;
        const next: ProviderInstallState = {
          ...initialState,
          phase: "downloading",
          operationId: yield* random.uuidV4(),
        };
        yield* SubscriptionRef.set(state, next);
        const run = Effect.gen(function* () {
          let executable = yield* probe;
          if (executable === undefined) {
            const exitCode = yield* install;
            if (exitCode !== 0)
              return yield* Effect.fail(`The Claude Code installer exited with code ${exitCode}.`);
            cache.clear();
            yield* SubscriptionRef.update(state, (value) => ({
              ...value,
              phase: "verifying" as const,
            }));
            executable = yield* probe;
            if (executable === undefined)
              return yield* Effect.fail("Could not find a working Claude Code installation.");
          }
          yield* SubscriptionRef.update(state, (value) => ({
            ...value,
            phase: "succeeded" as const,
            installedVersion: executable.version,
          }));
          yield* onInstalled;
        }).pipe(
          Effect.onExit((exit) => {
            if (Exit.isSuccess(exit)) return Effect.void;
            const cancelled = Cause.hasInterruptsOnly(exit.cause);
            return SubscriptionRef.update(state, (value) => ({
              ...value,
              phase: cancelled ? ("cancelled" as const) : ("failed" as const),
              message: cancelled
                ? "Installation cancelled."
                : Option.match(Cause.findErrorOption(exit.cause), {
                    onSome: (error) =>
                      typeof error === "string" ? error : "Could not install Claude Code.",
                    onNone: () => "Could not install Claude Code.",
                  }),
            }));
          }),
          Effect.ignoreCause,
          Effect.provide(services),
        );
        active = yield* Effect.forkIn(Effect.interruptible(run), scope, { uninterruptible: true });
        return next;
      }).pipe(Effect.uninterruptible),
    );
  });

  const cancel = Effect.fn("ClaudeInstallation.cancel")(function* (operationId: string) {
    return yield* gate.withPermit(
      Effect.gen(function* () {
        const current = yield* SubscriptionRef.get(state);
        if (
          current.operationId === operationId &&
          (current.phase === "downloading" || current.phase === "verifying") &&
          active !== undefined
        ) {
          yield* Fiber.interrupt(active);
        }
        return yield* SubscriptionRef.get(state);
      }),
    );
  });
  return { start, cancel, changes: SubscriptionRef.changes(state) };
});
