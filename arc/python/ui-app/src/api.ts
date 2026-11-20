// The window's only connection: ARC's own service on this origin, with a
// window session obtained from a one-time code. No other host is contacted.

export type Proposal = {
  id: string;
  tool: string;
  summary: string;
  preview?: Record<string, unknown>;
  voice_ok?: boolean;
};
/** A file ARC found, as something to click: a short reference, never a path. */
export type FileCard = { ref: string; name: string; folder: string; dir: boolean; modified: string; why: string; snippet: string; openable: boolean; kind: string };
/** One step of a multi-step request, with where it stands. */
export type PlanStep = { n: number; tool: string; label: string; status: "planned" | "done" | "waiting" | "approved" | "needs_you" | "failed" | "not_run"; note?: string };
export type PlanNext = { reply?: string; proposal?: Proposal; plan?: PlanStep[]; data?: { files?: FileCard[] } };
export type Reply = { reply?: string; error?: string; proposal?: Proposal; session_id?: string; receipt_id?: string; failed?: boolean; performed?: boolean; partial?: boolean; tool?: string; data?: { files?: FileCard[] }; plan?: PlanStep[]; next?: PlanNext };
export type Activity = { at: string; label: string; tone: "ok" | "bad" | "muted" };
export type ConnectorState = { state: string; message?: string };
export type Status = {
  model: { state: string; name?: string };
  connectors: Record<string, ConnectorState>;
  pending: Proposal[];
  memory_records: number;
};
export type Overview = {
  name: string;
  date: string;
  time_zone: string;
  next: null | { kind: "block"; title: string; start: number; end: number } | { kind: "task"; title: string; due: string; priority: string };
  due: TaskRow[];
  later?: TaskRow[];
  sources?: { tasks: SourceState; schedule: SourceState };
  blocks: { title: string; start: number; end: number; task: boolean }[];
  day_start: number;
  day_end: number;
  minute: number;
  pending: number;
};
export type SourceState = "ready" | "unavailable" | "not-connected";
export type TaskRow = { title: string; due: string; priority: string; overdue: boolean; subject?: string };
export type Reminder = { id: string; text: string; at: string; kind?: string };
export type Memory = { id: string; kind: string; text: string; share: boolean; updated_at: string };
export type Skill = { name: string; description: string; connector: string; effect: string };
export type Prefs = {
  time_zone: string; day_start: number; day_end: number; focus_minutes: number; briefing_time: number | null; display_name: string;
};
export type ArcEvent =
  | { id: number; type: "user"; text: string; source?: string; client?: string }
  | { id: number; type: "arc"; reply: string; proposal?: Proposal; source?: string; client?: string; files?: FileCard[]; plan?: PlanStep[] }
  | { id: number; type: "decision"; proposal_id: string; decision: "confirm" | "reject"; reply: string; receipt_id?: string; failed?: boolean }
  | { id: number; type: "undo"; receipt_id: string; reply: string; failed?: boolean }
  | { id: number; type: "speaking"; on: boolean }
  | { id: number; type: "partial"; text: string; source?: string; client?: string }
  | { id: number; type: "state"; state: string };

export class LockedError extends Error {}
export class OfflineError extends Error {}

let token: string | null = sessionStorage.getItem("arc.token");
export const hasToken = () => !!token;

export async function signIn(): Promise<boolean> {
  const code = new URLSearchParams(location.hash.slice(1)).get("code");
  history.replaceState(null, "", location.pathname); // never leave the code in the address bar
  if (code) {
    try {
      const r = await fetch("/v1/ui/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const data = (await r.json()) as { token?: string };
      if (r.ok && data.token) {
        token = data.token;
        sessionStorage.setItem("arc.token", data.token);
      }
    } catch {
      /* fall through to the locked screen */
    }
  }
  return !!token;
}

export function forget() {
  token = null;
  sessionStorage.removeItem("arc.token");
}

export async function api<T = Reply>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Authorization: "Bearer " + token };
  let payload: BodyInit | undefined;
  if (body instanceof Blob) {
    headers["Content-Type"] = "audio/wav";
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let r: Response;
  try {
    r = await fetch(path, { method, headers, body: payload, cache: "no-store" });
  } catch {
    throw new OfflineError("ARC isn't reachable. Is it still running?");
  }
  if (r.status === 403) {
    forget();
    throw new LockedError("This window's session ended. Open ARC again from the tray.");
  }
  const data = (await r.json().catch(() => ({}))) as { reply?: string; error?: string };
  if (!r.ok && !data.reply) throw new Error(data.error || "ARC couldn't do that.");
  return data as T;
}

export const CLIENT = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random())).slice(0, 36);

export const fmtMinutes = (m: number) =>
  new Date(2000, 0, 1, Math.floor(m / 60), Math.round(m % 60)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
