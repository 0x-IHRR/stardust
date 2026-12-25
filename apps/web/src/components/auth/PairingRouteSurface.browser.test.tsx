import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  connect: vi.fn(),
  peek: vi.fn<() => string | null>(() => null),
  strip: vi.fn(),
  redeem: vi.fn(),
}));

vi.mock("../../connection/onboarding", () => ({ connectPairing: {} }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.connect }));
vi.mock("../../environments/primary", () => ({
  peekPairingTokenFromUrl: state.peek,
  stripPairingTokenFromUrl: state.strip,
  submitServerAuthCredential: state.redeem,
}));
vi.mock("../../hostedPairing", () => ({
  readHostedPairingRequest: () => ({ host: "backend.example.com", token: "one-time", label: "" }),
}));

import { PairingRouteSurface, HostedPairingRouteSurface } from "./PairingRouteSurface";

it("sends a link's pairing token only after the user confirms the backend", async () => {
  state.connect.mockReset();
  state.connect.mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(<HostedPairingRouteSurface />);

  await expect.element(screen.getByText("https://backend.example.com")).toBeVisible();
  expect(state.connect).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Add backend" }).click();
  await vi.waitFor(() =>
    expect(state.connect).toHaveBeenCalledExactlyOnceWith({
      host: "backend.example.com",
      pairingCode: "one-time",
    }),
  );
});

it("clears a direct pairing fragment before exchanging it without showing a token input", async () => {
  state.peek.mockReturnValue("fixture-only");
  state.redeem.mockResolvedValue(undefined);
  const authenticated = vi.fn();
  await using screen = await render(
    <PairingRouteSurface
      auth={{
        policy: "loopback-browser",
        bootstrapMethods: ["one-time-token"],
        sessionMethods: ["browser-session-cookie"],
        sessionCookieName: "session",
      }}
      onAuthenticated={authenticated}
    />,
  );
  await vi.waitFor(() => expect(authenticated).toHaveBeenCalledOnce());
  expect(state.strip).toHaveBeenCalledBefore(state.redeem);
  expect(state.redeem).toHaveBeenCalledExactlyOnceWith("fixture-only");
  expect(screen.container.querySelector("#pairing-token")).toBeNull();
  state.peek.mockReturnValue(null);
});
