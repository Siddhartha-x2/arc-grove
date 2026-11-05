import { motion } from "motion/react";
import { useMemo, useState } from "react";
import type { Activity, Memory } from "../api";
import { useArc } from "../store";
import { cx } from "./Shell";

const clockText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fill = (text: string) => dispatchEvent(new CustomEvent("arc:fill", { detail: text }));

function Panel({ title, meta, children, className }: { title: string; meta?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cx("card flex min-h-0 flex-col p-5 2xl:p-6", className)}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="serif text-[1.6rem] leading-none text-bone-50">{title}</h2>
        {meta && <span className="text-[0.74rem] text-bone-400">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

function Empty({ text, chips }: { text: string; chips?: { label: string; fill?: string; say?: string }[] }) {
  const { send, busy } = useArc();
  return (
    <div className="flex flex-1 flex-col justify-center gap-3 py-2">
      <p className="text-[0.88rem] leading-relaxed text-bone-300">{text}</p>
      {chips && (
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <button key={c.label} type="button" disabled={busy} className="pill focus-ring py-1.5 text-[0.76rem]" onClick={() => (c.say ? void send(c.say) : fill(c.fill || ""))}>
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- Up next ------------------------------------------------------------------------------------------
export function UpNext() {
  const { overview, status } = useArc();
  const connected = status?.connectors.grove?.state === "connected";
  const rows = useMemo(() => {
    if (!overview) return [];
    const blocks = overview.blocks.filter((b) => b.end > overview.minute).map((b) => ({ key: `b${b.start}${b.title}`, time: clockText(b.start), title: b.title, note: "", block: true }));
    const scheduled = new Set(overview.blocks.map((b) => b.title.toLowerCase()));
    const tasks = overview.due
      .filter((d) => !scheduled.has(d.title.toLowerCase()))
      .map((d) => ({ key: `t${d.title}`, time: "—", title: d.title, note: d.overdue ? "overdue" : "no time", block: false }));
    return [...blocks, ...tasks].slice(0, 7);
  }, [overview]);
  return (
    <Panel title="Up next" meta={connected ? "from Grove" : "Grove offline"} className="lg:flex-[1.15]">
      {rows.length ? (
        <ul className="-mx-1 min-h-0 overflow-y-auto">
          {rows.map((r, i) => (
            <li key={r.key} className={cx("group flex items-center gap-4 rounded-xl px-1 py-2.5", i > 0 && "border-t border-white/[0.05]")}>
              <span className={cx("w-12 text-[0.82rem] tabular-nums", r.time === "—" ? "text-bone-500" : "text-[var(--accent)]")}>{r.time}</span>
              <span className="min-w-0 flex-1 truncate text-[0.92rem] text-bone-100" title={r.title}>
                {r.title}
              </span>
              {r.note && <span className={cx("text-[0.74rem]", r.note === "overdue" ? "text-signal" : "text-bone-400")}>{r.note}</span>}
              <button
                type="button"
                onClick={() => fill(r.block ? `Move ${r.title} on my Clock to ` : `Move my ${r.title} to `)}
                className="pill focus-ring px-3 py-1 text-[0.72rem] transition sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
              >
                Move
              </button>
            </li>
          ))}
        </ul>
      ) : connected ? (
        <Empty text="Nothing left on your Clock or due today." chips={[{ label: "Plan tomorrow", say: "what's due tomorrow and what should I plan?" }, { label: "Add a task", fill: "Add a task called " }]} />
      ) : (
        <Empty text="Start Grove to see your Clock and tasks here. Everything else works without it." />
      )}
    </Panel>
  );
}

// ---- Memory constellation --------------------------------------------------------------------------------------
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

const KIND_TONE: Record<string, string> = { commitment: "var(--color-signal)", goal: "var(--accent-soft)", project: "var(--accent)", plan: "var(--accent)" };
const GHOST = [[12, 42], [28, 24], [46, 52], [64, 30], [80, 48], [92, 22]];

function Constellation({ memories }: { memories: Memory[] }) {
  const [hover, setHover] = useState<Memory | null>(null);
  const pts = useMemo(() => {
    const list = memories.slice(-9);
    return list
      .map((m, i) => ({ m, x: 6 + ((i + 0.5) / Math.max(1, list.length)) * 88 + (hash(m.id) - 0.5) * 6, y: 14 + hash(m.id + "y") * 66 }))
      .sort((a, b) => a.x - b.x);
  }, [memories]);
  const ghost = !pts.length;
  const coords = ghost ? GHOST.map(([x, y]) => ({ x, y })) : pts;
  return (
    <div className="relative h-full min-h-[7rem] w-full">
      <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {coords.slice(1).map((p, i) => (
          <line key={i} x1={coords[i].x} y1={coords[i].y} x2={p.x} y2={p.y} stroke={ghost ? "rgba(233,226,214,0.12)" : "var(--accent)"} strokeOpacity={ghost ? 1 : i === coords.length - 2 ? 0.35 : 0.55}
            strokeDasharray={ghost || i === coords.length - 2 ? "3 4" : undefined} strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      {ghost
        ? coords.map((p, i) => <span key={i} className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-bone-500/50" style={{ left: `${p.x}%`, top: `${p.y}%` }} />)
        : pts.map((p) => (
            <span
              key={p.m.id}
              role="img"
              tabIndex={0}
              onMouseEnter={() => setHover(p.m)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(p.m)}
              onBlur={() => setHover(null)}
              aria-label={`${p.m.kind}: ${p.m.text}`}
              className="focus-ring absolute grid h-5 w-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full"
              style={{ left: `${p.x}%`, top: `${p.y}%` }}
            >
              <span
                className={cx("block rounded-full transition-all", hover?.id === p.m.id ? "h-3 w-3" : "h-2 w-2")}
                style={{ background: KIND_TONE[p.m.kind] || "var(--color-bone-50)", boxShadow: "0 0 10px 1px rgba(244,239,231,0.45)" }}
              />
            </span>
          ))}
      {hover && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 truncate rounded-lg bg-noir-900/95 px-2.5 py-1 text-center text-[0.76rem] text-bone-200">
          <span className="text-bone-400">{hover.kind}:</span> {hover.text}
        </div>
      )}
      {ghost && <p className="absolute inset-x-0 bottom-0 text-center text-[0.8rem] text-bone-400">Nothing remembered yet</p>}
    </div>
  );
}

export function MemoryPanel() {
  const { memories, pending, decide, setView } = useArc();
  const want = pending.find((p) => p.tool === "memory.remember" || p.tool === "memory.correct");
  const preview = (want?.preview || {}) as { text?: string; after?: string };
  const text = want ? String(preview.text ?? preview.after ?? want.summary) : "";
  return (
    <Panel title="Memory" meta={`${memories.length} kept · local`} className="lg:flex-[1.35]">
      <div onDoubleClick={() => setView("memory")} className="-mx-1 flex min-h-[7rem] flex-1 px-1" title="Double-click to open Memory">
        <Constellation memories={memories} />
      </div>
      {want ? (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="well mt-3 flex items-center gap-3 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-[0.7rem] font-semibold text-signal">{want.tool === "memory.correct" ? "Wants to correct" : "Wants to remember"}</p>
            <p className="mt-0.5 line-clamp-3 text-[0.86rem] leading-snug text-bone-100">“{text}”</p>
          </div>
          <button type="button" className="pill pill-accent focus-ring" onClick={() => void decide(want, "confirm")}>
            Save
          </button>
          <button type="button" className="pill focus-ring" onClick={() => void decide(want, "reject")}>
            Skip
          </button>
        </motion.div>
      ) : memories.length ? (
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-[0.78rem] text-bone-400">Only what you approved. Hover a star to read it.</p>
          <button type="button" className="focus-ring text-[0.78rem] text-[var(--accent)] hover:text-[var(--accent-soft)]" onClick={() => setView("memory")}>
            Open
          </button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[0.8rem] text-bone-400">ARC keeps only what you approve.</span>
          <button type="button" className="pill focus-ring py-1.5 text-[0.76rem]" onClick={() => fill("Remember that ")}>
            Remember something
          </button>
        </div>
      )}
    </Panel>
  );
}

// ---- Activity -------------------------------------------------------------------------------------------------
function timeOf(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function ActivityRow({ a }: { a: Activity }) {
  return (
    <li className="flex items-center gap-3 py-1.5">
      <span className={cx("h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px]", a.tone === "bad" ? "border-signal" : "border-bone-500")} />
      <span className="w-12 shrink-0 text-[0.78rem] tabular-nums text-bone-400">{timeOf(a.at)}</span>
      <span className={cx("min-w-0 flex-1 truncate text-[0.86rem]", a.tone === "bad" ? "text-signal" : a.tone === "muted" ? "text-bone-300" : "text-bone-100")}>{a.label}</span>
    </li>
  );
}

export function ActivityPanel() {
  const { activity, setView } = useArc();
  return (
    <Panel title="Activity" meta={activity.length ? "on this PC" : undefined} className="lg:flex-1">
      {activity.length ? (
        <>
          <ul className="min-h-0 flex-1 overflow-hidden">
            {activity.slice(0, 6).map((a, i) => (
              <ActivityRow key={i} a={a} />
            ))}
          </ul>
          {activity.length > 3 && (
            <button type="button" onClick={() => setView("activity")} className="focus-ring mt-1 self-start text-[0.78rem] text-[var(--accent)] hover:text-[var(--accent-soft)]">
              See all
            </button>
          )}
        </>
      ) : (
        <Empty text="Nothing yet. Changes you approve, reminders and notices appear here." />
      )}
    </Panel>
  );
}

// ---- Full pages ---------------------------------------------------------------------------------------------
function Page({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <section className="card h-full min-h-0 overflow-y-auto p-6 sm:p-9">
      <h1 className="serif text-[2.6rem] leading-none text-bone-50">{title}</h1>
      <p className="mt-2 max-w-xl text-[0.9rem] text-bone-300">{sub}</p>
      <div className="mt-7">{children}</div>
    </section>
  );
}

export function MemoryPage() {
  const { memories, forget } = useArc();
  const groups = useMemo(() => {
    const g: Record<string, Memory[]> = {};
    for (const m of memories) (g[m.kind] ||= []).push(m);
    return Object.entries(g);
  }, [memories]);
  return (
    <Page title="Memory" sub="Only what you approved, stored on this PC. Ask ARC to correct something, or forget it here.">
      {groups.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map(([kind, list]) => (
            <div key={kind} className="well p-4">
              <p className="eyebrow mb-2 text-[var(--accent)]">{kind}</p>
              <ul className="space-y-2">
                {list.map((m) => (
                  <li key={m.id} className="group flex items-start gap-3">
                    <span className="flex-1 text-[0.92rem] leading-snug text-bone-100">
                      {m.text}
                      {!m.share && <span className="ml-2 text-[0.7rem] text-bone-400">private</span>}
                    </span>
                    <button type="button" onClick={() => void forget(m)} className="pill focus-ring px-3 py-1 text-[0.72rem] transition sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100">
                      Forget
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <Empty text="Nothing yet. Try: “Remember that I prefer deep work in the evening.”" />
      )}
    </Page>
  );
}

export function ConnectionsPage() {
  const { status } = useArc();
  const rows: { name: string; state: string; how: string }[] = [
    { name: "Local model (LM Studio)", state: status?.model.state ?? "…", how: "Load Qwen3.5 9B in LM Studio." },
    ...Object.entries(status?.connectors ?? {}).map(([k, v]) => ({
      name: { grove: "Grove", "google-calendar": "Google Calendar", files: "Shared folders", github: "GitHub", desktop: "Apps on this PC" }[k] ?? k,
      state: v.state,
      how: {
        grove: "Start Grove, or connect it: python -m arc_agent.cli connect-grove <url>",
        "google-calendar": "Sign-in stays off until you approve it.",
        files: 'python -m arc_agent.cli files-allow "<folder>"',
        github: "python -m arc_agent.cli github-add owner/repo",
        desktop: "python -m arc_agent.cli app-add <name> <path.exe>",
      }[k] ?? "",
    })),
  ];
  const tone = (s: string) => (["ready", "connected"].includes(s) ? "text-teal" : ["not-connected", "not-authorized"].includes(s) ? "text-bone-400" : "text-signal");
  return (
    <Page title="Connections" sub="What ARC can reach right now. Keys stay encrypted on this PC; changing them needs the command line.">
      <ul className="max-w-4xl divide-y divide-white/[0.05]">
        {rows.map((r) => (
          <li key={r.name} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3.5">
            <span className="w-56 text-[0.96rem] text-bone-50">{r.name}</span>
            <span className={cx("w-32 text-[0.84rem]", tone(r.state))}>{r.state}</span>
            <code className="min-w-0 flex-1 truncate text-[0.76rem] text-bone-400">{["ready", "connected"].includes(r.state) ? "" : r.how}</code>
          </li>
        ))}
      </ul>
    </Page>
  );
}

export function ActivityPage() {
  const { activity } = useArc();
  return (
    <Page title="Activity" sub="What ARC did, newest first: approved changes, refusals, failures it reported, and notifications. Never your words.">
      {activity.length ? (
        <ul className="max-w-xl">
          {activity.map((a, i) => (
            <ActivityRow key={i} a={a} />
          ))}
        </ul>
      ) : (
        <Empty text="Nothing yet." />
      )}
    </Page>
  );
}
