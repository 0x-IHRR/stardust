import { expect, it } from "vite-plus/test";
import { shouldNotifySkip } from "./QuestionSkip.ts";
it("delivers a manual skip only to its still running turn", () => {
  expect(shouldNotifySkip(true, "one", "one", true)).toBe(true);
  expect(shouldNotifySkip(true, "one", "two", true)).toBe(false);
  expect(shouldNotifySkip(false, "one", "one", true)).toBe(false);
  expect(shouldNotifySkip(true, null, null, true)).toBe(false);
  expect(shouldNotifySkip(true, "one", "one", false)).toBe(false);
});
