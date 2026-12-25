import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import stylesheet from "~/index.css?inline";

import { render } from "../../../test/render";
import { OrcaBotEditorDialog } from "./OrcaBotEditorDialog";

/** The dialog needs its layout: without it the backdrop sits over the buttons. */
function styled(): Disposable {
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.prepend(style);
  return { [Symbol.dispose]: () => style.remove() };
}

it("asks two things for a new assistant and still sends every field", async () => {
  const onSubmit = vi.fn();
  await page.viewport(1200, 900);
  using _style = styled();
  await using _screen = await render(
    <OrcaBotEditorDialog
      open
      onOpenChange={() => {}}
      initialBot={null}
      projects={[]}
      onSubmit={onSubmit}
    />,
  );
  await expect.element(page.getByRole("dialog")).toBeVisible();
  expect(document.querySelectorAll('[role="dialog"] input')).toHaveLength(2);
  expect(document.querySelectorAll('[role="dialog"] textarea')).toHaveLength(0);

  await userEvent.fill(page.getByLabelText("名称"), "视觉总监");
  await userEvent.fill(page.getByLabelText("负责什么"), "界面和配图");
  await userEvent.click(page.getByRole("button", { name: "更多设置" }));
  const [soul, memory] = document.querySelectorAll('[role="dialog"] textarea');
  await userEvent.fill(soul!, "发布前先问我");
  await userEvent.fill(memory!, "喜欢现在的样子");
  await userEvent.fill(page.getByPlaceholder("例如：星尘, stardust, 发版, 侧边栏"), "界面，配图");
  await userEvent.click(page.getByRole("button", { name: "星紫" }));
  // Folding the extra settings away again loses nothing.
  await userEvent.click(page.getByRole("button", { name: "更多设置" }));
  await userEvent.click(page.getByRole("button", { name: "创建助手" }));

  expect(onSubmit).toHaveBeenCalledWith({
    name: "视觉总监",
    avatar: "视",
    accent: "violet",
    role: "界面和配图",
    soul: "发布前先问我",
    memory: "喜欢现在的样子",
    projectKeys: [],
    keywords: ["界面", "配图"],
  });
});

it("opens an existing assistant with everything it already has", async () => {
  const onSubmit = vi.fn();
  const existing = {
    name: "发版官",
    avatar: "发",
    accent: "amber" as const,
    role: "打包",
    soul: "先验签",
    memory: "别动在用版本",
    projectKeys: ["env:proj"],
    keywords: ["发版"],
  };
  await page.viewport(1200, 900);
  using _style = styled();
  await using _screen = await render(
    <OrcaBotEditorDialog
      open
      onOpenChange={() => {}}
      initialBot={{ id: "bot", createdAt: "2026-01-01T00:00:00.000Z", ...existing } as never}
      projects={[]}
      onSubmit={onSubmit}
    />,
  );
  await expect.element(page.getByRole("button", { name: "保存修改" })).toBeVisible();
  expect(document.querySelectorAll('[role="dialog"] textarea')).toHaveLength(2);
  await userEvent.click(page.getByRole("button", { name: "保存修改" }));
  expect(onSubmit).toHaveBeenCalledWith(existing);
});

it("keeps edits on cancellation and deletes only after explicit confirmation", async () => {
  const onDelete = vi.fn();
  const close = vi.fn();
  await page.viewport(1200, 900);
  using _style = styled();
  await using _screen = await render(
    <>
      <OrcaBotEditorDialog
        open
        onOpenChange={close}
        initialBot={
          {
            id: "bot",
            name: "发版官",
            role: "打包",
            avatar: "发",
            accent: "amber",
            projectKeys: [],
            keywords: [],
            soul: "",
            memory: "",
          } as never
        }
        projects={[]}
        onSubmit={vi.fn()}
        onDelete={onDelete}
      />
      <ConfirmDialogHost />
    </>,
  );
  const editor = page.getByRole("dialog");
  const alert = page.getByRole("alertdialog");
  await userEvent.fill(page.getByLabelText("名称"), "未保存");
  await userEvent.click(editor.getByRole("button", { name: "删除助手" }));
  await expect.element(alert).toBeVisible();
  expect(alert.element().textContent).toContain("发版官");
  await userEvent.keyboard("{Enter}");
  expect(onDelete).not.toHaveBeenCalled();
  await userEvent.click(alert.getByRole("button", { name: /取消|Cancel/ }));
  await expect.element(alert).not.toBeInTheDocument();
  expect(close).not.toHaveBeenCalled();
  expect(onDelete).not.toHaveBeenCalled();
  await expect.element(page.getByLabelText("名称")).toHaveValue("未保存");
  await userEvent.click(editor.getByRole("button", { name: "删除助手" }));
  await userEvent.click(alert.getByRole("button", { name: "删除助手" }));
  await vi.waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
  expect(close).toHaveBeenCalledWith(false);
});
