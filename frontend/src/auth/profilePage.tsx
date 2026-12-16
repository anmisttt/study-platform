import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  LLM_PROVIDER_NAMES, LLM_PURPOSES, PURPOSE_PROVIDERS, TUTOR_MODELS, llmKeyApiPath, parseQuestionRef,
  type LlmKeyRequest, type LlmKeys, type LlmProvider, type LlmPurpose, type ProfileRoomSummary, type UserProfile,
} from "@study-platform/shared";
import { useAuth } from "./context";
import { ApiRequestError, request, safeReturnTo, signInPath } from "./client";
import { chapterQuestionPath, chaptersPath } from "../routes/paths";
import { clearRoomDraftUpdates } from "../utils/draftStorage";

type RoomFilter = "All" | "Author" | "Participant";
const ROOM_FILTERS: RoomFilter[] = ["All", "Author", "Participant"];
const KEY_COPY: Record<LlmPurpose, { name: string; hint: string; feature: string }> = {
  tutor: { name: "Tutor", hint: "Checks answers", feature: "check answers" },
  transcriber: { name: "Transcriber", hint: "Voice input", feature: "use voice input" },
};

export default function ProfilePage() {
  const { profile, loading, error } = useAuth();
  const [params] = useSearchParams();
  if (loading) return <p className="screen-message">Loading profile…</p>;
  if (error) return <section className="account-page"><p role="alert">{error}</p><button onClick={() => window.location.reload()}>Reload</button></section>;
  if (!profile) return <Navigate to={signInPath(`/profile${params.size ? `?${params}` : ""}`)} replace />;
  return <ProfileContent profile={profile} />;
}

function ProfileContent({ profile }: { profile: UserProfile }) {
  const { updateKeyStatus, signOut } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [keyDrafts, setKeyDrafts] = useState<Record<LlmPurpose, { provider: LlmProvider; apiKey: string; model: string }>>(() => ({
    tutor: { provider: "openai", apiKey: "", model: "" },
    transcriber: { provider: "openai", apiKey: "", model: "" },
  }));
  const [isForTranscriber, setIsForTranscriber] = useState(false);
  const [editing, setEditing] = useState<Record<LlmPurpose, boolean>>({ tutor: false, transcriber: false });
  const [rooms, setRooms] = useState<ProfileRoomSummary[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomsLoaded, setRoomsLoaded] = useState(false);
  const [roomsError, setRoomsError] = useState("");
  const [filter, setFilter] = useState<RoomFilter>("All");
  const [selectedChapters, setSelectedChapters] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmAccount, setConfirmAccount] = useState(false);
  const confirming = confirmDelete !== null || confirmAccount;
  const roomsRequest = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const deleteButton = useRef<HTMLButtonElement | null>(null);
  const deleteDialog = useRef<HTMLDialogElement | null>(null);
  const cancelDeleteButton = useRef<HTMLButtonElement | null>(null);
  const filters = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const dialog = deleteDialog.current;
    if (!dialog) return;
    if (confirming) {
      if (!dialog.open) dialog.showModal();
      cancelDeleteButton.current?.focus();
    } else if (dialog.open) {
      dialog.close();
      if (deleteButton.current?.isConnected) deleteButton.current.focus();
      else filters.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    }
  }, [confirming]);

  const loadRooms = useCallback(async () => {
    if (!mounted.current) return;
    roomsRequest.current?.abort();
    const controller = new AbortController();
    roomsRequest.current = controller;
    setRoomsLoading(true);
    setRoomsError("");
    try {
      const result = await request<ProfileRoomSummary[]>("/me/rooms", { signal: controller.signal });
      if (controller.signal.aborted) return;
      setRooms(result);
      setRoomsLoaded(true);
    } catch {
      if (!controller.signal.aborted) setRoomsError("Couldn't load your rooms.");
    } finally {
      if (!controller.signal.aborted) setRoomsLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    void Promise.resolve().then(() => { if (active) return loadRooms(); });
    const onFocus = () => { void loadRooms(); };
    window.addEventListener("focus", onFocus);
    return () => { active = false; mounted.current = false; roomsRequest.current?.abort(); window.removeEventListener("focus", onFocus); };
  }, [loadRooms]);

  async function action(run: () => Promise<void>) {
    setPending(true); setError(""); setNotice("");
    try { await run(); } catch (error) { setError(error instanceof Error ? error.message : "Please try again."); }
    finally { setPending(false); }
  }

  async function changeKey(purpose: LlmPurpose, method: "PUT" | "DELETE") {
    const { provider, apiKey, model } = keyDrafts[purpose];
    const isShared = purpose === "tutor" && provider === "openai" && isForTranscriber;
    const { name, feature } = KEY_COPY[purpose];
    await action(async () => {
      try {
        const body: LlmKeyRequest = { provider, apiKey, ...(purpose === "tutor" && { model }), ...(isShared && { useForTranscriber: true }) };
        const keys = await request<LlmKeys>(llmKeyApiPath(purpose), {
          method, body: method === "PUT" ? JSON.stringify(body) : undefined,
        });
        updateKeyStatus(keys);
        setEditing(open => ({ ...open, [purpose]: false }));
        if (purpose === "tutor") setIsForTranscriber(false);
        setNotice(method === "DELETE" ? `${name} key removed. Your rooms can no longer ${feature}.`
          : !apiKey.trim() && !isShared ? `${name} now uses ${LLM_PROVIDER_NAMES[provider]} · ${model}.`
          : `${isShared ? "Tutor and transcriber keys" : `${name} key`} saved. Your rooms can now ${isShared ? "check answers and use voice input" : feature}. Availability and credit are checked when you use them.`);
      } finally { setKeyDrafts(drafts => ({ ...drafts, [purpose]: { ...drafts[purpose], apiKey: "" } })); }
    });
  }

  async function deleteRoom(roomId: string) {
    try { await request(`/rooms/${encodeURIComponent(roomId)}`, { method: "DELETE" }); }
    catch (error) {
      // A room deleted in another tab is already gone; discard its stale card.
      if (!(error instanceof ApiRequestError && error.status === 404)) throw error;
    }
    setRooms(current => current.filter(room => room.roomId !== roomId));
    setConfirmDelete(null);
    await clearRoomDraftUpdates(roomId);
    await loadRooms();
  }

  async function deleteAccount() {
    try { await request("/me", { method: "DELETE" }); }
    catch (error) { setConfirmAccount(false); throw error; }
    window.dispatchEvent(new Event("session-expired"));
    navigate(chaptersPath());
  }

  const counts: Record<RoomFilter, number> = {
    All: rooms.length,
    Author: rooms.filter(room => room.isAuthor).length,
    Participant: rooms.filter(room => !room.isAuthor).length,
  };
  const visibleRooms = rooms.filter(room => filter === "All" || (filter === "Author" ? room.isAuthor : !room.isAuthor));

  return <section className="account-page profile-page">
    <div className="profile-heading">
      <div><p className="account-eyebrow">Your account</p><h1>Profile</h1><p>{profile.email}</p></div>
      <div className="profile-actions">
        <button className="text-danger" disabled={pending} onClick={event => { deleteButton.current = event.currentTarget; setError(""); setConfirmAccount(true); }}>Delete account</button>
        <button className="secondary-button" disabled={pending} onClick={() => void action(async () => { await signOut(); navigate(chaptersPath()); })}>Sign out</button>
      </div>
    </div>
    {error && !confirming && <p className="account-error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    {params.get("returnTo") && <Link className="return-to-room" to={safeReturnTo(params.get("returnTo"))}>Return to your room</Link>}
    <section className="profile-panel profile-keys" aria-labelledby="ai-keys-title">
      <h2 id="ai-keys-title">AI keys</h2>
      <p className="account-help">Anyone with one of your room links uses these keys. They're stored encrypted.</p>
      {LLM_PURPOSES.map(purpose => {
        const status = profile.llmKeys[purpose];
        const draft = keyDrafts[purpose];
        const { name, hint } = KEY_COPY[purpose];
        const titleId = `${purpose}-key-title`;
        const isTutor = purpose === "tutor";
        const isKeyKept = isTutor && status.provider === draft.provider;
        const { default: fallback, others } = TUTOR_MODELS[draft.provider];
        const models = [...new Set([fallback, ...others])];
        const modelFor = (provider: LlmProvider) => {
          const choices = TUTOR_MODELS[provider];
          return provider === status.provider && status.model && new Set([choices.default, ...choices.others]).has(status.model) ? status.model : choices.default;
        };
        const openEditor = () => {
          const provider = status.provider ?? "openai";
          setKeyDrafts(drafts => ({ ...drafts, [purpose]: { provider, apiKey: "", model: modelFor(provider) } }));
          setEditing(open => ({ ...open, [purpose]: true }));
        };
        const closeEditor = () => { setEditing(open => ({ ...open, [purpose]: false })); if (purpose === "tutor") setIsForTranscriber(false); setKeyDrafts(drafts => ({ ...drafts, [purpose]: { ...drafts[purpose], apiKey: "" } })); };
        return <section className="key-item" key={purpose} aria-labelledby={titleId}>
          <div className="key-summary">
            <div className="key-name">
              <div className="key-title"><h3 id={titleId}>{name}</h3><span className="account-help">{hint}</span></div>
              {status.configured && status.provider && <p className="key-choice">{LLM_PROVIDER_NAMES[status.provider]}{status.model && <> · <span className="key-model">{status.model}</span></>}</p>}
            </div>
            <span className={`key-status${status.configured ? " key-status-set" : ""}`}>{status.configured
              ? <><span className="key-digits"><span className="visually-hidden">key ending in </span><span aria-hidden="true">•••• </span>{status.lastFour}</span></>
              : "Not set"}</span>
            {!editing[purpose] && <div className="key-buttons">
              <button className="secondary-button" type="button" disabled={pending} onClick={openEditor}>{status.configured ? "Edit" : "Add key"}</button>
              {status.configured && <button className="text-danger" type="button" disabled={pending} onClick={() => void changeKey(purpose, "DELETE")}>Remove</button>}
            </div>}
          </div>
          {editing[purpose] && <form className="account-form key-editor" onSubmit={event => { event.preventDefault(); void changeKey(purpose, "PUT"); }}>
            <div className="key-fields">
              {isTutor && <><label className="key-provider">Provider
                <select name={`${purpose}Provider`} value={draft.provider}
                  onChange={event => { const provider = event.target.value as LlmProvider; setKeyDrafts(drafts => ({ ...drafts, [purpose]: { ...drafts[purpose], provider, model: modelFor(provider) } })); }}>
                  {PURPOSE_PROVIDERS[purpose].map(provider => <option key={provider} value={provider}>{LLM_PROVIDER_NAMES[provider]}</option>)}
                </select></label>
              <label className="key-model-field">Model
                <select name={`${purpose}Model`} value={draft.model}
                  onChange={event => { const model = event.target.value; setKeyDrafts(drafts => ({ ...drafts, [purpose]: { ...drafts[purpose], model } })); }}>
                  {models.map(model => <option key={model} value={model}>{model === fallback ? `${model} (default)` : model}</option>)}
                </select></label></>}
              <label className="key-input">API key
                <input placeholder={isKeyKept ? `Keep •••• ${status.lastFour}` : "Paste API key"} autoFocus
                  name={`${purpose}ApiKey`} type="password" required={!isKeyKept} autoComplete="off" spellCheck={false} maxLength={1024} value={draft.apiKey}
                  onChange={event => { const apiKey = event.target.value; setKeyDrafts(drafts => ({ ...drafts, [purpose]: { ...drafts[purpose], apiKey } })); }} /></label>
            </div>
            <div className="key-editor-footer">
              {purpose === "tutor" && draft.provider === "openai" && <label className="account-checkbox">
                <input type="checkbox" checked={isForTranscriber} onChange={event => setIsForTranscriber(event.target.checked)} />Also use for voice input</label>}
              <div className="account-actions">
                <button className="secondary-button" type="button" disabled={pending} onClick={closeEditor}>Cancel</button>
                <button className="primary-button" disabled={pending || (!isKeyKept && !draft.apiKey.trim())}>Save</button>
              </div>
            </div>
          </form>}
        </section>;
      })}
    </section>
    <section aria-labelledby="your-rooms-title">
      <h2 id="your-rooms-title">Your rooms</h2>
      <p className="account-help">Rooms you create or open while signed in are saved here.</p>
      <div className="room-filters" role="group" aria-label="Filter rooms" ref={filters}>
        {ROOM_FILTERS.map(value => <button key={value} type="button" aria-pressed={filter === value}
          onClick={() => { setFilter(value); setConfirmDelete(null); }}>
          {value} {roomsLoaded && <span className="room-filter-count">{counts[value]}</span>}
        </button>)}
      </div>
      {roomsError && <div className="account-error room-list-error" role="alert"><span>{roomsError}</span>
        <button className="secondary-button" disabled={roomsLoading} onClick={() => void loadRooms()}>Retry</button>
      </div>}
      {roomsLoading && !roomsLoaded ? <p role="status">Loading rooms…</p> : !roomsLoaded ? null :
        visibleRooms.length === 0 ? <div className="profile-empty">
          <p>{filter === "Author" ? "You haven't created any rooms yet." : filter === "Participant"
            ? "Open a shared room link while signed in to find it here later."
            : "Your rooms will appear here. Create a room from a chapter, or open a shared room link while signed in."}</p>
          {filter !== "Participant" && <Link to={chaptersPath()}>Choose a chapter to get started</Link>}
        </div> : <>
          <p className="room-list-order">Most recently opened first</p>
          <div className="profile-rooms">{visibleRooms.map(room => {
            const created = room.isAuthor && room.lastOpenedAt === room.createdAt;
            const selectedId = selectedChapters[room.roomId] ?? room.activeChapterId;
            const active = room.chapters.find(chapter => chapter.chapterId === selectedId)
              ?? room.chapters.find(chapter => chapter.chapterId === room.activeChapterId);
            const target = active ? { chapterNumber: active.number, questionRef: active.nextQuestionRef } : room.continue;
            const path = target ? chapterQuestionPath(target.chapterNumber, target.questionRef, room.roomId) : chaptersPath(room.roomId);
            return <article className="profile-panel room-summary" key={room.roomId} aria-labelledby={`room-${room.roomId}-title`}>
              <div className="profile-heading">
                <div><p className="account-eyebrow">Room · {room.roomId}</p><h3 id={`room-${room.roomId}-title`}>{active ? `Chapter ${active.number} · ${active.name}` : "Empty room"}</h3></div>
                <span className={`room-role${room.isAuthor ? " room-role-author" : ""}`}>{room.isAuthor ? "Author" : "Participant"}</span>
              </div>
              {!active ? <p className="room-empty-hint">No answers yet. Chapters appear here as soon as someone in the room answers a question from any chapter.</p> : <>
                <div className="room-progress-label"><span>Shared progress</span><strong>{active.progress.checked}/{active.progress.total}</strong></div>
                <progress value={active.progress.checked} max={active.progress.total || 1} aria-label={`Shared progress in chapter ${active.number} of room ${room.roomId}`} />
                <p>Theory {active.progress.theory.checked}/{active.progress.theory.total} · Practice {active.progress.practice.checked}/{active.progress.practice.total} · Average {formatAverage(active.progress.averageScore)}</p>
                {room.chapters.length > 1 && <p className="room-total">All {room.chapters.length} chapters · {room.roomProgress.checked}/{room.roomProgress.total} · Average {formatAverage(room.roomProgress.averageScore)}</p>}
                <ul className="room-chapters" aria-label={`Chapters in room ${room.roomId}`}>{room.chapters.map(chapter =>
                  <li key={chapter.chapterId}>
                    <button type="button" title={chapter.name}
                      className={`room-chapter-chip${chapter.chapterId === active.chapterId ? " room-chapter-chip-active" : ""}`}
                      aria-pressed={chapter.chapterId === active.chapterId}
                      aria-label={`Chapter ${chapter.number}, ${chapter.name}: ${chapter.checked} of ${chapter.total}`}
                      onClick={() => setSelectedChapters(selected => ({ ...selected, [room.roomId]: chapter.chapterId }))}>
                      <span>Ch. {chapter.number}</span>
                      <span className="room-chapter-count">{chapter.checked}/{chapter.total}</span>
                      <span className="room-chapter-bar" aria-hidden="true"><span style={{ width: `${chapter.total ? (chapter.checked / chapter.total) * 100 : 0}%` }} /></span>
                    </button>
                  </li>)}
                </ul>
                {target && <p className="account-help">Continue picks up at {continueLabel(target)}</p>}
              </>}
              <p className="account-help">{created ? "Created" : "Last opened"} <time dateTime={room.lastOpenedAt}>{new Date(room.lastOpenedAt).toLocaleString()}</time>
                {" · "}Progress updated <time dateTime={room.updatedAt}>{new Date(room.updatedAt).toLocaleString()}</time></p>
              <div className="account-actions">
                <Link className="primary-button" to={path}>Continue</Link>
                <button className="secondary-button" disabled={pending} onClick={() => void action(async () => { await navigator.clipboard.writeText(`${window.location.origin}${path}`); setNotice("Room link copied."); })}>Copy link</button>
                {room.isAuthor && <button className="text-danger" disabled={pending} onClick={event => { deleteButton.current = event.currentTarget; setError(""); setConfirmDelete(room.roomId); }}>Delete</button>}
              </div>
            </article>;
          })}</div>
        </>}
    </section>
    <dialog className="delete-confirm" ref={deleteDialog} aria-labelledby="delete-confirm-title" aria-describedby="delete-confirm-description"
      onCancel={event => { event.preventDefault(); if (!pending) { setConfirmDelete(null); setConfirmAccount(false); } }}>
      <h2 id="delete-confirm-title">{confirmAccount ? "Delete your account?" : "Delete this room for everyone?"}</h2>
      <p id="delete-confirm-description">{confirmAccount ? "This can't be undone. You will be signed out." : "Its saved progress will be deleted and everyone in the room will be disconnected."}</p>
      {error && confirming && <p className="account-error" role="alert">{error}</p>}
      <div className="account-actions">
        <button className="text-danger" disabled={pending} onClick={() => {
          if (confirmAccount) void action(deleteAccount);
          else if (confirmDelete !== null) void action(() => deleteRoom(confirmDelete));
        }}>{confirmAccount ? "Delete account" : "Delete for everyone"}</button>
        <button className="secondary-button" ref={cancelDeleteButton} disabled={pending} onClick={() => { setConfirmDelete(null); setConfirmAccount(false); }}>Cancel</button>
      </div>
    </dialog>
  </section>;
}

function formatAverage(score: number | null): string {
  return score === null ? "—" : `${score.toFixed(1)}/5`;
}

function continueLabel({ chapterNumber, questionRef }: NonNullable<ProfileRoomSummary["continue"]>): string {
  const question = parseQuestionRef(questionRef);
  const kind = question?.type === "practice" ? "Practice" : "Theory";
  return `Chapter ${chapterNumber} ${kind} ${(question?.index ?? 0) + 1}`;
}
