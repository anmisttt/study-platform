import type { LangfuseClient, TextPromptClient } from "@langfuse/client";
import type { QuestionType } from "@study-platform/shared";
import { langfuseClient } from "../observability/client.js";

const systemPromptNameByType: Record<QuestionType, string> = {
  practice: "practice-system-prompt",
  theory: "theory-system-prompt",
};

export function loadSystemPrompt(
  type: QuestionType,
  {
    label = "production",
    langfuse = langfuseClient(),
  }: { label?: string; langfuse?: LangfuseClient } = {},
): Promise<TextPromptClient> {
  return langfuse.prompt.get(systemPromptNameByType[type], {
    label,
    type: "text",
  });
}
