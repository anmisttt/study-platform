import { LangfuseSpanProcessor } from "@langfuse/otel";
import { langfuseCredentials } from "./client.js";
import { maskTraceData, redactTraceSpan } from "./redaction.js";
import { NodeSDK } from "@opentelemetry/sdk-node";

let sdk: NodeSDK | undefined;
let spanProcessor: LangfuseSpanProcessor | undefined;

function tracingEnvironment(): string {
  if (process.env.LANGFUSE_TRACING_ENVIRONMENT) {
    return process.env.LANGFUSE_TRACING_ENVIRONMENT;
  }
  return process.env.NODE_ENV === "production" ? "production" : "development";
}

export function initializeLangfuseTracing(): void {
  if (sdk) {
    return;
  }

  spanProcessor = new LangfuseSpanProcessor({
    ...langfuseCredentials(),
    environment: tracingEnvironment(),
    release: process.env.LANGFUSE_RELEASE,
    mask: maskTraceData,
  });
  const exportSpan = spanProcessor.onEnd.bind(spanProcessor);
  spanProcessor.onEnd = span => { redactTraceSpan(span); exportSpan(span); };
  sdk = new NodeSDK({ spanProcessors: [spanProcessor] });
  sdk.start();
}

export async function flushLangfuseTracing(): Promise<void> {
  await spanProcessor?.forceFlush();
}

export async function shutdownLangfuseTracing(): Promise<void> {
  await sdk?.shutdown();
}
