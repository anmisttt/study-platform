import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { LLM_PROVIDER_NAMES, PURPOSE_PROVIDERS, type LlmKeys, type LlmKeyStatus, type LlmProvider, type LlmPurpose, type UserProfile } from "@study-platform/shared";
import { HttpError, NotFoundError, UserError } from "../errors.js";

type Credential = {
  purpose: LlmPurpose; provider: LlmProvider;
  ciphertext: string; nonce: string; auth_tag: string; encryption_version: number;
  last_four: string; updated_at: string;
};

const EMPTY_STATUS: LlmKeyStatus = { configured: false, provider: null, lastFour: null, updatedAt: null };

export class Accounts {
  private readonly key: Buffer;
  constructor(private readonly db: Database.Database, encryptionKey: string) {
    if (!/^[a-f\d]{64}$/i.test(encryptionKey)) throw new Error("LLM_KEY_ENCRYPTION_SECRET must be 32 bytes encoded as 64 hexadecimal characters.");
    this.key = Buffer.from(encryptionKey, "hex");
  }

  keyStatus(userId: string): LlmKeys {
    const rows = this.db.prepare("SELECT purpose, provider, last_four, updated_at FROM user_llm_credentials WHERE user_id = ?").all(userId) as Pick<Credential, "purpose" | "provider" | "last_four" | "updated_at">[];
    const keys: LlmKeys = { tutor: EMPTY_STATUS, transcriber: EMPTY_STATUS };
    for (const row of rows) {
      keys[row.purpose] = { configured: true, provider: row.provider, lastFour: row.last_four, updatedAt: `${row.updated_at.replace(" ", "T")}Z` };
    }
    return keys;
  }

  profile(userId: string): UserProfile {
    const user = this.db.prepare('SELECT id, email FROM "user" WHERE id = ?').get(userId) as Pick<UserProfile, "id" | "email"> | undefined;
    if (!user) throw new NotFoundError("User not found.");
    return { ...user, llmKeys: this.keyStatus(userId) };
  }

  saveKey(userId: string, purpose: LlmPurpose, body: unknown): void {
    const { provider = "openai", apiKey, useForTranscriber = false } = (body ?? {}) as Record<string, unknown>;
    if (typeof provider !== "string" || !PURPOSE_PROVIDERS[purpose].includes(provider as LlmProvider)) {
      throw new UserError(`Choose a supported ${purpose} provider.`);
    }
    const name = LLM_PROVIDER_NAMES[provider as LlmProvider];
    if (typeof apiKey !== "string" || apiKey.trim().length < 10 || apiKey.trim().length > 1024 || /\s/.test(apiKey.trim())) throw new UserError(`Enter a valid ${name} API key.`);
    if (typeof useForTranscriber !== "boolean") throw new UserError("useForTranscriber must be a boolean.");
    if (useForTranscriber && (purpose !== "tutor" || !PURPOSE_PROVIDERS.transcriber.includes(provider as LlmProvider))) {
      throw new UserError(`A ${name} ${purpose} key cannot be used for the transcriber.`);
    }
    const key = apiKey.trim();
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(`${userId}:${provider}:1`));
    const ciphertext = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
    const save = this.db.prepare(`INSERT INTO user_llm_credentials (user_id, purpose, provider, ciphertext, nonce, auth_tag, encryption_version, last_four)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(user_id, purpose) DO UPDATE SET provider=excluded.provider, ciphertext=excluded.ciphertext, nonce=excluded.nonce,
      auth_tag=excluded.auth_tag, encryption_version=excluded.encryption_version, last_four=excluded.last_four, updated_at=datetime('now')`);
    const values = [provider, ciphertext.toString("base64"), nonce.toString("base64"), cipher.getAuthTag().toString("base64"), key.slice(-4)];
    this.db.transaction(() => {
      save.run(userId, purpose, ...values);
      if (useForTranscriber) save.run(userId, "transcriber", ...values);
    })();
  }

  delete(userId: string): void {
    this.db.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM rooms WHERE owner_user_id = ?").get(userId)) throw new HttpError(409, "ROOMS_OWNED", "Delete all your rooms first");
      this.db.prepare('DELETE FROM "user" WHERE id = ?').run(userId);
    }).immediate();
  }

  removeKey(userId: string, purpose: LlmPurpose): void { this.db.prepare("DELETE FROM user_llm_credentials WHERE user_id = ? AND purpose = ?").run(userId, purpose); }

  decryptKey(userId: string, purpose: LlmPurpose): { provider: LlmProvider; apiKey: string } {
    const row = this.db.prepare("SELECT * FROM user_llm_credentials WHERE user_id = ? AND purpose = ?").get(userId, purpose) as Credential | undefined;
    if (!row) throw new HttpError(403, "OWNER_KEY_MISSING", `The room owner needs to add a ${purpose} key in their profile.`);
    try {
      if (row.encryption_version !== 1) throw new Error(`Unsupported encryption version ${row.encryption_version}`);
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(row.nonce, "base64"));
      decipher.setAAD(Buffer.from(`${userId}:${row.provider}:1`));
      decipher.setAuthTag(Buffer.from(row.auth_tag, "base64"));
      return { provider: row.provider, apiKey: Buffer.concat([decipher.update(Buffer.from(row.ciphertext, "base64")), decipher.final()]).toString("utf8") };
    } catch (error) {
      console.error("Failed to decrypt a saved LLM key", { userId, purpose, reason: error instanceof Error ? error.message : String(error) });
      throw new HttpError(503, "OWNER_KEY_UNAVAILABLE", `The saved ${purpose} key cannot be read. Please ask the room owner to replace it.`);
    }
  }
}
