import { describe, expect, it } from "vite-plus/test";

import { emptyOrgSnapshot } from "../organization/orgLogic";
import { hasUsedAssistants } from "./assistantUse";

const bot = { id: "bot-chief", name: "星尘总管家" };
const snapshot = { ...emptyOrgSnapshot(), bots: [bot as never] };

describe("hasUsedAssistants", () => {
  it("is false for seeded assistants and ordinary conversations", () => {
    expect(hasUsedAssistants(snapshot, [{ environmentId: "a", title: "修个错别字" }], "a")).toBe(
      false,
    );
  });

  it("finds an assistant's own conversation on this computer only", () => {
    const thread = { environmentId: "a", title: bot.name };
    expect(hasUsedAssistants(snapshot, [thread], "a")).toBe(true);
    expect(hasUsedAssistants(snapshot, [thread], "b")).toBe(false);
  });

  it("counts recorded assistant work", () => {
    expect(hasUsedAssistants({ ...snapshot, workItems: [{} as never] }, [], "a")).toBe(true);
  });
});
