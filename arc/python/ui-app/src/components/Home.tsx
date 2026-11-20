import { ArrowDown, ArrowUp, Check, CircleDashed, CircleHelp, Clock3, File, FileImage, FileSpreadsheet, FileText, FileVideo, Folder, FolderOpen, Loader2, Mic, Presentation, RotateCcw, ShieldCheck, Square, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FileCard, PlanStep, Proposal, Status } from "../api";
import { useArc, type Turn } from "../store";
import { Core, PRESENCE_TEXT } from "./Core";
import { cx, Logo } from "./Shell";

export const clockText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
let queued: string | null = null; // text for the composer when it isn't on screen yet (another page asked)
export const fill = (text: string) => {
  queued = text;
  dispatchEvent(new CustomEvent("arc:fill", { detail: text }));
};
const part = (h: number) => (h < 5 ? "evening" : h < 12 ? "morning" : h < 17 ? "afternoon" : "evening");

export function useNow(tz?: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  const opt = tz ? { timeZone: tz } : {};
  const hour = Number(now.toLocaleString("en-GB", { hour: "2-digit", hour12: false, ...opt }).slice(0, 2));
  const date = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", ...opt });
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...opt });
  return { hour, date, time };
}

/** Suggested first asks, shown on the stage before the conversation starts. */
function firstAsks(s: Status | null, hour: number): string[] {
  const p = part(hour);
  if (s?.connectors.grove?.state !== "connected") return ["Start a 25 minute focus", "What are my reminders?", "Find my DBMS notes"];
  return [p === "evening" ? "Plan my evening" : p === "morning" ? "Plan my day" : "Plan my afternoon", "What should I work on now?", "Find my latest notes"];
}

// ---- approvals, inline and in the rail -------------------------------------------------------------------------------

const HIDDEN_KEYS = /token|secret|credential|password|connector|path/i;

function previewFacts(p: Proposal): [string, string][] {
  return Object.entries(p.preview || {})
    .filter(([k, v]) => !HIDDEN_KEYS.test(k) && v !== null && v !== "" && typeof v !== "object")
    .slice(0, 4)
    .map(([k, v]) => [k.replaceAll("_", " "), String(v)]);
}

export function ProposalCard({ p, compact }: { p: Proposal; compact?: boolean }) {
  const { decisions, decide, undo, pending, presence } = useArc();
  const [acting, setActing] = useState<"confirm" | "reject" | null>(null);
  const d = decisions[p.id];
  const still = pending.some((x) => x.id === p.id);
  if (d)
    return (
      <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className={cx("result-line", d.failed ? "is-bad" : d.decision === "reject" ? "is-muted" : "is-ok")} role="status">
        <span className="result-icon">{d.failed ? <X size={13} /> : d.decision === "reject" ? <X size={13} /> : <Check size={13} />}</span>
        <span className="min-w-0 flex-1">{d.decision === "reject" ? "Rejected. Nothing changed." : d.reply}</span>
        {d.receipt && !d.failed && (
          <button type="button" className="btn btn-sm focus-ring" onClick={() => void undo(d.receipt!)}>
            <RotateCcw className="h-3 w-3" /> Undo
          </button>
        )}
      </motion.div>
    );
  if (!still) return compact ? null : <p className="mt-2 text-[0.78rem] text-bone-400">This proposal is no longer waiting.</p>;
  const facts = previewFacts(p);
  const busy = !!acting || presence === "executing";
  const act = async (kind: "confirm" | "reject") => {
    setActing(kind);
    await decide(p, kind);
    setActing(null);
  };
  return (
    <motion.article layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={cx("approval", !compact && "mt-3")} aria-label="Change waiting for approval">
      <div className="flex items-center gap-2">
        <span className="approval-badge"><ShieldCheck size={12} /> Approval needed</span>
        <span className="ml-auto text-[0.68rem] text-bone-500">{p.voice_ok === false ? "Click to approve" : "Or say “yes”"}</span>
      </div>
      <p className="mt-2.5 text-[0.9rem] leading-relaxed text-bone-50">{p.summary}</p>
      {facts.length > 0 && (
        <dl className="approval-facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd title={v}>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-3.5 flex items-center gap-2">
        <button type="button" className="btn btn-primary focus-ring" disabled={busy} onClick={() => void act("confirm")}>
          {acting === "confirm" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          {acting === "confirm" ? "Working…" : "Approve"}
        </button>
        <button type="button" className="btn focus-ring" disabled={busy} onClick={() => void act("reject")}>
          Reject
        </button>
      </div>
    </motion.article>
  );
}

// ---- the conversation ----------------------------------------------------------------------------------------------

function ArcMessage({ children, time }: { children: React.ReactNode; time?: number }) {
  return (
    <div className="flex gap-3">
      <span className="arc-avatar"><Logo className="h-[1.15rem] w-[1.15rem]" /></span>
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-[0.7rem] font-semibold tracking-wide text-bone-400">
          ARC {time ? <span className="ml-1 font-normal text-bone-500">{new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span> : null}
        </p>
        {children}
      </div>
    </div>
  );
}

const ICONS: Record<string, typeof File> = {
  folder: Folder, pdf: FileText, doc: FileText, docx: FileText, txt: FileText, md: FileText, rtf: FileText, odt: FileText,
  ppt: Presentation, pptx: Presentation, odp: Presentation, xls: FileSpreadsheet, xlsx: FileSpreadsheet, csv: FileSpreadsheet,
  png: FileImage, jpg: FileImage, jpeg: FileImage, webp: FileImage, gif: FileImage, heic: FileImage,
  mp4: FileVideo, mkv: FileVideo, mov: FileVideo, webm: FileVideo,
};

/** Files ARC found, as cards: click to open, or show the file in its folder. */
function FileList({ files }: { files: FileCard[] }) {
  const { openFile } = useArc();
  return (
    <ul className="file-list">
      {files.map((f) => {
        const Icon = ICONS[f.kind] || File;
        return (
          <li key={f.ref} className="file-row">
            <button type="button" className="file-main focus-ring" disabled={!f.openable} onClick={() => void openFile(f.ref)} title={f.openable ? `Open ${f.name}` : "Programs and scripts are never opened; show it in its folder instead"}>
              <span className={cx("file-icon", `k-${f.kind}`)}><Icon className="h-4 w-4" strokeWidth={1.8} /></span>
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate text-[0.88rem] font-semibold text-bone-50">{f.name}</span>
                <span className="block truncate text-[0.72rem] text-bone-400">
                  {f.folder || "Shared folder"} <span className="text-bone-600">·</span> {f.modified}
                  {f.snippet && (f.why === "meaning" || f.why === "content") && <span className="text-bone-500"> · “{f.snippet}”</span>}
                </span>
              </span>
            </button>
            <button type="button" className="icon-btn focus-ring h-8 w-8" aria-label={`Show ${f.name} in File Explorer`} title="Show in folder" onClick={() => void openFile(f.ref, true)}>
              <FolderOpen className="h-4 w-4" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const STEP: Record<PlanStep["status"], { icon: typeof Check; text: string; tone: string }> = {
  planned: { icon: CircleDashed, text: "Planned", tone: "muted" },
  done: { icon: Check, text: "Done", tone: "ok" },
  approved: { icon: Check, text: "Done", tone: "ok" },
  waiting: { icon: ShieldCheck, text: "Needs approval", tone: "wait" },
  needs_you: { icon: CircleHelp, text: "Needs you", tone: "wait" },
  failed: { icon: X, text: "Failed", tone: "bad" },
  not_run: { icon: Clock3, text: "Not done", tone: "muted" },
};

/** A multi-step request: each step, where it stands, and what it found or will change. */
function PlanSteps({ steps }: { steps: PlanStep[] }) {
  return (
    <ol className="plan-steps" aria-label="Steps">
      {steps.map((s) => {
        const k = STEP[s.status] || STEP.planned;
        const Icon = k.icon;
        return (
          <li key={s.n} className={cx("plan-step", `is-${k.tone}`)}>
            <span className="plan-dot"><Icon size={12} strokeWidth={2.2} /></span>
            <div className="min-w-0 flex-1">
              <p className="flex items-baseline gap-2">
                <span className="font-semibold text-bone-50">{s.label}</span>
                <span className="plan-state">{k.text}</span>
              </p>
              {s.note && <p className="plan-note whitespace-pre-line">{s.note}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function TurnView({ t }: { t: Turn }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }} className="space-y-4">
      {t.user && (
        <div className="flex justify-end">
          <div className="user-bubble">
            {t.userSource === "voice" && <span className="mb-0.5 block text-[0.66rem] uppercase tracking-wider text-bone-400">Spoken</span>}
            {t.user}
          </div>
        </div>
      )}
      {(t.pending || t.reply) && (
        <ArcMessage time={t.pending ? undefined : t.at}>
          {t.pending && t.draft ? (
            <p className="whitespace-pre-line text-[0.94rem] leading-[1.72] text-bone-100 opacity-70" aria-live="polite" aria-busy="true">{t.draft}</p>
          ) : t.pending ? (
            <span className="thinking-dots" aria-label="ARC is thinking">
              <i /><i /><i />
            </span>
          ) : t.plan && t.plan.length > 1 ? (
            <PlanSteps steps={t.plan} />
          ) : (
            <p className="whitespace-pre-line text-[0.94rem] leading-[1.72] text-bone-100">{t.reply}</p>
          )}
          {t.files && t.files.length > 0 && !t.pending && <FileList files={t.files} />}
          {t.proposal && !t.pending && <ProposalCard p={t.proposal} />}
        </ArcMessage>
      )}
    </motion.div>
  );
}

function PresenceLabel({ big }: { big?: boolean }) {
  const { presence } = useArc();
  const txt = PRESENCE_TEXT[presence];
  return (
    <div className={cx("presence-label", `is-${presence}`, big && "is-big")} role="status" aria-live="polite">
      <AnimatePresence mode="wait">
        <motion.div key={presence} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -3 }} transition={{ duration: 0.18 }}>
          <p className="presence-title"><i className="presence-dot" />{txt.title}</p>
          <p className="presence-sub">{txt.sub}</p>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function StageDate() {
  const { overview } = useArc();
  const { date, time } = useNow(overview?.time_zone);
  return (
    <p className="text-[0.76rem] text-bone-400">
      {date} <span className="mx-1 text-bone-600">·</span> <span className="num text-bone-300">{time}</span>
    </p>
  );
}

/** The assistant stage: the presence core, the conversation and the composer. */
export function Stage() {
  const { overview, status, turns, send, busy, reset, presence, level } = useArc();
  const { hour } = useNow(overview?.time_zone);
  const asks = useMemo(() => firstAsks(status, hour), [status, hour]);
  const log = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const empty = turns.length === 0;
  const name = overview?.name?.trim();
  useLayoutEffect(() => {
    if (following && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, following]);
  return (
    <section className="stage" aria-label="Assistant">
      <header className="stage-head">
        {empty && <StageDate />}
        <AnimatePresence>
          {!empty && (
            <motion.div key="mini" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="flex items-center gap-3">
              <Core presence={presence} level={level} scale={1.9} className="h-11 w-11 rounded-full" />
              <PresenceLabel />
            </motion.div>
          )}
        </AnimatePresence>
        <div className="ml-auto flex items-center gap-1">
          {!empty && (
            <button type="button" className="btn btn-ghost btn-sm focus-ring" disabled={busy} onClick={reset}>
              New conversation
            </button>
          )}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {empty && (
            <motion.div key="hero" className="hero" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
              <div className="hero-core">
                <Core presence={presence} level={level} scale={1} className="h-full w-full" />
              </div>
              <h1 className="hero-greeting">
                Good {part(hour)}{name ? `, ${name}` : ""}<span className="text-[var(--accent)]">.</span>
              </h1>
              <PresenceLabel big />
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {asks.map((q) => (
                  <button key={q} type="button" disabled={busy} className="chip-btn focus-ring" onClick={() => void send(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        {!empty && (
          <div
            ref={log}
            className="relative min-h-0 flex-1 space-y-7 overflow-y-auto px-7 py-6"
            onScroll={() => {
              const el = log.current;
              if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
            }}
          >
            {turns.map((t) => (
              <TurnView key={t.key} t={t} />
            ))}
          </div>
        )}
        {!following && !empty && (
          <button
            type="button"
            className="btn btn-sm focus-ring absolute bottom-3 left-1/2 -translate-x-1/2 shadow-lg shadow-black/40"
            onClick={() => {
              setFollowing(true);
              if (log.current) log.current.scrollTop = log.current.scrollHeight;
            }}
          >
            <ArrowDown className="h-3 w-3" /> Latest
          </button>
        )}
      </div>
      <Composer />
    </section>
  );
}

export function Composer() {
  const { send, busy, level, recording, latched, pressTalk, releaseTalk, stopTalk, phase, stopSpeaking } = useArc();
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const onFill = (e: Event) => {
      queued = null;
      setText(String((e as CustomEvent).detail || ""));
      requestAnimationFrame(() => {
        const el = box.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    };
    addEventListener("arc:fill", onFill);
    if (queued !== null) onFill(new CustomEvent("arc:fill", { detail: queued }));
    return () => removeEventListener("arc:fill", onFill);
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    el.style.overflowY = el.scrollHeight > 160 ? "auto" : "hidden";
  }, [text]);
  const submit = () => {
    if (!text.trim() || busy) return;
    void send(text);
    setText("");
  };
  const bars = 18;
  return (
    <form
      className="composer-area"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className={cx("composer", recording && "is-recording", busy && "is-busy")}>
        <button
          type="button"
          aria-label={recording ? (latched ? "Tap to send" : "Release to send") : "Tap or hold to talk"}
          title="Tap to start and again to send, or hold and release (Space works too)"
          onPointerDown={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            pressTalk();
          }}
          onPointerUp={releaseTalk}
          onPointerCancel={() => void stopTalk(false)}
          className={cx("mic-btn focus-ring", recording && "is-on")}
        >
          <Mic className="h-[1.05rem] w-[1.05rem]" strokeWidth={2} />
        </button>
        {recording ? (
          <div className="flex h-10 flex-1 items-center gap-[3px] px-2" aria-hidden>
            {Array.from({ length: bars }, (_, i) => (
              <span key={i} className="w-[3px] rounded-full bg-[var(--accent)] transition-all duration-100" style={{ height: `${4 + Math.max(0, level * 28 - Math.abs(i - bars / 2) * 2.2)}px`, opacity: 0.5 + level }} />
            ))}
            <span className="ml-3 text-[0.82rem] text-bone-300">{latched ? "Listening — tap the mic to send" : "Listening — release to send"}</span>
          </div>
        ) : (
          <textarea
            ref={box}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape") {
                setText("");
                stopSpeaking();
              }
            }}
            placeholder="Ask ARC anything, or tell it what to do…"
            aria-label="Message ARC"
            maxLength={2000}
            className="composer-input"
          />
        )}
        {phase === "speaking" && (
          <button type="button" onClick={stopSpeaking} className="btn btn-sm focus-ring self-center">
            <Square className="h-3 w-3" /> Stop
          </button>
        )}
        <button type="submit" disabled={busy || !text.trim() || recording} aria-label="Send" className="send-btn focus-ring">
          {busy ? <Loader2 className="h-[1.05rem] w-[1.05rem] animate-spin" /> : <ArrowUp className="h-[1.05rem] w-[1.05rem]" strokeWidth={2.2} />}
        </button>
      </div>
      <p className="composer-hint">
        <span><kbd>Enter</kbd> send</span>
        <span><kbd>Shift</kbd>+<kbd>Enter</kbd> new line</span>
        <span><kbd>Space</kbd> hold to talk</span>
        <span className="ml-auto inline-flex items-center gap-1"><ShieldCheck className="h-3 w-3" /> Runs on this PC · every change waits for you</span>
      </p>
    </form>
  );
}
