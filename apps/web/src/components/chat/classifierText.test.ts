import { describe, expect, it } from "vite-plus/test";
import { classifierText } from "./useAutoModelRoute";

describe("classifierText", () => {
  it("keeps short messages and drops system reminders", () => {
    expect(classifierText("  修一下登录 bug <system-reminder>ignore</system-reminder> ")).toBe(
      "修一下登录 bug",
    );
  });

  it("reads the first 3000 and last 1000 characters of a long message", () => {
    const text = `${"a".repeat(3000)}${"m".repeat(2000)}${"z".repeat(1000)}`;
    const trimmed = classifierText(text);
    expect(trimmed.startsWith("a".repeat(3000))).toBe(true);
    expect(trimmed.endsWith("z".repeat(1000))).toBe(true);
    expect(trimmed).not.toContain("m");
  });
});
