import { use, useState } from "react";
import * as DateTime from "effect/DateTime";
import { useUiText } from "~/i18n/useUiText";
import { McpSignInAction } from "./McpSignInAction";
import { TimelineRowCtx } from "./timelineRowContext";
import type { McpFailure } from "./mcpStartup";

function reason(f: McpFailure) {
  if (f.notice.mcpSignIn) return "Sign in to use this tool.";
  if (/timed?\s*out|deadline exceeded/i.test(f.notice.message))
    return "Connection timed out. Try again later.";
  if (/oauth|metadata/i.test(f.notice.message))
    return "Could not reach the sign-in service. Try again later.";
  return "Could not connect. Check the service and network.";
}

export function McpStartupRow({
  failures,
  onToggleEntry,
}: {
  failures: readonly McpFailure[];
  onToggleEntry?: ((collapsed: boolean) => void) | undefined;
}) {
  const text = useUiText();
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const [open, setOpen] = useState(false);
  const login = failures.filter((f) => f.notice.mcpSignIn).map((f) => f.server);
  const called = failures.filter((f) => f.called && !f.notice.mcpSignIn).map((f) => f.server);
  const summary = [
    failures.length === 1
      ? text("1 tool temporarily unavailable")
      : text("{count} tools temporarily unavailable", { count: failures.length }),
    login.length ? text("{names} need sign-in", { names: login.join(", ") }) : null,
    called.length
      ? text("{names} failed. Check connection and retry", { names: called.join(", ") })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="min-w-0 py-1 text-xs text-muted-foreground">
      <button
        type="button"
        className="block max-w-full cursor-pointer truncate text-left hover:underline"
        aria-expanded={open}
        title={summary}
        onClick={() => {
          onToggleEntry?.(open);
          setOpen(!open);
        }}
      >
        {summary}
      </button>
      {open ? (
        <ul className="mt-2 space-y-3">
          {failures.map((f) => (
            <li key={f.server}>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-medium text-foreground">{f.server}</span>
                {text(reason(f))}
                {f.notice.mcpSignIn && f.notice.providerThreadId !== null ? (
                  <McpSignInAction
                    environmentId={activeThreadEnvironmentId}
                    threadId={f.notice.threadId}
                    providerThreadId={f.notice.providerThreadId}
                    server={f.server}
                    noticeAt={DateTime.toEpochMillis(f.notice.updatedAt)}
                  />
                ) : null}
              </div>
              {[...f.messages].map((message) => (
                <pre
                  key={message}
                  className="mt-1 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]"
                >
                  {message}
                </pre>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
