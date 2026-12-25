import { describe, expect, it } from "vite-plus/test";
import {
  buildTurnIntentPrompt,
  parseTurnIntentAnswer,
  pickClassifierModel,
} from "./TurnIntentClassification.ts";

describe("turn intent classification", () => {
  it("numbers the intents from 1 and keeps the message as data", () => {
    const prompt = buildTurnIntentPrompt("修一下登录报错", ["a quick question", "fixing a bug"]);
    expect(prompt).toContain("1. a quick question\n2. fixing a bug");
    expect(prompt).toContain("<message>\n修一下登录报错\n</message>");
  });

  it("reads the first whole number: 1..n an intent, 0 none, anything else a failure", () => {
    expect(parseTurnIntentAnswer("2", 3)).toBe(1);
    expect(parseTurnIntentAnswer("Answer: 1.", 3)).toBe(0);
    expect(parseTurnIntentAnswer("0", 3)).toBeNull();
    expect(parseTurnIntentAnswer("7", 3)).toBeUndefined();
    expect(parseTurnIntentAnswer("none", 3)).toBeUndefined();
  });

  it("classifies with a fast small model before a cheaper slow one", () => {
    const choices = [{ model: "gpt-6-luna" }, { model: "claude-haiku-5-5" }, { model: "claude-opus-5-5" }];
    const rates = new Map([
      ["gpt-6-luna", 1],
      ["claude-haiku-5-5", 2],
      ["claude-opus-5-5", 9],
    ]);
    expect(pickClassifierModel(choices, rates)?.model).toBe("claude-haiku-5-5");
    // Unpriced fast models still beat priced slow ones; with no fast model the cheapest priced wins.
    expect(pickClassifierModel(choices, new Map())?.model).toBe("claude-haiku-5-5");
    expect(pickClassifierModel([{ model: "a" }, { model: "b" }], new Map([["b", 1]]))?.model).toBe("b");
    expect(pickClassifierModel([{ model: "a" }, { model: "b" }], new Map())).toBeNull();
  });
});
