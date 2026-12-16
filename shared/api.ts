
export const MAX_ANSWER_LENGTH = 20000;

export type CheckResult = {
  rating: number;
  comment: string;
};

export type RoomAnswerFields = {
  user_answer?: string;
  rating?: number;
  comment?: string;
  revision?: number;
};

export type QuestionCheckRequest = {
  answer: string;
  baseRevision: number;
};

/** Indexed by question position; unanswered positions are empty. */
export type RoomChapterAnswers = {
  roomId: string;
  chapterId: string;
  theory: (RoomAnswerFields | null)[];
  practice: (RoomAnswerFields | null)[];
};

export type RoomChapterSummary = {
  chapterId: string;
  number: number;
  name: string;
  checked: number;
  total: number;
};

export type RoomSummary = {
  roomId: string;
  hasTutorKey: boolean;
  hasTranscriberKey: boolean;
  chapters: RoomChapterSummary[];
};

export const LLM_PROVIDERS = ["openai", "anthropic", "gemini", "openrouter"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];
export const LLM_PROVIDER_NAMES: Record<LlmProvider, string> = {
  openai: "OpenAI", anthropic: "Anthropic", gemini: "Google Gemini", openrouter: "OpenRouter",
};
export const LLM_PURPOSES = ["tutor", "transcriber"] as const;
export type LlmPurpose = (typeof LLM_PURPOSES)[number];
/** Voice input streams through OpenAI Realtime, which no other provider offers. */
export const PURPOSE_PROVIDERS: Record<LlmPurpose, readonly LlmProvider[]> = { tutor: LLM_PROVIDERS, transcriber: ["openai"] };
/** Only models with structured outputs, which grading needs. */
export const TUTOR_MODELS: Record<LlmProvider, { default: string; others: readonly string[] }> = {
  openai: { default: "gpt-6.2-sol", others: ["gpt-6.3-astra", "gpt-6.1-terra", "gpt-6-luna", "gpt-5.5"] },
  anthropic: { default: "claude-opus-5-5", others: ["claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"] },
  gemini: { default: "gemini-4-hydrogen", others: ["gemini-4-neon", "gemini-4-carbon", "gemini-3.8-flash", "gemini-3.5-flash-lite"] },
  openrouter: { default: "openai/gpt-6.2-sol", others: ["openai/gpt-6.3-astra", "openai/gpt-5.5", "anthropic/claude-opus-5.5", "google/gemini-4-neon"] },
};
export const TRANSCRIBER_MODEL = "gpt-transcribe";
/** `model` is the model in use: the chosen tutor model or its provider's default, or the transcriber's fixed model. */
export type LlmKeyStatus = { configured: boolean; provider: LlmProvider | null; model: string | null; lastFour: string | null; updatedAt: string | null };
export type LlmKeys = Record<LlmPurpose, LlmKeyStatus>;
/** An empty `apiKey` keeps the stored key; `useForTranscriber` also saves it as the transcriber key. */
export type LlmKeyRequest = { provider: LlmProvider; apiKey?: string; model?: string; useForTranscriber?: boolean };
export type UserProfile = {
  id: string;
  email: string;
  llmKeys: LlmKeys;
};
export type RoomProgress = {
  checked: number;
  total: number;
  theory: { checked: number; total: number };
  practice: { checked: number; total: number };
  averageScore: number | null;
};
export type RoomParticipationResult = { participationCreated: boolean };
export type ProfileRoomChapter = RoomChapterSummary & {
  progress: RoomProgress;
  /** The lowest-numbered unsolved task (theory before practice), or the first task when all are solved. */
  nextQuestionRef: string;
};

export type ProfileRoomSummary = {
  roomId: string;
  createdAt: string;
  updatedAt: string;
  isAuthor: boolean;
  joinedAt: string;
  lastOpenedAt: string;
  chapters: ProfileRoomChapter[];
  /** The lowest-numbered chapter that still has unsolved tasks (else the first); null for an empty room. */
  activeChapterId: string | null;
  roomProgress: { checked: number; total: number; averageScore: number | null };
  /** The active chapter's next unsolved task; for an empty room, the first task of the first chapter. */
  continue: { chapterNumber: number; questionRef: string } | null;
};
export type ApiErrorResponse = { error: string; code: string; answers?: RoomChapterAnswers };
