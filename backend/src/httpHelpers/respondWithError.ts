import type { Response } from "express";
import Database from "better-sqlite3";
import type { RoomChapterAnswers } from "@study-platform/shared";
import Anthropic from "@anthropic-ai/sdk";
import { APIError, APIConnectionError } from "openai";
import { ConflictError, HttpError, isHttpError } from "../errors.js";

export function respondWithError(res: Response, error: unknown, fallbackMessage = "Internal server error.", options?: { answers?: RoomChapterAnswers; model?: string }): void {
  res.setHeader("Cache-Control", "no-store");
  if (error instanceof HttpError) {
    res.status(error.statusCode).json({ error: error.message, code: error.code });
  } else if (error instanceof Database.SqliteError && error.code.startsWith("SQLITE_BUSY")) {
    res.status(503).json({ error: "The database is busy. Please try again.", code: "DATABASE_BUSY" });
  } else if (error instanceof ConflictError) {
    res.status(409).json({ error: error.message, code: "REVISION_CONFLICT", ...(options?.answers ? { answers: options.answers } : {}) });
  } else if (isHttpError(error)) {
    res.status(error.statusCode).json({ error: error.message, code: error.statusCode === 404 ? "NOT_FOUND" : "INVALID_REQUEST" });
  } else if (error instanceof APIConnectionError || error instanceof Anthropic.APIConnectionError) {
    res.status(503).json({ code: "LLM_UNAVAILABLE", error: "The AI provider could not be reached. Please try again." });
  } else if ((error instanceof APIError || error instanceof Anthropic.APIError) && (error.status === 413
    || (error instanceof APIError && (error.code === "context_length_exceeded" || error.code === "string_above_max_length"))
    || /request too large|maximum context length|prompt is too long/i.test(error.message))) {
    console.error("AI provider rejected the input as too long", { status: error.status, code: error instanceof APIError ? error.code : undefined });
    res.status(422).json({ code: "LLM_INPUT_TOO_LONG", error: "Your answer is too long for the AI to process. Please shorten it and try again." });
  } else if (error instanceof APIError || error instanceof Anthropic.APIError) {
    // OpenRouter reports exhausted credit as 402, OpenAI as insufficient_quota; Gemini and Anthropic use 400.
    const quota = error.status === 402 || (error instanceof APIError && error.code === "insufficient_quota")
      || (error.status === 400 && /credit balance is too low/i.test(error.message));
    const invalid = error.status === 401 || (error.status === 400 && /api key not valid|API_KEY_INVALID/i.test(error.message));
    const isModelUnavailable = error.status === 403 || error.status === 404 || (error instanceof APIError && error.code === "model_not_found");
    res.status(invalid || isModelUnavailable ? 422 : 503).json({
      code: invalid ? "OWNER_KEY_INVALID" : quota ? "LLM_QUOTA_EXCEEDED" : isModelUnavailable ? "LLM_MODEL_UNAVAILABLE" : error.status === 429 ? "LLM_RATE_LIMITED" : "LLM_UNAVAILABLE",
      error: invalid ? "The room owner's AI provider key is invalid. Ask them to replace it."
        : quota ? "The room owner's AI provider account has insufficient quota."
        : isModelUnavailable ? (options?.model && error.status === 403 ? `The room owner's AI provider key has no access to the model ${options.model}. Ask the room owner to check their provider account or choose another model in their profile.`
          : options?.model ? `The AI provider can't run the model ${options.model}: it may have been retired, or the room owner's key has no access to it. Ask the room owner to choose another model in their profile.`
          : "The room owner's AI provider key cannot access the required model.")
        : "The AI provider is temporarily unavailable. Please try again.",
    });
  } else {
    // Provider SDK errors may embed Authorization headers. Do not serialize them.
    console.error("Request failed", { kind: error instanceof Error ? error.name : "UnknownError" });
    res.status(500).json({ error: fallbackMessage, code: "INTERNAL_ERROR" });
  }
}
