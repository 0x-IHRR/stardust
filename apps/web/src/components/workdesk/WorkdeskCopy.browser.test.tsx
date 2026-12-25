import { uiText } from "../../i18n";
import { GTProvider } from "gt-react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import stylesheet from "~/index.css?inline";
import zh from "../../i18n/translations/zh.json";
import { ThreadErrorBanner } from "../chat/ThreadErrorBanner";
import { localizeTerminalMessage } from "../ThreadTerminalDrawer";

const SHOTS = import.meta.env.VITE_ORG_SHOTS;

// The server's English notices (audit item 19 and the 2026-12-05 retest) read in Chinese.
it("shows the server-stop notices and the terminal folder errors in Chinese", async () => {
  using _locale = testUiLocale("zh-CN");
  await page.viewport(900, 420);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.prepend(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  await using screen = await render(
    <GTProvider locale="zh" translations={{ zh, en: {} } as never}>
      <div data-copy-proof="" className="flex flex-col gap-3 p-6">
        <ThreadErrorBanner error="Cancelled because the server shut down before the provider work completed." />
        <ThreadErrorBanner error="Cancelled because the server restarted before the provider work completed." />
        <ThreadErrorBanner error="Cancelled because the server process ended before the effect completed." />
      </div>
    </GTProvider>,
    { router: false },
  );
  for (const text of [
    "服务关闭时任务尚未完成，已取消本次运行。",
    "服务重启时任务尚未完成，已取消本次运行。",
    "服务进程结束时这一步尚未完成，已取消。",
  ]) {
    await expect.element(screen.getByText(text, { exact: true })).toBeVisible();
  }
  expect(screen.container.innerText).not.toMatch(/Cancelled because/);
  if (SHOTS) {
    await page.screenshot({
      path: "__org_shots__/fix2-19-server-notices.png",
      element: document.querySelector("[data-copy-proof]")!,
    } as never);
  }
  expect(localizeTerminalMessage("Failed to access terminal cwd: /Users/a/Documents/自媒体")).toBe(
    "无法访问终端所在的文件夹：/Users/a/Documents/自媒体",
  );
  expect(localizeTerminalMessage("Terminal cwd is not a directory: /tmp/x")).toBe(
    "终端路径不是文件夹：/tmp/x",
  );
  expect(
    localizeTerminalMessage(
      "Terminal folder does not exist: /tmp/y. Restore the folder at this path before retrying.",
    ),
  ).toBe("终端文件夹不存在：/tmp/y。请先恢复这个路径下的文件夹再重试。");
  expect(localizeTerminalMessage("Some other message")).toBe("Some other message");
});

it("uses the same task phases and inspector labels in Chinese", () => {
  using _locale = testUiLocale("zh-CN");
  expect(
    [
      "In progress",
      "In review",
      "Task blocked",
      "To confirm",
      "Task results",
      "Task activity",
      "Details",
      "Resolved, please continue.",
    ].map((k) => uiText(k)),
  ).toEqual(["进行中", "复核中", "卡住", "待确认", "成果", "动态", "详情", "已处理，请继续。"]);
});
