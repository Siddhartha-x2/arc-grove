import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, CLIENT, LockedError, OfflineError, type Activity, type ArcEvent, type FileCard, type Memory, type Overview, type PlanStep, type Proposal, type Reminder, type Reply, type Status } from "./api";
import { startRecording, type Recording } from "./voice";

export type View = "home" | "memory" | "connections" | "activity";
export type Phase = "ready" | "listening" | "thinking" | "working" | "speaking" | "offline";
export type Turn = { key: string; user?: string; userSource?: string; reply?: string; proposal?: Proposal; files?: FileCard[]; plan?: PlanStep[]; at: number; pending?: boolean; draft?: string };
export type Decision = { decision: "confirm" | "reject"; reply: string; receipt?: string; failed?: boolean };
export type Toast = { id: number; text: string; tone?: "bad" | "ok"; receipt?: string };
export type Accent = "dawn" | "amber" | "ember";
/** Everything the assistant presence shows, richer than Phase: approvals waiting, results of actions. */
export type Presence = "ready" | "listening" | "thinking" | "speaking" | "pending" | "executing" | "success" | "error" | "offline";

const read = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem("arc." + k);
    return v === null ? d : (JSON.parse(v) as T);
  } catch {
    return d;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem("arc." + k, JSON.stringify(v));
  } catch {
    /* storage off: the setting lasts this session */
  }
};

function useArcState(onLocked: (text: string) => void) {
  const [view, setView] = useState<View>("home");
  const [status, setStatus] = useState<Status | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [online, setOnline] = useState(true);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState(false);
  const [outcome, setOutcome] = useState<{ kind: "success" | "error"; at: number } | null>(null);
  const [recording, setRecording] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [level, setLevel] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [accent, setAccentState] = useState<Accent>(read("accent", "dawn"));
  const [size, setSizeState] = useState<number>(read("size", 0));
  const [speak, setSpeakState] = useState<boolean>(read("speak", false));
  const session = useRef<string | undefined>(undefined);
  const rec = useRef<Recording | null>(null);
  const pressedAt = useRef(0);
  const [latched, setLatched] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
    document.documentElement.dataset.size = String(size);
  }, [accent, size]);

  const toast = useCallback((text: string, tone?: "bad" | "ok", receipt?: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, tone, receipt }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), receipt ? 9000 : 4500);
  }, []);

  const call = useCallback(
    async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      try {
        const r = await api<T>(method, path, body);
        setOnline(true);
        return r;
      } catch (e) {
        if (e instanceof LockedError) onLocked(e.message);
        if (e instanceof OfflineError) setOnline(false);
        throw e;
      }
    },
    [onLocked],
  );

  const refresh = useCallback(async () => {
    // Each part fills in as soon as it arrives: a slow source (Grove, the model) never holds up the rest.
    const quiet = () => {}; /* a failure is shown as offline or as a missing source */
    const local = Promise.all([
      call<{ records: Memory[] }>("GET", "/v1/memory").then((m) => setMemories(m.records), quiet),
      call<{ activity: Activity[] }>("GET", "/v1/activity").then((a) => setActivity(a.activity), quiet),
      call<{ reminders: Reminder[] }>("GET", "/v1/proactive").then((r) => setReminders(r.reminders || []), quiet),
    ]);
    const status = call<Status>("GET", "/v1/status").then(setStatus, quiet);
    const overview = call<Overview>("GET", "/v1/overview").then(setOverview, quiet);
    await local;
    setLoaded(true);
    await Promise.all([status, overview]);
  }, [call]);

  const say = useCallback(
    async (text: string) => {
      if (!text) return;
      try {
        await call("POST", "/v1/voice/speak", { text: text.slice(0, 1200) });
      } catch {
        /* the reply is on screen */
      }
    },
    [call],
  );

  const send = useCallback(
    async (raw: string, source: "window" | "voice" = "window") => {
      const text = raw.trim();
      if (!text || busy) return;
      setView("home");
      const key = `${Date.now()}-${Math.random()}`;
      setTurns((t) => [...t.slice(-19), { key, user: text, userSource: source, at: Date.now(), pending: true }]);
      setBusy(true);
      try {
        const r = await call<Reply>("POST", "/v1/message", { text, session_id: session.current, client: CLIENT, source });
        session.current = r.session_id || session.current;
        setTurns((t) => t.map((x) => (x.key === key ? { ...x, reply: r.reply || r.error || "…", proposal: r.proposal, files: r.data?.files, plan: r.plan, pending: false } : x)));
        void refresh();
        if (speak && r.reply) void say(r.proposal ? r.proposal.summary : r.reply);
      } catch (e) {
        setTurns((t) => t.map((x) => (x.key === key ? { ...x, reply: (e as Error).message, pending: false } : x)));
      } finally {
        setBusy(false);
      }
    },
    [busy, call, refresh, say, speak],
  );

  const decide = useCallback(
    async (p: Proposal, decision: "confirm" | "reject") => {
      if (decision === "confirm") setWorking(true);
      try {
        const r = await call<Reply>("POST", `/v1/proposals/${p.id}/${decision}`, { client: CLIENT });
        setDecisions((d) => ({ ...d, [p.id]: { decision, reply: r.reply || "", receipt: r.receipt_id, failed: r.failed } }));
        const n = r.next;
        if (n) // a multi-step plan carries on: its next part (and maybe its next approval) is a new turn
          setTurns((t) => [...t.slice(-19), { key: `n${Date.now()}`, reply: n.reply || "", proposal: n.proposal, files: n.data?.files, plan: n.plan, at: Date.now() }]);
        if (decision === "confirm") {
          toast(r.reply || "Done.", r.failed ? "bad" : "ok", r.failed ? undefined : r.receipt_id);
          setOutcome({ kind: r.failed ? "error" : "success", at: Date.now() });
        }
        void refresh();
      } catch (e) {
        toast((e as Error).message, "bad");
        setOutcome({ kind: "error", at: Date.now() });
      } finally {
        setWorking(false);
      }
    },
    [call, refresh, toast],
  );

  const undo = useCallback(
    async (receipt: string) => {
      try {
        const r = await call<Reply>("POST", `/v1/undo/${receipt}`, {});
        toast(r.reply || "Undone.", r.failed ? "bad" : "ok");
        setOutcome({ kind: r.failed ? "error" : "success", at: Date.now() });
        void refresh();
      } catch (e) {
        toast((e as Error).message, "bad");
        setOutcome({ kind: "error", at: Date.now() });
      }
    },
    [call, refresh, toast],
  );

  const forget = useCallback(
    async (m: Memory) => {
      try {
        await call("DELETE", `/v1/memory/${m.id}`, {});
        toast("Forgotten.", "ok");
        void refresh();
      } catch (e) {
        toast((e as Error).message, "bad");
      }
    },
    [call, refresh, toast],
  );

  const saveName = useCallback(
    async (name: string) => {
      try {
        await call("POST", "/v1/settings", { display_name: name.trim().slice(0, 40) });
        toast(name.trim() ? `Hi, ${name.trim()}.` : "Name cleared.", "ok");
        void refresh();
      } catch (e) {
        toast((e as Error).message, "bad");
      }
    },
    [call, refresh, toast],
  );

  const openFile = useCallback(
    async (ref: string, reveal = false) => {
      try {
        const r = await call<Reply>("POST", "/v1/files/open", { ref, reveal });
        if (r.failed) toast(r.reply || "That file couldn't be opened.", "bad");
      } catch (e) {
        toast((e as Error).message, "bad");
      }
    },
    [call, toast],
  );

  const stopSpeaking = useCallback(() => void call("POST", "/v1/voice/stop", {}).catch(() => {}), [call]);

  const stopTalk = useCallback(
    async (keep = true) => {
      const r = rec.current;
      if (!r) return;
      rec.current = null;
      setRecording(false);
      setLatched(false);
      if (!keep) return r.cancel();
      const wav = await r.stop();
      if (!wav) return toast("Hold the mic while you speak, or tap it to start and tap again to send.");
      setBusy(true);
      try {
        const heard = await call<{ text?: string; error?: string }>("POST", "/v1/voice/transcribe", wav);
        setBusy(false);
        if (heard.error || !heard.text) return toast(heard.error || "I didn't catch that.", "bad");
        await send(heard.text, "voice");
      } catch (e) {
        setBusy(false);
        toast((e as Error).message, "bad");
      }
    },
    [call, send, toast],
  );

  const startTalk = useCallback(async () => {
    if (rec.current || busy) return;
    if (speaking) stopSpeaking();
    try {
      rec.current = await startRecording(setLevel);
      setRecording(true);
      setTimeout(() => rec.current && void stopTalk(), 30000);
    } catch {
      toast("The microphone isn't available here. You can still type.", "bad");
    }
  }, [busy, speaking, stopSpeaking, stopTalk, toast]);

  // Tap to start and tap again to send, or hold and release.
  const pressTalk = useCallback(() => {
    if (rec.current && latched) return void stopTalk(true);
    pressedAt.current = performance.now();
    void startTalk();
  }, [latched, startTalk, stopTalk]);
  const releaseTalk = useCallback(() => {
    if (!rec.current || latched) return;
    if (performance.now() - pressedAt.current < 280) setLatched(true);
    else void stopTalk(true);
  }, [latched, stopTalk]);

  const reset = useCallback(() => {
    setTurns([]);
    session.current = undefined;
    setView("home");
  }, []);

  // Live events: voice turns from the tray assistant, decisions made elsewhere, speaking state, notifications.
  useEffect(() => {
    let stop = false;
    let last = 0;
    const handle = (ev: ArcEvent | { id: number; type: "notification"; text: string }, replay: boolean) => {
      if (ev.type === "partial") {
        // The answer as the model writes it (this window's own request too): shown on the waiting turn until the
        // final reply replaces it. Never replayed: a draft only matters while its turn is still pending.
        if (!replay)
          setTurns((t) => {
            const i = t.map((x) => x.pending).lastIndexOf(true);
            return i >= 0 ? t.map((x, j) => (j === i ? { ...x, draft: ev.text } : x)) : t;
          });
        return;
      }
      if ("client" in ev && ev.client === CLIENT) return;
      if (ev.type === "user")
        setTurns((t) => [...t.slice(-19), { key: `e${ev.id}`, user: ev.text, userSource: ev.source, at: Date.now(), pending: true }]);
      else if (ev.type === "arc")
        setTurns((t) => {
          const i = t.map((x) => x.pending).lastIndexOf(true);
          if (i >= 0) return t.map((x, j) => (j === i ? { ...x, reply: ev.reply, proposal: ev.proposal, files: ev.files, plan: ev.plan, pending: false } : x));
          return [...t.slice(-19), { key: `e${ev.id}`, reply: ev.reply, proposal: ev.proposal, files: ev.files, plan: ev.plan, at: Date.now() }];
        });
      else if (ev.type === "decision") {
        setDecisions((d) => (d[ev.proposal_id] ? d : { ...d, [ev.proposal_id]: { decision: ev.decision, reply: ev.reply, receipt: ev.receipt_id, failed: ev.failed } }));
        if (!replay) void refresh();
      } else if (!replay && ev.type === "speaking") setSpeaking(ev.on);
      else if (!replay && ev.type === "notification") {
        toast(ev.text);
        void refresh();
      }
    };
    (async () => {
      try {
        const first = await call<{ events: ArcEvent[]; last: number }>("GET", "/v1/events?after=0");
        // A new window starts a fresh conversation: only what happens from now on appears here.
        first.events.filter((e) => e.type === "decision").forEach((e) => handle(e, true));
        last = first.last;
      } catch {
        return;
      }
      while (!stop) {
        try {
          const r = await call<{ events: ArcEvent[]; last: number }>("GET", `/v1/events?after=${last}&wait=20`);
          for (const ev of r.events) {
            last = Math.max(last, ev.id);
            handle(ev, false);
          }
          if (!r.events.length) last = Math.max(last, r.last);
        } catch (e) {
          if (e instanceof LockedError) return;
          await new Promise((res) => setTimeout(res, 3000));
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [call, refresh, toast]);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [refresh]);

  const phase: Phase = !online ? "offline" : recording ? "listening" : working ? "working" : speaking ? "speaking" : busy ? "thinking" : "ready";
  const pending = status?.pending ?? [];
  // Results show briefly (success 1.6 s, error 3 s), then the presence settles back.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!outcome) return;
    const left = (outcome.kind === "success" ? 1600 : 3000) - (Date.now() - outcome.at);
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, left) + 20);
    return () => clearTimeout(t);
  }, [outcome]);
  const fresh = outcome && Date.now() - outcome.at < (outcome.kind === "success" ? 1600 : 3000) ? outcome.kind : null;
  const presence: Presence = !online ? "offline" : recording ? "listening" : working ? "executing" : speaking ? "speaking" : busy ? "thinking"
    : fresh === "error" ? "error" : fresh === "success" ? "success" : pending.length ? "pending" : "ready";

  return {
    view, setView, status, overview, memories, activity, reminders, loaded, presence, outcome, online, turns, decisions, busy, phase, level, toasts, toast, pending,
    accent, setAccent: (a: Accent) => (setAccentState(a), write("accent", a)),
    size, setSize: (n: number) => (setSizeState(n), write("size", n)),
    speak, setSpeak: (v: boolean) => (setSpeakState(v), write("speak", v)),
    refresh, send, decide, undo, forget, saveName, openFile, stopSpeaking, pressTalk, releaseTalk, stopTalk, latched, recording, reset,
  };
}

export type Arc = ReturnType<typeof useArcState>;
const Ctx = createContext<Arc | null>(null);

export function ArcProvider({ children, onLocked }: { children: ReactNode; onLocked: (t: string) => void }) {
  const arc = useArcState(onLocked);
  const value = useMemo(() => arc, [arc]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useArc(): Arc {
  const v = useContext(Ctx);
  if (!v) throw new Error("useArc outside ArcProvider");
  return v;
}
