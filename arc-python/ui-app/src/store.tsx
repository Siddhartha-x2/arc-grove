import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, CLIENT, LockedError, OfflineError, type ArcEvent, type Overview, type Proposal, type Reply, type Status } from "./api";
import { startRecording, type Recording } from "./voice";

export type View = "chat" | "memory" | "actions" | "integrations" | "skills" | "settings";
export type Msg = { key: string; role: "user" | "arc"; text: string; source?: string; proposal?: Proposal; at: number; typing?: boolean };
export type Decision = { decision: "confirm" | "reject"; reply: string; receipt?: string; failed?: boolean; at: number; summary?: string };
export type Phase = "idle" | "wake" | "active" | "recording" | "thinking" | "processing" | "working" | "speaking" | "muted" | "offline" | "error";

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
    /* private mode */
  }
};

type Toast = { id: number; text: string; bad?: boolean };

function useArcState(onLocked: (text: string) => void) {
  const [view, setView] = useState<View>("chat");
  const [status, setStatus] = useState<Status | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [online, setOnline] = useState(true);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [undone, setUndone] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [assistant, setAssistant] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [undoBar, setUndoBar] = useState<{ receipt: string; text: string; id: number } | null>(null);
  const [palette, setPalette] = useState(false);
  const [latched, setLatched] = useState(false);
  const [ambient, setAmbient] = useState(false);
  const [ambientAfter, setAmbientAfterState] = useState<number>(read("ambientAfter", 2));
  const pressedAt = useRef(0);
  const [speak, setSpeakState] = useState<boolean>(read("speak", true));
  const [voice, setVoiceState] = useState<string>(read("voice", ""));
  const [rate, setRateState] = useState<number>(read("rate", -1));
  const session = useRef<string | undefined>(undefined);
  const rec = useRef<Recording | null>(null);
  const summaries = useRef<Record<string, string>>({});

  const toast = useCallback((text: string, bad = false) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, bad }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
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
    try {
      const [s, o] = await Promise.all([call<Status>("GET", "/v1/status"), call<Overview>("GET", "/v1/overview")]);
      for (const p of s.pending) summaries.current[p.id] = p.summary;
      setStatus(s);
      setOverview(o);
    } catch {
      /* shown as offline */
    }
  }, [call]);

  const addMsg = useCallback((m: Omit<Msg, "key" | "at">) => {
    const key = `${Date.now()}-${Math.random()}`;
    if (m.proposal) summaries.current[m.proposal.id] = m.proposal.summary;
    setMessages((xs) => [...xs, { ...m, key, at: Date.now() }]);
    return key;
  }, []);

  const settle = useCallback(
    (id: string, d: Omit<Decision, "at" | "summary">) => {
      setDecisions((x) => (x[id] ? x : { ...x, [id]: { ...d, at: Date.now(), summary: summaries.current[id] } }));
      void refresh();
    },
    [refresh],
  );

  const say = useCallback(
    async (text: string) => {
      if (!text) return;
      try {
        await call("POST", "/v1/voice/speak", { text: text.slice(0, 1500), rate, ...(voice ? { voice } : {}) });
      } catch {
        /* the reply is on screen */
      }
    },
    [call, rate, voice],
  );

  const send = useCallback(
    async (raw: string, source: "window" | "voice" = "window") => {
      const text = raw.trim();
      if (!text || busy) return;
      setView("chat");
      addMsg({ role: "user", text, source });
      setBusy(true);
      try {
        const r = await call<Reply>("POST", "/v1/message", { text, session_id: session.current, client: CLIENT, source });
        session.current = r.session_id || session.current;
        addMsg({ role: "arc", text: r.reply || r.error || "…", proposal: r.proposal });
        if (r.proposal) void refresh();
        if (speak && r.reply)
          void say(r.proposal ? `${r.proposal.summary} ${r.proposal.voice_ok ? "Approve it, or say yes." : "Please approve it on screen."}` : r.reply);
      } catch (e) {
        if (!(e instanceof LockedError)) toast((e as Error).message, true);
      } finally {
        setBusy(false);
      }
    },
    [addMsg, busy, call, refresh, say, speak, toast],
  );

  const decide = useCallback(
    async (id: string, decision: "confirm" | "reject") => {
      if (decision === "confirm") setWorking(true);
      try {
        const r = await call<Reply>("POST", `/v1/proposals/${id}/${decision}`, {});
        settle(id, { decision, reply: r.reply || "", receipt: r.receipt_id, failed: r.failed });
        if (decision === "confirm" && r.receipt_id && !r.failed) setUndoBar({ receipt: r.receipt_id, text: r.reply || "Done.", id: Date.now() });
        if (speak && decision === "confirm" && r.reply) void say(r.reply);
        if (r.failed) toast(r.reply || "Nothing was changed.", true);
      } catch (e) {
        toast((e as Error).message, true);
      } finally {
        setWorking(false);
      }
    },
    [call, say, settle, speak, toast],
  );

  const undo = useCallback(
    async (receipt: string) => {
      try {
        const r = await call<Reply>("POST", `/v1/undo/${receipt}`, {});
        toast(r.reply || "Undone.", !!r.failed);
        if (!r.failed) setUndone((u) => ({ ...u, [receipt]: true }));
        setUndoBar((b) => (b && b.receipt === receipt ? null : b));
      } catch (e) {
        toast((e as Error).message, true);
      }
    },
    [call, toast],
  );

  const stopSpeaking = useCallback(() => void call("POST", "/v1/voice/stop", {}).catch(() => {}), [call]);

  const startTalk = useCallback(async () => {
    if (rec.current || busy) return;
    if (speaking) stopSpeaking();
    try {
      rec.current = await startRecording(setLevel);
      setRecording(true);
      setTimeout(() => rec.current && void stopTalk(), 30000);
    } catch {
      toast("Microphone permission was denied. You can still type.", true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, speaking, stopSpeaking, toast]);

  const stopTalk = useCallback(
    async (keep = true) => {
      const r = rec.current;
      if (!r) return;
      rec.current = null;
      setRecording(false);
      setLatched(false);
      if (!keep) return r.cancel();
      const wav = await r.stop();
      if (!wav) return toast("Hold to talk — keep holding while you speak.");
      setBusy(true);
      try {
        const heard = await call<{ text?: string; error?: string }>("POST", "/v1/voice/transcribe", wav);
        setBusy(false);
        if (heard.error || !heard.text) return toast(heard.error || "I didn't catch that.", true);
        await send(heard.text, "voice");
      } catch (e) {
        setBusy(false);
        toast((e as Error).message, true);
      }
    },
    [call, send, toast],
  );

  // Tap to toggle listening, or hold to talk and release to send.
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

  const newChat = useCallback(() => {
    setMessages([]);
    session.current = undefined;
    setView("chat");
  }, []);

  // live events: voice turns from the assistant, other windows, decisions, speaking
  useEffect(() => {
    let stop = false;
    let last = 0;
    const handle = (ev: ArcEvent, replay: boolean) => {
      if ("client" in ev && ev.client === CLIENT) return;
      if (ev.type === "user") addMsg({ role: "user", text: ev.text, source: ev.source });
      else if (ev.type === "arc") addMsg({ role: "arc", text: ev.reply, proposal: ev.proposal, source: ev.source });
      else if (ev.type === "decision") settle(ev.proposal_id, { decision: ev.decision, reply: ev.reply, receipt: ev.receipt_id, failed: ev.failed });
      else if (ev.type === "undo" && !ev.failed) setUndone((u) => ({ ...u, [ev.receipt_id]: true }));
      else if (!replay && ev.type === "speaking") setSpeaking(ev.on);
      else if (!replay && ev.type === "state") setAssistant(ev.state);
    };
    (async () => {
      try {
        const first = await call<{ events: ArcEvent[]; last: number }>("GET", "/v1/events?after=0");
        first.events.forEach((e) => handle(e, true));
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
  }, [addMsg, call, settle]);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 45000);
    return () => clearInterval(t);
  }, [refresh]);

  const phase: Phase = !online
    ? "offline"
    : recording
      ? "recording"
      : working
        ? "working"
        : speaking
          ? "speaking"
          : busy
            ? "thinking"
            : ((assistant as Phase) ?? "idle");

  return {
    view, setView, status, overview, online, messages, decisions, undone, busy, phase, level, toasts, toast,
    speak, setSpeak: (v: boolean) => (setSpeakState(v), write("speak", v)),
    voice, setVoice: (v: string) => (setVoiceState(v), write("voice", v)),
    rate, setRate: (v: number) => (setRateState(v), write("rate", v)),
    refresh, send, decide, undo, say, stopSpeaking, startTalk, stopTalk, call, speaking,
    pressTalk, releaseTalk, latched, newChat, undoBar, setUndoBar, palette, setPalette,
    ambient, setAmbient, ambientAfter, setAmbientAfter: (v: number) => (setAmbientAfterState(v), write("ambientAfter", v)),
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
