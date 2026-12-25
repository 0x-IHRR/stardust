import { useLayoutEffect } from "react";
import { create } from "zustand";
import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";

export interface ComposerQuotaSource {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly modelLabel: string;
  readonly fast: boolean;
}

// A mounted composer owns its resolved selection. Never write to the draft or the provider:
// observing the picker's effective model also covers defaults, locks and unsubmitted changes.
export const useComposerQuotaSources = create<ReadonlyMap<string, ComposerQuotaSource>>(
  () => new Map(),
);

export function usePublishComposerQuotaSource(
  route: string,
  { environmentId, instanceId, modelLabel, fast }: ComposerQuotaSource,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirror only mounted picker selections into the detached title bar
  useLayoutEffect(() => {
    const source = { environmentId, instanceId, modelLabel, fast };
    useComposerQuotaSources.setState((sources) => new Map(sources).set(route, source), true);
    return () => {
      useComposerQuotaSources.setState((sources) => {
        if (sources.get(route) !== source) return sources;
        const next = new Map(sources);
        next.delete(route);
        return next;
      }, true);
    };
  }, [route, environmentId, instanceId, modelLabel, fast]);
}
