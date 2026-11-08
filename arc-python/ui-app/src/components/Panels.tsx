import { ArrowRight, Bell, CalendarClock, Plus, Search } from "lucide-react";
import { motion } from "motion/react";
import { useMemo, useState, type ReactNode } from "react";
import type { Activity, Memory } from "../api";
import { useArc } from "../store";
import { clockText, fill, ProposalCard } from "./Home";
import { cx } from "./Shell";

// ---- building blocks -------------------------------------------------------------------------------------------------

function Card({ id, title, meta, action, children, tone, className }: { id?: string; title: string; meta?: ReactNode; action?: ReactNode; children: ReactNode; tone?: "attention"; className?: string }) {
  return (
    <motion.section layout="position" id={id} className={cx("card", tone === "attention" && "card-attention", className)}>
      <div className="card-head">
        <h2 className="card-title">{title}</h2>
        {meta !== undefined && <span className="card-meta">{meta}</span>}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      <div className="card-body">{children}</div>
    </motion.section>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="empty-note">{children}</p>;

function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="link-btn focus-ring">
      {children}
    </button>
  );
}

function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-2.5 py-1" aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton block h-3" style={{ width: `${90 - i * 18}%` }} />
      ))}
    </div>
  );
}

const KIND_TONE: Record<string, string> = { goal: "tone-gold", commitment: "tone-rose", project: "tone-blue", preference: "tone-teal", routine: "tone-teal", decision: "tone-violet", learning: "tone-blue", plan: "tone-gold" };
function KindTag({ kind }: { kind: string }) {
  return <span className={cx("kind-tag", KIND_TONE[kind] || "tone-neutral")}>{kind}</span>;
}

// ---- the context rail ----------------------------------------------------------------------------------------------

export function ApprovalsPanel() {
  const { pending } = useArc();
  if (!pending.length) return null;
  return (
    <Card id="approvals" title="Needs your approval" meta={pending.length} tone="attention">
      <div className="space-y-2.5">
        {pending.slice(0, 3).map((p) => (
          <ProposalCard key={p.id} p={p} compact />
        ))}
        {pending.length > 3 && <p className="px-1 text-[0.74rem] text-bone-500">+{pending.length - 3} more waiting. Approve or reject these first.</p>}
      </div>
    </Card>
  );
}

function whenText(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const mins = Math.round((d.getTime() - Date.now()) / 60000);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (mins < 1) return "now";
  if (mins < 60) return `in ${mins} min`;
  return d.toDateString() === new Date().toDateString() ? `at ${time}` : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" }) + ` ${time}`;
}

/** What ARC knows about right now: the next thing on your Clock, what's due, reminders. Compact on purpose:
 * Grove is the planner, ARC only keeps the context close. */
export function ContextPanel() {
  const { overview: o, status, reminders, loaded } = useArc();
  const connected = status?.connectors.grove?.state === "connected";
  const block = o?.blocks.find((b) => b.end > o.minute);
  const due = o?.due ?? [];
  const overdue = due.filter((d) => d.overdue).length;
  return (
    <Card title="Context" meta={connected ? "from Grove" : undefined}>
      {!loaded ? (
        <Skeleton />
      ) : (
        <div className="space-y-3">
          <div className="ctx-row">
            <CalendarClock className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.8} />
            <div className="min-w-0 flex-1">
              <p className="ctx-label">{block && block.start <= (o?.minute ?? 0) ? "On your Clock now" : "Next on your Clock"}</p>
              <p className="ctx-value truncate">{connected ? (block ? `${block.title} · ${clockText(block.start)}–${clockText(block.end)}` : "Nothing else today") : !status ? "Checking Grove…" : status.connectors.grove?.state === "unavailable" ? "Grove isn't running right now" : "Grove isn't connected"}</p>
            </div>
          </div>
          {connected && (
            <button type="button" className="ctx-row ctx-click focus-ring" onClick={() => fill("What's due today?")}>
              <span className={cx("ctx-count", overdue > 0 && "is-bad")}>{due.length}</span>
              <div className="min-w-0 flex-1 text-left">
                <p className="ctx-label">{overdue ? `Due, ${overdue} overdue` : "Due today"}</p>
                <p className="ctx-value truncate">{due.length ? due.slice(0, 2).map((d) => d.title).join(" · ") : "Nothing due"}</p>
              </div>
              <ArrowRight className="h-3.5 w-3.5 text-bone-500" />
            </button>
          )}
          <div className="ctx-row">
            <Bell className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.8} />
            <div className="min-w-0 flex-1">
              <p className="ctx-label">{reminders.length ? `${reminders.length} reminder${reminders.length > 1 ? "s" : ""}` : "Reminders"}</p>
              <p className="ctx-value truncate">{reminders.length ? `${reminders[0].kind === "focus" ? "Focus ends" : reminders[0].text} · ${whenText(reminders[0].at)}` : "None set"}</p>
            </div>
            <LinkButton onClick={() => fill("Remind me to ")}><Plus className="h-3.5 w-3.5" /></LinkButton>
          </div>
        </div>
      )}
    </Card>
  );
}

export function MemoryPanel() {
  const { memories, setView, loaded } = useArc();
  const recent = [...memories].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 4);
  return (
    <Card title="Memory" meta={loaded ? memories.length : undefined} action={memories.length ? <LinkButton onClick={() => setView("memory")}>All <ArrowRight className="h-3 w-3" /></LinkButton> : undefined}>
      {!loaded ? (
        <Skeleton />
      ) : recent.length ? (
        <ul className="space-y-2">
          {recent.map((m) => (
            <li key={m.id} className="mem-row">
              <KindTag kind={m.kind} />
              <span className="min-w-0 flex-1 text-[0.83rem] leading-snug text-bone-100" title={m.text}>{m.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet>ARC keeps only what you approve. Try “remember that I do deep work in the evening”.</Quiet>
      )}
    </Card>
  );
}

function timeOf(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function ActivityRow({ a }: { a: Activity }) {
  return (
    <li className={cx("timeline-row", a.tone === "bad" && "is-bad", a.tone === "muted" && "is-muted")}>
      <span className="timeline-dot" />
      <span className="min-w-0 flex-1 truncate" title={a.label}>{a.label}</span>
      <time className="shrink-0 text-[0.7rem] text-bone-500 num">{timeOf(a.at)}</time>
    </li>
  );
}

export function ActivityPanel() {
  const { activity, setView, loaded } = useArc();
  return (
    <Card title="Activity" action={activity.length > 4 ? <LinkButton onClick={() => setView("activity")}>All <ArrowRight className="h-3 w-3" /></LinkButton> : undefined}>
      {!loaded ? <Skeleton /> : activity.length ? <ul className="timeline">{activity.slice(0, 5).map((a, i) => <ActivityRow key={i} a={a} />)}</ul> : <Quiet>Changes you approve, reminders and notices show up here.</Quiet>}
    </Card>
  );
}

const CONNECTORS: Record<string, { name: string; what: string; how: string }> = {
  grove: { name: "Grove", what: "Tasks, your Clock and focus history. Every change needs your approval.", how: "Start Grove, or connect it: python -m arc_agent.cli connect-grove <url>" },
  "google-calendar": { name: "Google Calendar", what: "Read-only view of your calendar.", how: "Sign-in stays off until you approve it." },
  files: { name: "Your files", what: "Finds and reads files in the folders you shared; opens, moves and tidies with your approval.", how: 'python -m arc_agent.cli files-allow "<folder>"' },
  github: { name: "GitHub", what: "Read-only context from repositories you allow.", how: "python -m arc_agent.cli github-add owner/repo" },
  desktop: { name: "Apps", what: "Opens and closes apps you allowlisted, after you confirm.", how: "python -m arc_agent.cli app-add <name> <path.exe>" },
};
const ok = (s: string) => ["ready", "connected"].includes(s);
const off = (s: string) => ["not-connected", "not-authorized", "…"].includes(s);

function useConnections() {
  const { status } = useArc();
  return [
    { key: "model", name: "Local model", what: "Qwen in LM Studio. Nothing leaves this PC.", how: "Load Qwen3.5 9B in LM Studio.", state: status?.model.state ?? "…", detail: status?.model.name },
    ...Object.entries(status?.connectors ?? {}).map(([k, v]) => ({ key: k, ...(CONNECTORS[k] ?? { name: k, what: "", how: "" }), state: v.state, detail: v.message })),
  ];
}

export function ConnectionsPanel() {
  const { setView, status } = useArc();
  const rows = useConnections();
  return (
    <Card title="Connections" action={<LinkButton onClick={() => setView("connections")}>Details <ArrowRight className="h-3 w-3" /></LinkButton>}>
      {!status ? (
        <Skeleton lines={4} />
      ) : (
        <ul className="conn-grid">
          {rows.map((r) => (
            <li key={r.key} className="conn-chip" title={`${r.name}: ${ok(r.state) ? "connected" : r.state}`}>
              <span className={cx("dot", ok(r.state) ? "dot-ok" : off(r.state) ? "dot-off" : "dot-bad")} />
              <span className="truncate">{r.name}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---- full pages ------------------------------------------------------------------------------------------------------

function Page({ title, sub, action, children }: { title: string; sub: string; action?: ReactNode; children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="mx-auto w-full max-w-[64rem]">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">{title}</h1>
          <p className="mt-1.5 max-w-2xl text-[0.88rem] leading-relaxed text-bone-400">{sub}</p>
        </div>
        {action}
      </header>
      <div className="mt-7">{children}</div>
    </motion.div>
  );
}

function ForgetButton({ m }: { m: Memory }) {
  const { forget } = useArc();
  const [sure, setSure] = useState(false);
  return sure ? (
    <span className="flex shrink-0 gap-1.5">
      <button type="button" className="btn btn-sm btn-danger focus-ring" onClick={() => void forget(m)}>
        Forget
      </button>
      <button type="button" className="btn btn-ghost btn-sm focus-ring" onClick={() => setSure(false)}>
        Keep
      </button>
    </span>
  ) : (
    <button type="button" className="btn btn-ghost btn-sm focus-ring shrink-0 opacity-0 transition group-hover:opacity-100 focus:opacity-100" onClick={() => setSure(true)}>
      Forget
    </button>
  );
}

export function MemoryPage() {
  const { memories, loaded } = useArc();
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const g: Record<string, Memory[]> = {};
    const s = q.trim().toLowerCase();
    for (const m of memories) if (!s || `${m.kind} ${m.text}`.toLowerCase().includes(s)) (g[m.kind] ||= []).push(m);
    return Object.entries(g).sort((a, b) => b[1].length - a[1].length);
  }, [memories, q]);
  return (
    <Page
      title="Memory"
      sub="Only what you approved, kept on this PC. ARC uses it to answer in context. Ask it to correct something, or forget it here."
      action={
        <div className="flex gap-2">
          <label className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bone-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search memory" aria-label="Search memory" className="field w-64 pl-9" />
          </label>
          <button type="button" className="btn btn-primary focus-ring" onClick={() => fill("Remember that ")}>
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
      }
    >
      {!loaded ? (
        <div className="card p-5"><Skeleton lines={5} /></div>
      ) : groups.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map(([kind, list]) => (
            <Card key={kind} title={kind[0].toUpperCase() + kind.slice(1)} meta={list.length}>
              <ul className="divide-y divide-white/[0.05]">
                {list.map((m) => (
                  <li key={m.id} className="group flex items-start gap-3 py-2.5">
                    <span className="min-w-0 flex-1 text-[0.88rem] leading-snug text-bone-100">
                      {m.text}
                      {!m.share && <span className="badge ml-2">Private</span>}
                    </span>
                    <ForgetButton m={m} />
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      ) : (
        <div className="card p-6">
          <Quiet>{q ? "Nothing matches that search." : "Nothing yet. Try: “Remember that I prefer deep work in the evening.”"}</Quiet>
        </div>
      )}
    </Page>
  );
}

export function ConnectionsPage() {
  const rows = useConnections();
  return (
    <Page title="Connections" sub="What ARC can reach right now. Keys stay encrypted on this PC, and changing them needs the command line.">
      <div className="grid gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <div key={r.key} className="card conn-card">
            <div className="flex items-center gap-2.5">
              <span className={cx("dot", ok(r.state) ? "dot-ok" : off(r.state) ? "dot-off" : "dot-bad")} />
              <p className="text-[0.95rem] font-semibold text-bone-50">{r.name}</p>
              <span className={cx("badge ml-auto", ok(r.state) ? "badge-ok" : off(r.state) ? "" : "badge-high")}>
                {ok(r.state) ? (r.detail && r.key === "model" ? r.detail : "Connected") : r.state.replaceAll("-", " ")}
              </span>
            </div>
            <p className="mt-2 text-[0.82rem] leading-relaxed text-bone-400">{r.what}</p>
            {!ok(r.state) && r.how && <code className="mt-2.5 block rounded-md bg-black/30 px-2.5 py-1.5 text-[0.74rem] text-bone-300">{r.how}</code>}
          </div>
        ))}
      </div>
    </Page>
  );
}

export function ActivityPage() {
  const { activity } = useArc();
  const days = useMemo(() => {
    const g: [string, Activity[]][] = [];
    for (const a of activity) {
      const d = new Date(a.at);
      const key = Number.isNaN(d.getTime()) ? "Earlier" : d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
      const last = g[g.length - 1];
      if (last && last[0] === key) last[1].push(a);
      else g.push([key, [a]]);
    }
    return g;
  }, [activity]);
  return (
    <Page title="Activity" sub="What ARC did, newest first: approved changes, refusals, failures it reported, and notifications. Never your words.">
      {days.length ? (
        <div className="grid max-w-3xl gap-4">
          {days.map(([day, list]) => (
            <Card key={day} title={day} meta={list.length}>
              <ul className="timeline">
                {list.map((a, i) => (
                  <ActivityRow key={i} a={a} />
                ))}
              </ul>
            </Card>
          ))}
        </div>
      ) : (
        <div className="card p-6">
          <Quiet>Nothing yet.</Quiet>
        </div>
      )}
    </Page>
  );
}
