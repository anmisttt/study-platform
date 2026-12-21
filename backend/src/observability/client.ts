import { LangfuseClient } from "@langfuse/client";

export type Credentials = { publicKey: string; secretKey: string; baseUrl: string };

let client: LangfuseClient | undefined;

export function langfuseCredentials(): Credentials {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  const baseUrl = process.env.LANGFUSE_BASE_URL ?? process.env.LANGFUSE_HOST;
  if (!publicKey || !secretKey || !baseUrl) {
    throw new Error(
      "LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, and LANGFUSE_BASE_URL (or LANGFUSE_HOST) must be set",
    );
  }
  return { publicKey, secretKey, baseUrl };
}

export function langfuseClient(): LangfuseClient {
  if (!client) {
    client = new LangfuseClient(langfuseCredentials());
  }
  return client;
}
