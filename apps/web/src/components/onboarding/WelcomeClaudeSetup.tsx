import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ExecutionEnvironmentPlatformOs,
  ServerProvider,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { resolveOnboardingProviderInstallCommand } from "../../onboarding/providerReadiness.logic";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderAuthenticationSection } from "../settings/ProviderAuthenticationSection";
import { Button } from "../ui/button";

interface WelcomeClaudeSetupProps {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly provider: ServerProvider;
  readonly readOnly: boolean;
  readonly platform: ExecutionEnvironmentPlatformOs;
  readonly onOpenTerminal?: (() => void) | undefined;
}

export function WelcomeClaudeSetup(props: WelcomeClaudeSetupProps) {
  return (
    <section className="space-y-2">
      {props.provider.installed ? (
        <ProviderAuthenticationSection
          environmentId={props.environmentId}
          environmentLabel={props.environmentLabel}
          instanceId={props.provider.instanceId}
          provider={props.provider}
          readOnly={props.readOnly}
        />
      ) : (
        <InstallClaude {...props} />
      )}
      {props.onOpenTerminal ? (
        <Button variant="ghost" size="xs" onClick={props.onOpenTerminal}>
          <T>Use terminal</T>
        </Button>
      ) : null}
    </section>
  );
}

function InstallClaude({ environmentId, provider, readOnly, platform }: WelcomeClaudeSetupProps) {
  const gt = useGT();
  const target = { environmentId, input: { instanceId: provider.instanceId } };
  const query = useEnvironmentQuery(serverEnvironment.providerInstallState(target), useMessages());
  const start = useAtomCommand(serverEnvironment.startProviderInstall, { reportFailure: false });
  const cancel = useAtomCommand(serverEnvironment.cancelProviderInstall, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const pendingRef = useRef(false);
  const state = query.data;
  const operationId = state?.operationId;
  const active = state?.phase === "downloading" || state?.phase === "verifying";

  async function toggleInstallation() {
    if (readOnly || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFailed(false);
    await (async () => {
      try {
        const result =
          active && operationId
            ? await cancel({ environmentId, input: { ...target.input, operationId } })
            : await start(target);
        setFailed(result._tag === "Failure" && !isAtomCommandInterrupted(result));
      } catch {
        setFailed(true);
      }
    })().finally(() => {
      pendingRef.current = false;
      setPending(false);
    });
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-sm">
          {query.error || failed || state?.phase === "failed"
            ? gt("Could not install Claude Code.")
            : state?.phase === "succeeded" || state?.phase === "verifying"
              ? gt("Checking Claude Code…")
              : active
                ? gt("Installing Claude Code…")
                : gt("Install Claude Code")}
        </p>
        <Button
          size="xs"
          variant="outline"
          disabled={readOnly || pending || query.error != null || state?.phase === "succeeded"}
          onClick={() => void toggleInstallation()}
        >
          {active ? gt("Cancel installation") : gt("Install")}
        </Button>
      </div>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">
          <T>Show command</T>
        </summary>
        <code className="break-all">
          {resolveOnboardingProviderInstallCommand("claudeAgent", platform)}
        </code>
      </details>
    </>
  );
}
