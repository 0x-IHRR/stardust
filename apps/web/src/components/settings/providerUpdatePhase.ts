import type { ServerProviderUpdateState } from "@t3tools/contracts";
import { uiText } from "~/i18n";

export function providerUpdatePhase(state: ServerProviderUpdateState | undefined) {
  if (state?.status === "queued") return uiText("Queued for update");
  if (state?.status !== "running") return uiText("Preparing update");
  switch (state.message) {
    case "Checking for the latest version":
      return uiText("Checking for a new version");
    case "Waiting for running provider work to finish.":
      return uiText("Waiting for active tasks");
    case "Verifying the installed version":
      return uiText("Verifying installed version");
    default:
      return uiText("Updating");
  }
}
