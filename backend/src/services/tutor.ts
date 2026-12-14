import Anthropic from "@anthropic-ai/sdk";
import type { CheckResult, LlmProvider } from "@study-platform/shared";
import type { TextPromptClient } from "@langfuse/client";
import { observeOpenAI, type LangfuseConfig } from "@langfuse/openai";
import { propagateAttributes, startActiveObservation, type PropagateAttributesParams } from "@langfuse/tracing";
import { OpenAI } from "openai";
import type { TutorEvaluationRequest } from "../prompts/user-prompt.js";
import { initializeLangfuseTracing } from "../observability/langfuse.js";

export type TutorTraceContext = {
  sessionId?: string;
  userId?: string;
  metadata?: Record<string, string>;
};

export const TUTOR_MODELS: Record<LlmProvider, string> = {
  openai: "gpt-5.5",
  anthropic: "claude-opus-5-5",
  gemini: "gemini-3.8-flash",
  openrouter: "openai/gpt-5.5",
};

/** Gemini and OpenRouter speak the OpenAI chat completions API. */
const BASE_URLS: Partial<Record<LlmProvider, string>> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/",
  openrouter: "https://openrouter.ai/api/v1",
};

const GRADE_SCHEMA = {
  type: "object",
  properties: {
    rating: { type: "number" },
    comment: { type: "string" },
  },
  required: ["rating", "comment"],
  additionalProperties: false,
};

export function tutorLangfuseConfig(
  request: TutorEvaluationRequest,
  systemPrompt: TextPromptClient,
): LangfuseConfig {
  return {
    generationName: "grade-answer",
    langfusePrompt: systemPrompt,
    generationMetadata: {
      reference_answer: request.referenceAnswer,
    },
  };
}

export function tutorLangfuseTraceAttributes(
  request: TutorEvaluationRequest,
  traceContext: TutorTraceContext = {},
): PropagateAttributesParams {
  return {
    traceName: "evaluate-tutor-answer",
    sessionId: traceContext.sessionId,
    ...(traceContext.userId ? { userId: traceContext.userId } : {}),
    tags: ["tutor", "answer-evaluation", request.itemType],
    ...(traceContext.metadata ? { metadata: traceContext.metadata } : {}),
  };
}

export class Tutor {
  private readonly systemPrompt: TextPromptClient;
  private readonly model: string;
  private readonly temperature: number;
  private readonly maxTokens?: number;
  private readonly client: OpenAI | Anthropic;

  constructor({ systemPrompt, provider = "openai", model = TUTOR_MODELS[provider], apiKey, temperature, maxTokens }: {
    systemPrompt: TextPromptClient, provider?: LlmProvider, model?: string, apiKey: string, temperature: number, maxTokens?: number,
  }) {
    initializeLangfuseTracing();
    this.systemPrompt = systemPrompt;
    this.model = model;
    this.temperature = temperature;
    this.maxTokens = maxTokens;
    this.client = provider === "anthropic" ? new Anthropic({ apiKey }) : new OpenAI({ apiKey, baseURL: BASE_URLS[provider] });
  }

  private async askOpenAiCompatible(client: OpenAI, request: TutorEvaluationRequest): Promise<string> {
    const response = await observeOpenAI(client, tutorLangfuseConfig(request, this.systemPrompt)).chat.completions.create({
      model: this.model,
      messages: [
        { role: "system", content: this.systemPrompt.compile() },
        { role: "user", content: request.llmPrompt },
      ],
      temperature: this.temperature,
      max_tokens: this.maxTokens,
      response_format: {
        type: "json_schema",
        json_schema: { name: "answer_evaluation", strict: true, schema: GRADE_SCHEMA },
      },
    });
    const content = response.choices[0]?.message.content;
    if (!content) throw new Error("No response from the model");
    return content;
  }

  private async askClaude(client: Anthropic, request: TutorEvaluationRequest): Promise<string> {
    const { name, version, isFallback } = this.systemPrompt;
    const system = this.systemPrompt.compile();
    return startActiveObservation("grade-answer", async generation => {
      generation.update({
        model: this.model,
        prompt: { name, version, isFallback },
        input: [{ role: "system", content: system }, { role: "user", content: request.llmPrompt }],
        metadata: { reference_answer: request.referenceAnswer },
      });
      // Claude Opus 5.5 rejects sampling parameters, so temperature is not sent.
      const response = await client.beta.messages.create({
        model: this.model,
        max_tokens: this.maxTokens ?? 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system,
        messages: [{ role: "user", content: request.llmPrompt }],
        output_config: { format: { type: "json_schema", schema: GRADE_SCHEMA } },
      });
      const text = response.content.find(block => block.type === "text");
      generation.update({
        output: text?.text,
        usageDetails: { input: response.usage.input_tokens, output: response.usage.output_tokens },
      });
      if (response.stop_reason === "refusal" || !text?.text) throw new Error("No response from the model");
      return text.text;
    }, { asType: "generation" });
  }

  public async evaluateAnswer(
    request: TutorEvaluationRequest,
    traceContext: TutorTraceContext = {},
  ): Promise<CheckResult> {
    return propagateAttributes(tutorLangfuseTraceAttributes(request, traceContext), async () => {
      const content = this.client instanceof Anthropic
        ? await this.askClaude(this.client, request)
        : await this.askOpenAiCompatible(this.client, request);
      return JSON.parse(content) as CheckResult;
    });
  }
}
