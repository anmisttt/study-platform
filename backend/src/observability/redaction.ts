import type { LangfuseSpanProcessor, MaskFunction } from "@langfuse/otel";

const credentialField = /^(authorization|cookie|set-cookie|password|api[-_]?key|x-api-key|x-goog-api-key|client[-_]?secret|access[-_]?token|refresh[-_]?token)$/i;
let isParseFailureLogged = false;
export function redactTraceValue(value: unknown): unknown {
  if (typeof value === "string") {
    if (value !== "[REDACTED]" && /^\s*(?:\{[\s\S]*\}|\[[\s\S]*\])\s*$/.test(value)) {
      try {
        return JSON.stringify(redactTraceValue(JSON.parse(value)));
      } catch (error) {
        // Answers like `{ return x; }` fail here routinely, so log once; the parser's message may quote a key.
        if (!isParseFailureLogged) console.error("Trace value looks like JSON but could not be parsed; masking it as plain text.", { error: error instanceof Error ? error.name : typeof error });
        isParseFailureLogged = true;
      }
    }
    // OpenAI, Anthropic and OpenRouter keys start with sk-; Google keys with AIza.
    return value.replace(/\b(?:sk-|AIza)[A-Za-z0-9_-]{8,}/g, "[REDACTED]");
  }
  if (Array.isArray(value)) return value.map(redactTraceValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, credentialField.test(key) ? "[REDACTED]" : redactTraceValue(item)]));
  return value;
}

// Langfuse passes input, output and metadata here, usually as JSON strings.
export const maskTraceData: MaskFunction = ({ data }) => redactTraceValue(data);

// The SDK's normal mask callback does not cover status/error attributes.
export function redactTraceSpan(span: Parameters<LangfuseSpanProcessor["onEnd"]>[0]): void {
  for (const [key, value] of Object.entries(span.attributes)) {
    span.attributes[key] = /status.?message|exception\./i.test(key)
      ? "LLM request failed."
      : credentialField.test(key) ? "[REDACTED]" : redactTraceValue(value) as typeof value;
  }
  if (span.status.message) span.status.message = "LLM request failed.";
  for (const event of span.events) {
    if (!event.attributes) continue;
    for (const [key, value] of Object.entries(event.attributes)) {
      event.attributes[key] = key.startsWith("exception.") ? "LLM request failed." : credentialField.test(key) ? "[REDACTED]" : redactTraceValue(value) as typeof value;
    }
  }
}
