import { GTProvider } from "gt-react";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import zh from "../../i18n/translations/zh.json";
import type { TimelineEntry } from "../../session-logic";
import { SimpleWorkEntryRow } from "./TimelineWorkEntryRow";
import { TimelineRowCtx } from "./timelineRowContext";
import { groupMcpStartup } from "./mcpStartup";
import "~/index.css";

const start = vi.hoisted(() =>
  vi.fn(async () => ({ _tag: "Success", value: { authorizationUrl: "https://example.invalid/" } })),
);
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => start }));
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true),
    signed = Atom.make(false);
  return {
    threadEnvironment: {
      mcpSignInStart: { permissionAtom: () => allowed },
      mcpSignedInAtom: () => signed,
    },
  };
});
const rows: TimelineEntry[] = [
  ["libtv", "OAuth metadata request failed: connection refused"],
  ["context7", "Timed out after 30 seconds waiting for MCP server"],
  ["suno", "Authentication required: run codex mcp login suno"],
].map(([server, message]) => ({
  kind: "work",
  id: server!,
  createdAt: "2026-12-24T12:00:00Z",
  entry: {
    id: server!,
    createdAt: "2026-12-24T12:00:00Z",
    label: message!,
    tone: "info",
    sourceActivityKind: "runtime.warning",
    itemType: "system_notice",
    structuredPayload: {
      type: "system_notice",
      title: "MCP server " + server + " failed to start",
      message,
      threadId: "chat",
      runId: "run",
      providerThreadId: "provider",
      updatedAt: DateTime.makeUnsafe(0),
      ...(server === "suno" ? { mcpSignIn: { server } } : {}),
    } as never,
  },
}));
const view = (entries: readonly TimelineEntry[]) => (
  <GTProvider locale="zh" translations={{ zh, en: {} } as never}>
    <TimelineRowCtx
      value={
        {
          activeThreadEnvironmentId: "local",
          threadRef: { threadId: "chat", environmentId: "local" },
          timestampFormat: "24-hour",
        } as never
      }
    >
      {entries.map((row) =>
        row.kind === "work" ? (
          <SimpleWorkEntryRow key={row.id} workspaceRoot={undefined} workEntry={row.entry} />
        ) : null,
      )}
    </TimelineRowCtx>
  </GTProvider>
);
it("opens original diagnostics and routes sign-in through the existing action", async () => {
  await using screen = await render(view(groupMcpStartup(rows)));
  expect(screen.container.textContent).toContain("3 个工具暂时没连上");
  expect(screen.container.textContent).toContain("suno 需要登录");
  expect(screen.container.textContent).not.toContain("connection refused");
  await screen.getByRole("button", { name: /3 个工具/ }).click();
  await expect
    .element(screen.getByText("OAuth metadata request failed: connection refused"))
    .toBeVisible();
  await screen.getByRole("button", { name: "登录 suno" }).click();
  expect(start).toHaveBeenCalledWith({
    environmentId: "local",
    input: { threadId: "chat", providerThreadId: "provider", server: "suno" },
  });
});
