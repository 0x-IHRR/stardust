import { randomUUID } from "~/lib/utils";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useMessages } from "gt-react";
import { CircleCheck, Copy, RefreshCw, Smartphone } from "lucide-react";
import { usePrimaryEnvironment } from "~/state/environments";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isLocalEnvironmentDisabled } from "~/localEnvironment";
import { useEnvironmentScope } from "~/state/session";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { authEnvironment } from "~/state/auth";
import {
  readDesktopNetworkAccess,
  refreshDesktopNetworkAccessState,
  type DesktopNetworkAccessSnapshot,
} from "~/state/desktopNetworkAccess";
import { mobileOrigin, type MobileMode } from "~/state/mobilePairing";
import { resolveDesktopPairingUrl } from "../settings/pairingUrls";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { QRCodeSvg } from "../ui/qr-code";
import "./mobileConnect.css";

const useOpen = create(() => ({ open: false }));
export const hasMobileConnect = () =>
  typeof window !== "undefined" &&
  !!window.desktopBridge?.getAdvertisedEndpoints &&
  !isLocalEnvironmentDisabled();
export const openMobileConnect = () => useOpen.setState({ open: true });
const close = () => useOpen.setState({ open: false });
const MODE_KEY = "stardust:mobile-mode";
interface Grant {
  environmentId: NonNullable<ReturnType<typeof usePrimaryEnvironment>>["environmentId"];
  id: string;
  label: string;
  credential: string;
  expires: number;
}

export function MobileConnectDialog() {
  const open = useOpen((s) => s.open);
  return open && hasMobileConnect() ? (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogPopup className="mobile-connect" bottomStickOnMobile={false}>
        <DialogTitle className="text-[15px]">连手机</DialogTitle>
        <PairingPanel />
      </DialogPopup>
    </Dialog>
  ) : null;
}

function PairingPanel() {
  const [mode, setMode] = useState<MobileMode>(() =>
    localStorage.getItem(MODE_KEY) === "remote" ? "remote" : "wifi",
  );
  const [network, setNetwork] = useState<DesktopNetworkAccessSnapshot | null>(null);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(true);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [now, setNow] = useState(Date.now);
  const [copy, setCopy] = useState("");
  const environment = usePrimaryEnvironment();
  const environmentId = environment?.environmentId ?? null;
  const connected = environment?.connection.phase === "connected";
  const maintain = useEnvironmentScope(environmentId, "environment:maintain");
  const canPair = useEnvironmentScope(environmentId, "access:write");
  const canObserve = useEnvironmentScope(environmentId, "access:read");
  const messages = useMessages();
  const event = useEnvironmentQuery(
    environmentId && canObserve
      ? authEnvironment.accessChanges({ environmentId, input: null })
      : null,
    messages,
  ).data;
  const access = event?.type === "snapshot" ? event.payload : null;
  const createGrant = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const revoke = useAtomCommand(authEnvironment.revokePairingLink, { reportFailure: false });
  const active = useRef<Grant | null>(null);
  const generation = useRef(0);
  const origin = network && mobileOrigin(network, mode);
  const client =
    grant && access?.clientSessions.find((s) => s.client.label === grant.label)?.client;
  const [seenGrantId, setSeenGrantId] = useState<string | null>(null);
  const listed = grant && access?.pairingLinks.some((link) => link.id === grant.id);
  useEffect(() => {
    if (listed && grant) setSeenGrantId(grant.id);
  }, [listed, grant]);
  const removed = grant && seenGrantId === grant.id && listed === false;
  const seconds = grant ? Math.max(0, Math.ceil((grant.expires - now) / 1000)) : 0;
  const expired = !!grant && (!seconds || removed);
  const url =
    origin &&
    grant &&
    grant.environmentId === environmentId &&
    canPair &&
    maintain &&
    !client &&
    !expired
      ? resolveDesktopPairingUrl(origin, grant.credential)
      : null;

  const discard = useStableCallback(async () => {
    const old = active.current;
    if (!old) return true;
    if (old.expires > Date.now()) {
      const result = await revoke({ environmentId: old.environmentId, input: { id: old.id } });
      if (result._tag !== "Success") return false;
    }
    if (active.current === old) active.current = null;
    return true;
  });
  const load = useStableCallback(async (action: "scan" | "enable" | "refresh") => {
    const id = ++generation.current;
    setIssue("");
    setBusy(true);
    setCopy("");
    setNetwork(null);
    const updateNetwork = async () => {
      if (action === "refresh") {
        const discarded = await discard();
        if (id !== generation.current) return;
        if (!discarded) {
          setIssue("旧链接未能撤销，请重试");
          return;
        }
        setGrant(null);
      }
      if (action === "enable") {
        if (!maintain || !canPair || !window.desktopBridge) {
          setIssue("未能开启局域网访问，请检查连接设置");
          return;
        }
        await window.desktopBridge.setServerExposureMode("network-accessible");
        refreshDesktopNetworkAccessState();
      }
      const current = await readDesktopNetworkAccess();
      if (id === generation.current) setNetwork(current);
    };
    await updateNetwork()
      .catch(() => {
        if (id === generation.current)
          setIssue(
            action === "enable"
              ? "未能开启局域网访问，请检查连接设置"
              : "暂时无法读取网络设置，请重试",
          );
      })
      .finally(() => {
        if (id === generation.current) setBusy(false);
      });
  });
  useEffect(() => {
    void load("scan");
    return () => {
      generation.current++;
      void discard();
    };
  }, [load, discard]);
  const issueGrant = useStableCallback(async () => {
    if (!environmentId) return;
    const id = ++generation.current;
    const label = "星尘手机 · " + randomUUID().slice(0, 8);
    setBusy(true);
    const requestGrant = async () => {
      const result = await createGrant({
        environmentId,
        input: { label, scopes: ["orchestration:read", "orchestration:operate"] },
      });
      if (result._tag !== "Success") {
        if (id === generation.current) setIssue("暂时无法生成配对码，请重试");
        return;
      }
      const { credential, id: linkId, expiresAt } = result.value;
      if (id !== generation.current) {
        await revoke({ environmentId, input: { id: linkId } });
        return;
      }
      const next = {
        environmentId,
        id: linkId,
        credential,
        label,
        expires: expiresAt.epochMilliseconds,
      };
      active.current = next;
      setNow(Date.now());
      setGrant(next);
    };
    await requestGrant()
      .catch(() => {
        if (id === generation.current) setIssue("暂时无法生成配对码，请重试");
      })
      .finally(() => {
        if (id === generation.current) setBusy(false);
      });
  });
  useEffect(() => {
    if (origin && !grant && !busy && !issue && connected && canPair && maintain) void issueGrant();
  }, [origin, grant, busy, issue, connected, canPair, maintain, issueGrant]);
  useEffect(() => {
    if (!grant || expired || client) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [grant, expired, client]);
  useEffect(() => {
    if (!copy) return;
    const timer = window.setTimeout(() => setCopy(""), 1200);
    return () => window.clearTimeout(timer);
  }, [copy]);
  const local = network?.serverExposureState.mode === "local-only" && !origin;
  const remote = mode === "remote";
  const waiting =
    busy ||
    (!issue && !!origin && !grant && !connected && environment?.connection.phase !== "error");
  const error =
    issue ||
    (environment?.connection.phase === "error" ? "暂时连不上本机服务，请重试" : "") ||
    (!waiting && connected && (!maintain || !canPair) ? "当前账号无权管理本机连接" : "");
  const missing = remote && !origin && !local && !error && !waiting;
  const device =
    client &&
    (/iPhone/i.test(client.userAgent ?? "") ? "iPhone" : client.os || client.browser || "手机");
  const emptyText = local
    ? "目前仅限本机访问"
    : missing
      ? "还没检测到 Tailscale"
      : !origin
        ? "没找到局域网地址"
        : "已失效";
  const hint =
    waiting || error
      ? null
      : local
        ? "开启后会重启后端，监听所有网卡。请只在可信网络使用，可在设置中关闭。"
        : missing
          ? "在这台电脑和手机上都装好 Tailscale，并登录同一个账号，在外面也能连回来。"
          : !origin
            ? "请连上 Wi-Fi 后点重试"
            : remote
              ? "在外面也能连回来 · 手机也要登录同一 Tailscale 账号"
              : "手机和这台电脑连同一个 Wi-Fi，扫码即用";
  // Keep the last link on screen while its row folds away, so the text does not vanish before the height does.
  const [keptOrigin, setKeptOrigin] = useState("");
  if (url && origin && keptOrigin !== origin) setKeptOrigin(origin);
  const shownOrigin = url && origin ? origin : keptOrigin;
  const bodyKey = client
    ? "client"
    : waiting
      ? "waiting"
      : error
        ? "error:" + error
        : url
          ? "qr"
          : "empty:" + emptyText;
  return (
    <>
      <div className="mobile-modes" data-mode={mode}>
        <span className="mobile-thumb" aria-hidden />
        {(["wifi", "remote"] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={mode === key}
            disabled={!!client}
            onClick={() => {
              if (key === mode) return;
              setMode(key);
              localStorage.setItem(MODE_KEY, key);
              setCopy("");
              void load("scan");
            }}
          >
            {key === "wifi" ? "同 Wi-Fi 秒连" : "外出远程"}
          </button>
        ))}
      </div>
      <div className="mobile-code" data-qr={!!url || undefined} aria-live="polite">
        <div className="mobile-swap" key={bodyKey}>
          {client ? (
            <>
              <CircleCheck size={36} />
              已连接 · {device}
            </>
          ) : waiting ? (
            <span className="animate-skeleton">正在准备…</span>
          ) : error ? (
            <>{error}</>
          ) : url ? (
            <QRCodeSvg value={url} size={210} level="M" marginSize={4} title="手机配对二维码" />
          ) : (
            <>
              <Smartphone size={34} strokeWidth={1.5} />
              {emptyText}
            </>
          )}
        </div>
      </div>
      {client ? (
        <button className="mobile-done" type="button" onClick={close}>
          完成
        </button>
      ) : (
        <>
          <div className="mobile-caption">
            <div>
              {hint && (
                <span className="mobile-swap" key={hint}>
                  {hint}
                </span>
              )}
              {url && (
                <span className="mobile-swap">
                  {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} 后失效 ·
                  扫过一次就失效
                </span>
              )}
            </div>
          </div>
          <div className="mobile-link" data-open={!!url} aria-hidden={!url} inert={!url}>
            <div>
              {shownOrigin && (
                <>
                  <code>{shownOrigin}/pair#token=••••••</code>
                  <small>
                    {shownOrigin.startsWith("http:") ? "HTTP · 仅限可信网络" : "HTTPS"} ·
                    扫码可查看对话、发起和批准任务
                  </small>
                </>
              )}
            </div>
          </div>
          <div className="mobile-actions">
            {local && !error ? (
              <button
                type="button"
                disabled={!maintain || !canPair || busy}
                onClick={() => void load("enable")}
              >
                开启局域网访问
              </button>
            ) : (
              <button
                type="button"
                disabled={waiting}
                onClick={() => void load(grant && !missing ? "refresh" : "scan")}
              >
                <RefreshCw size={14} />
                {missing ? "重新检测" : error || !origin ? "重试" : "刷新"}
              </button>
            )}
            {missing ? (
              <a href="https://tailscale.com/" target="_blank" rel="noreferrer">
                了解 Tailscale
              </a>
            ) : url ? (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopy("已复制");
                  } catch {
                    setCopy("复制失败");
                  }
                }}
              >
                <Copy size={14} />
                {copy || "复制链接"}
              </button>
            ) : null}
          </div>
          <ol style={{ opacity: url ? 1 : 0.55 }}>
            <li>用手机相机扫码，打开星尘</li>
            <li>
              点分享，选「添加到主屏幕」 <small>安卓在 Chrome 菜单里</small>
            </li>
          </ol>
        </>
      )}
    </>
  );
}
