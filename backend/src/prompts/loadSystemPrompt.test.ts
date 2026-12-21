import type { LangfuseClient } from "@langfuse/client";
import { describe, expect, it, vi } from "vitest";
import { loadSystemPrompt } from "./loadSystemPrompt.js";

function stubClient(name: string) {
  const prompt = {
    name,
    version: 3,
    isFallback: false,
    compile: vi.fn(() => "compiled system prompt"),
  };
  const get = vi.fn().mockResolvedValue(prompt);
  return { prompt, get, langfuse: { prompt: { get } } as unknown as LangfuseClient };
}

describe("loadSystemPrompt", () => {
  it.each([
    ["theory", "theory-system-prompt"],
    ["practice", "practice-system-prompt"],
  ] as const)("loads the production %s prompt without a fallback", async (type, promptName) => {
    const { prompt, get, langfuse } = stubClient(promptName);

    const loaded = await loadSystemPrompt(type, { langfuse });

    expect(get).toHaveBeenCalledWith(promptName, {
      label: "production",
      type: "text",
    });
    expect(loaded).toBe(prompt);
    expect(prompt.compile).not.toHaveBeenCalled();
  });

  it("loads a candidate label when one is given", async () => {
    const { get, langfuse } = stubClient("theory-system-prompt");

    await loadSystemPrompt("theory", { label: "staging", langfuse });

    expect(get).toHaveBeenCalledWith("theory-system-prompt", {
      label: "staging",
      type: "text",
    });
  });
});
