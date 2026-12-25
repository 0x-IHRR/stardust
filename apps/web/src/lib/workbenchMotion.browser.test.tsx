import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { act, fakeTimers, render } from "../../test/render";
import { WorkbenchDisclosure } from "../components/sidebar/WorkbenchDisclosure";
import { BOOT_FADE_MS, dismissBootShell } from "./bootShell";
import { MOTION, useHeldValue } from "./workbenchMotion";

function Folder({ appear = false, startOpen = true }: { appear?: boolean; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div>
      <button type="button" onClick={() => setOpen((value) => !value)}>
        toggle
      </button>
      <WorkbenchDisclosure open={open} appear={appear}>
        <p data-testid="content">inside</p>
      </WorkbenchDisclosure>
    </div>
  );
}

const content = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-testid="content"]');
const folder = (root: HTMLElement) => root.querySelector<HTMLElement>(".workbench-disclosure");

describe("a disclosure that folds instead of vanishing", () => {
  it("keeps its content, inert, while it folds, then unmounts it", async () => {
    await using screen = await render(<Folder />);
    expect(content(screen.container)).not.toBeNull();
    expect(folder(screen.container)?.hasAttribute("data-closing")).toBe(false);
    await screen.getByRole("button", { name: "toggle" }).click();
    // The fold is still playing: the content is there but can no longer be reached.
    const closing = folder(screen.container);
    expect(closing?.hasAttribute("data-closing")).toBe(true);
    expect(closing?.hasAttribute("inert")).toBe(true);
    expect(closing?.getAttribute("aria-hidden")).toBe("true");
    expect(content(screen.container)).not.toBeNull();
    // After the exit time it leaves the DOM.
    await expect.poll(() => content(screen.container), { timeout: MOTION.exit * 4 }).toBeNull();
  });

  it("reverses when it is reopened mid-fold", async () => {
    using _timers = fakeTimers();
    await using screen = await render(<Folder />);
    const toggle = screen.getByRole("button", { name: "toggle" });
    await toggle.click();
    expect(folder(screen.container)?.hasAttribute("data-closing")).toBe(true);
    await toggle.click();
    const reopened = folder(screen.container);
    expect(reopened?.hasAttribute("data-closing")).toBe(false);
    expect(reopened?.hasAttribute("inert")).toBe(false);
    // The pending unmount deadline was cancelled: the content is still there afterwards.
    await act(() => vi.advanceTimersByTimeAsync(MOTION.exit * 2));
    expect(content(screen.container)).not.toBeNull();
  });

  it("is already there, not unfolding, when it starts open; unfolds when it appears on a change", async () => {
    await using still = await render(<Folder />);
    expect(folder(still.container)?.hasAttribute("data-initial")).toBe(true);
    await using unfolding = await render(<Folder appear />);
    expect(folder(unfolding.container)?.hasAttribute("data-initial")).toBe(false);
  });

  it("is absent until opened when it starts closed", async () => {
    await using screen = await render(<Folder startOpen={false} />);
    expect(content(screen.container)).toBeNull();
    await screen.getByRole("button", { name: "toggle" }).click();
    expect(content(screen.container)).not.toBeNull();
    expect(folder(screen.container)?.hasAttribute("data-initial")).toBe(false);
  });
});

describe("a value that is held while its content folds away", () => {
  function Held({ value }: { value: { id: string; label: string } | null }) {
    const held = useHeldValue(value ?? undefined, (item) => item.id);
    return <p data-testid="held">{held?.label ?? "none"}</p>;
  }

  it("shows the last value after it goes away and follows a changed one", async () => {
    await using screen = await render(<Held value={{ id: "a", label: "first" }} />);
    const text = () => screen.container.querySelector('[data-testid="held"]')?.textContent;
    expect(text()).toBe("first");
    await screen.rerender(<Held value={null} />);
    expect(text()).toBe("first");
    await screen.rerender(<Held value={{ id: "b", label: "second" }} />);
    expect(text()).toBe("second");
    // The same id with a rebuilt object shows the live content, not a stale copy.
    await screen.rerender(<Held value={{ id: "b", label: "second, edited" }} />);
    expect(text()).toBe("second, edited");
  });
});

describe("the boot layer", () => {
  function mountShell() {
    const shell = document.createElement("div");
    shell.id = "boot-shell";
    document.body.append(shell);
    return shell;
  }

  it("fades out and is then removed, and tells the app it is entering", async () => {
    const shell = mountShell();
    dismissBootShell();
    expect(shell.hasAttribute("data-leaving")).toBe(true);
    expect(document.documentElement.hasAttribute("data-app-entering")).toBe(true);
    await expect
      .poll(() => document.getElementById("boot-shell"), { timeout: BOOT_FADE_MS * 4 })
      .toBeNull();
    expect(document.documentElement.hasAttribute("data-app-entering")).toBe(false);
  });

  it("stays up when the start failed", () => {
    const shell = mountShell();
    const error = document.createElement("div");
    error.id = "boot-error";
    shell.append(error);
    dismissBootShell();
    expect(shell.hasAttribute("data-leaving")).toBe(false);
    shell.remove();
  });
});
