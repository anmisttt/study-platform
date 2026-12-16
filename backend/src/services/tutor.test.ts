import type { TextPromptClient } from "@langfuse/client";
import type { TutorEvaluationRequest } from "../prompts/user-prompt.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TUTOR_MODELS } from "@study-platform/shared";
import { Tutor, tutorLangfuseConfig, tutorLangfuseTraceAttributes } from "./tutor.js";

vi.mock("../observability/langfuse.js", () => ({ initializeLangfuseTracing: vi.fn() }));

const request: TutorEvaluationRequest = {
  itemType: "theory",
  question: "What is replication?",
  userResponse: "Keeping copies of the same data.",
  referenceAnswer: "Replication stores copies of data on multiple nodes.",
  llmPrompt: "prompt sent to the model",
};

function systemPrompt(): TextPromptClient {
  return {
    name: "theory-system-prompt",
    version: 7,
    isFallback: false,
  } as TextPromptClient;
}

describe("tutor Langfuse config", () => {
  it("uses one generation and adds the reference answer to generation metadata", () => {
    expect(
      tutorLangfuseConfig(request, systemPrompt()),
    ).toEqual({
      generationName: "grade-answer",
      langfusePrompt: systemPrompt(),
      generationMetadata: {
        reference_answer: request.referenceAnswer,
      },
    });
  });

  it("adds chapter and question identifiers to trace-level metadata", () => {
    expect(
      tutorLangfuseTraceAttributes(request, {
        sessionId: "room-1",
        metadata: { chapterNumber: "1", questionRef: "practice-1" },
      }),
    ).toEqual({
      traceName: "evaluate-tutor-answer",
      sessionId: "room-1",
      tags: ["tutor", "answer-evaluation", "theory"],
      metadata: { chapterNumber: "1", questionRef: "practice-1" },
    });
  });
});

it("attributes room costs to the owner and records the initiator separately", () => {
  const attributes = tutorLangfuseTraceAttributes(request, {
    userId: "owner", sessionId: "room", metadata: { actorId: "guest-account" },
  });
  expect(attributes.userId).toBe("owner");
  expect(attributes.sessionId).toBe("room");
  expect(attributes.metadata).toMatchObject({ actorId: "guest-account" });
});

describe("tutor model", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([[undefined, TUTOR_MODELS.gemini.default], ["gemini-4-carbon", "gemini-4-carbon"]])("sends model %s as %s", async (model, sent) => {
    const fetch = vi.fn(async () => Response.json({
      id: "chat", object: "chat.completion", created: 0, model: sent,
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"rating":4,"comment":"Good."}' } }],
    }));
    vi.stubGlobal("fetch", fetch);
    const tutor = new Tutor({ systemPrompt: { ...systemPrompt(), compile: () => "system prompt" } as TextPromptClient, provider: "gemini", model, apiKey: "AIzaTestKey", temperature: 1 });
    expect(await tutor.evaluateAnswer(request)).toEqual({ rating: 4, comment: "Good." });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("generativelanguage.googleapis.com");
    expect(JSON.parse(String(init.body)).model).toBe(sent);
  });
});
