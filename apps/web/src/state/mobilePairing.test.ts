import { describe, expect, it } from "vite-plus/test";
import type { DesktopNetworkAccessSnapshot } from "./desktopNetworkAccess";
import { mobileOrigin } from "./mobilePairing";

const lan = "http://192.168.31.5:3773";
const ip = "http://100.84.12.7:3773";
const dns = "https://workstation.tail.example.ts.net";

function endpoint(
  kind: string,
  url: string,
): DesktopNetworkAccessSnapshot["advertisedEndpoints"][number] {
  const wifi = kind === "desktop-lan";
  return {
    id: kind + ":" + url,
    label: kind,
    httpBaseUrl: url,
    wsBaseUrl: url.replace(/^http/, "ws"),
    provider: {
      id: wifi ? "desktop-core" : "tailscale",
      label: kind,
      kind: wifi ? "core" : "private-network",
      isAddon: !wifi,
    },
    reachability: wifi ? "lan" : "private-network",
    source: wifi ? "desktop-core" : "desktop-addon",
    status: "available",
    compatibility: { desktopApp: "compatible", hostedHttpsApp: "unknown" },
  };
}
const wifi = endpoint("desktop-lan", lan);
const direct = endpoint("tailscale-ip", ip);
const serve = endpoint("tailscale-magicdns", dns);
const state: DesktopNetworkAccessSnapshot["serverExposureState"] = {
  mode: "network-accessible",
  endpointUrl: lan,
  advertisedHost: null,
  tailscaleServeEnabled: true,
  tailscaleServePort: 443,
};
describe("mobile endpoint selection", () => {
  it("selects the matching private interface and prioritizes verified Serve", () => {
    const snapshot = { serverExposureState: state, advertisedEndpoints: [direct, wifi, serve] };
    expect(mobileOrigin(snapshot, "wifi")).toBe(lan);
    expect(mobileOrigin(snapshot, "remote")).toBe(dns);
    expect(
      mobileOrigin(
        { ...snapshot, advertisedEndpoints: [{ ...serve, status: "unavailable" }, direct] },
        "remote",
      ),
    ).toBe(ip);
  });
  it("allows only verified Serve when the backend is loopback-only", () => {
    const local = { ...state, mode: "local-only" as const, endpointUrl: null };
    const snapshot = { serverExposureState: local, advertisedEndpoints: [direct, wifi] };
    expect(mobileOrigin(snapshot, "remote")).toBeNull();
    expect(mobileOrigin(snapshot, "wifi")).toBeNull();
    expect(mobileOrigin({ ...snapshot, advertisedEndpoints: [serve] }, "remote")).toBe(dns);
  });
  it("rejects unrelated, untrusted, stale and public addresses", () => {
    for (const url of [
      "http://localhost",
      "http://0.0.0.0",
      "http://192.168.2.1.example.com",
      "http://8.8.8.8",
      "http://user@192.168.31.5:3773",
      "http://192.168.31.5:3773/?query",
    ]) {
      expect(
        mobileOrigin(
          {
            serverExposureState: { ...state, endpointUrl: url },
            advertisedEndpoints: [endpoint("desktop-lan", url)],
          },
          "wifi",
        ),
      ).toBeNull();
    }
    expect(
      mobileOrigin(
        {
          serverExposureState: state,
          advertisedEndpoints: [endpoint("desktop-lan", "http://10.1.1.1")],
        },
        "wifi",
      ),
    ).toBeNull();
    expect(
      mobileOrigin(
        {
          serverExposureState: state,
          advertisedEndpoints: [
            { ...direct, source: "user" },
            endpoint("tailscale-ip", "http://100.128.0.1"),
            endpoint("tailscale-magicdns", "https://example.org"),
            { ...serve, status: "unknown" },
          ],
        },
        "remote",
      ),
    ).toBeNull();
  });
});
