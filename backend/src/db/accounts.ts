import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { LLM_PROVIDER_NAMES, PURPOSE_PROVIDERS, TRANSCRIBER_MODEL, TUTOR_MODELS, type LlmKeys, type LlmKeyStatus, type LlmProvider, type LlmPurpose, type UserProfile } from "@study-platform/shared";
import { HttpError, NotFoundError, UserError } from "../errors.js";

type Credential = {
  purpose: LlmPurpose; provider: LlmProvider;
  ciphertext: string; nonce: string; auth_tag: string; encryption_version: number;
  last_four: string; model: string | null; updated_at: string;
};

const EMPTY_STATUS: LlmKeyStatus = { configured: false, provider: null, model: null, lastFour: null, updatedAt: null };
const UPSERT = `ON CONFLICT(user_id, purpose) DO UPDATE SET provider=excluded.provider, ciphertext=excluded.ciphertext, nonce=excluded.nonce,
  auth_tag=excluded.auth_tag, encryption_version=excluded.encryption_version, last_four=excluded.last_four, model=excluded.model, updated_at=datetime('now')`;

export class Accounts {
  private readonly key: Buffer;
  constructor(private readonly db: Database.Database, encryptionKey: string) {
    if (!/^[a-f\d]{64}$/i.test(encryptionKey)) throw new Error("LLM_KEY_ENCRYPTION_SECRET must be 32 bytes encoded as 64 hexadecimal characters.");
    this.key = Buffer.from(encryptionKey, "hex");
  }

  keyStatus(userId: string): LlmKeys {
    const rows = this.db.prepare("SELECT purpose, provider, model, last_four, updated_at FROM user_llm_credentials WHERE user_id = ?").all(userId) as Pick<Credential, "purpose" | "provider" | "model" | "last_four" | "updated_at">[];
    const keys: LlmKeys = { tutor: EMPTY_STATUS, transcriber: EMPTY_STATUS };
    for (const row of rows) {
      // A provider dropped from the app shows as an unnamed key the owner can still remove or replace.
      const isSupported = PURPOSE_PROVIDERS[row.purpose].includes(row.provider);
      keys[row.purpose] = {
        configured: true, provider: isSupported ? row.provider : null,
        model: !isSupported ? null : row.purpose === "tutor" ? row.model ?? TUTOR_MODELS[row.provider].default : TRANSCRIBER_MODEL,
        lastFour: row.last_four, updatedAt: `${row.updated_at.replace(" ", "T")}Z`,
      };
    }
    return keys;
  }

  profile(userId: string): UserProfile {
    const user = this.db.prepare('SELECT id, email FROM "user" WHERE id = ?').get(userId) as Pick<UserProfile, "id" | "email"> | undefined;
    if (!user) throw new NotFoundError("User not found.");
    return { ...user, llmKeys: this.keyStatus(userId) };
  }

  saveKey(userId: string, purpose: LlmPurpose, body: unknown): void {
    const { provider = "openai", apiKey = "", model = null, useForTranscriber = false } = (body ?? {}) as Record<string, unknown>;
    if (typeof provider !== "string" || !PURPOSE_PROVIDERS[purpose].includes(provider as LlmProvider)) {
      throw new UserError(`Choose a supported ${purpose} provider.`);
    }
    const name = LLM_PROVIDER_NAMES[provider as LlmProvider];
    const key = typeof apiKey === "string" ? apiKey.trim() : null;
    if (key === null || (key ? key.length < 10 || key.length > 1024 || /\s/.test(key) : purpose !== "tutor")) throw new UserError(`Enter a valid ${name} API key.`);
    const { default: fallback, others } = TUTOR_MODELS[provider as LlmProvider];
    if (model !== null && (purpose !== "tutor" || !new Set([fallback, ...others]).has(model as string))) {
      throw new UserError(`Choose a supported ${name} ${purpose} model.`);
    }
    if (typeof useForTranscriber !== "boolean") throw new UserError("useForTranscriber must be a boolean.");
    if (useForTranscriber && (purpose !== "tutor" || !PURPOSE_PROVIDERS.transcriber.includes(provider as LlmProvider))) {
      throw new UserError(`A ${name} ${purpose} key cannot be used for the transcriber.`);
    }
    this.db.transaction(() => {
      if (key) {
        const nonce = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
        cipher.setAAD(Buffer.from(`${userId}:${provider}:1`));
        const ciphertext = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
        this.db.prepare(`INSERT INTO user_llm_credentials (user_id, purpose, provider, ciphertext, nonce, auth_tag, encryption_version, last_four, model)
          VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?) ${UPSERT}`)
          .run(userId, purpose, provider, ciphertext.toString("base64"), nonce.toString("base64"), cipher.getAuthTag().toString("base64"), key.slice(-4), model);
      } else if (this.db.prepare("UPDATE user_llm_credentials SET model = ?, updated_at = datetime('now') WHERE user_id = ? AND purpose = ? AND provider = ?")
        .run(model, userId, purpose, provider).changes === 0) {
        throw new UserError(`Enter a valid ${name} API key.`);
      }
      // The ciphertext is bound to user and provider, not purpose, so the transcriber can share it as is.
      if (useForTranscriber) {
        this.db.prepare(`INSERT INTO user_llm_credentials (user_id, purpose, provider, ciphertext, nonce, auth_tag, encryption_version, last_four)
          SELECT user_id, 'transcriber', provider, ciphertext, nonce, auth_tag, encryption_version, last_four
          FROM user_llm_credentials WHERE user_id = ? AND purpose = 'tutor' ${UPSERT}`).run(userId);
      }
    })();
  }

  delete(userId: string): void {
    this.db.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM rooms WHERE owner_user_id = ?").get(userId)) throw new HttpError(409, "ROOMS_OWNED", "Delete all your rooms first");
      this.db.prepare('DELETE FROM "user" WHERE id = ?').run(userId);
    }).immediate();
  }

  removeKey(userId: string, purpose: LlmPurpose): void { this.db.prepare("DELETE FROM user_llm_credentials WHERE user_id = ? AND purpose = ?").run(userId, purpose); }

  /** `model` is the model in use, as in keyStatus. */
  decryptKey(userId: string, purpose: LlmPurpose): { provider: LlmProvider; model: string; apiKey: string } {
    const row = this.db.prepare("SELECT * FROM user_llm_credentials WHERE user_id = ? AND purpose = ?").get(userId, purpose) as Credential | undefined;
    if (!row) throw new HttpError(403, "OWNER_KEY_MISSING", `The room owner needs to add a ${purpose} key in their profile.`);
    if (!PURPOSE_PROVIDERS[purpose].includes(row.provider)) {
      throw new HttpError(403, "OWNER_KEY_UNSUPPORTED", `The room owner's ${purpose} provider is no longer supported. Ask them to add a new ${purpose} key in their profile.`);
    }
    try {
      if (row.encryption_version !== 1) throw new Error(`Unsupported encryption version ${row.encryption_version}`);
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(row.nonce, "base64"));
      decipher.setAAD(Buffer.from(`${userId}:${row.provider}:1`));
      decipher.setAuthTag(Buffer.from(row.auth_tag, "base64"));
      const model = row.purpose === "tutor" ? row.model ?? TUTOR_MODELS[row.provider].default : TRANSCRIBER_MODEL;
      return { provider: row.provider, model, apiKey: Buffer.concat([decipher.update(Buffer.from(row.ciphertext, "base64")), decipher.final()]).toString("utf8") };
    } catch (error) {
      console.error("Failed to decrypt a saved LLM key", { userId, purpose, reason: error instanceof Error ? error.message : String(error) });
      throw new HttpError(503, "OWNER_KEY_UNAVAILABLE", `The saved ${purpose} key cannot be read. Please ask the room owner to replace it.`);
    }
  }
}
