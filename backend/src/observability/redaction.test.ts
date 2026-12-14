import { describe, expect, it, vi } from "vitest";
import type { LangfuseSpanProcessor } from "@langfuse/otel";
import { maskTraceData, redactTraceSpan, redactTraceValue } from "./redaction.js";

describe("credential redaction before trace export", () => {
  it("masks OpenAI keys in text and credential fields in serialized metadata", () => {
    const value = redactTraceValue({ input: "My key is sk-proj-private_123456", metadata: JSON.stringify({ apiKey: "arbitrary-secret", model: "gpt-5.5" }), tokens: 12 });
    expect(JSON.stringify(value)).not.toContain("private_123456");
    expect(JSON.stringify(value)).not.toContain("arbitrary-secret");
    expect(value).toMatchObject({ tokens: 12 });
  });
  it("masks text that only looks like JSON and logs the first failure without the text", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(redactTraceValue("plain answer with sk-proj-private_123456")).toBe("plain answer with [REDACTED]");
      expect(error).not.toHaveBeenCalled();
      expect(redactTraceValue("{ key: sk-proj-private_123456 }")).toBe("{ key: [REDACTED] }");
      expect(redactTraceValue("{ return x; }")).toBe("{ return x; }");
      expect(redactTraceValue("[REDACTED]")).toBe("[REDACTED]");
      expect(error).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(error.mock.calls)).not.toContain("private_123456");
    } finally { error.mockRestore(); }
  });
  it("masks API key headers by name", () => {
    const value = redactTraceValue({ headers: { "x-api-key": "arbitrary-secret", "X-Goog-Api-Key": "arbitrary-secret", "content-type": "application/json" } });
    expect(JSON.stringify(value)).not.toContain("arbitrary-secret");
    expect(value).toMatchObject({ headers: { "content-type": "application/json" } });
  });
  it("masks provider keys in data passed to the Langfuse mask callback", () => {
    const masked = maskTraceData({ data: JSON.stringify({ input: "keys sk-ant-private_123456 and AIzaPrivate_123456", model: "claude-opus-5-5" }) });
    expect(masked).not.toContain("private_123456");
    expect(masked).not.toContain("Private_123456");
    expect(JSON.parse(masked)).toMatchObject({ model: "claude-opus-5-5" });
    expect(maskTraceData({ data: { note: "sk-proj-private_123456" } })).toEqual({ note: "[REDACTED]" });
  });
  it("also redacts provider errors that bypass the standard mask callback", () => {
    const span = {
      attributes: { authorization: "arbitrary-secret", "langfuse.observation.status_message": "Incorrect key: arbitrary-secret", "langfuse.observation.input": "student answer" },
      status: { code: 2, message: "arbitrary-secret" },
      events: [{ attributes: { apiKey: "arbitrary-secret", "exception.message": "arbitrary-secret", "exception.stacktrace": "arbitrary-secret" } }],
    };
    redactTraceSpan(span as unknown as Parameters<LangfuseSpanProcessor["onEnd"]>[0]);
    expect(JSON.stringify(span)).not.toContain("arbitrary-secret");
    expect(span.attributes["langfuse.observation.input"]).toBe("student answer");
  });
});
