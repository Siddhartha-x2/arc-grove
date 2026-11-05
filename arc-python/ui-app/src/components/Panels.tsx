import { ArrowRight, Bell, Check, ChevronRight, Plus, Search } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { Activity, Memory, Reminder, TaskRow } from "../api";
import { useArc } from "../store";
import { clockText, fill, ProposalCard } from "./Home";
import { cx } from "./Shell";

function Panel({ id, title, meta, action, children, className }: { id?: string; title: string; meta?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={cx("panel scroll-mt-4", className)}>
      <div className="panel-head">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="panel-title">{title}</h2>
          {meta && <span className="panel-meta truncate">{meta}</span>}
        </div>
        {action}
      </div>
      <div className="panel-body">{children}</div>
    </section>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="py-1 text-[0.82rem] leading-relaxed text-bone-400">{children}</p>;

function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="focus-ring inline-flex items-center gap-1 rounded text-[0.76rem] font-semibold text-[var(--accent)] hover:text-[var(--accent-soft)]">
      {children}
    </button>
  );
}

// ---- Approvals -----------------------------------------------------------------------------------------------------

export function ApprovalsPanel() {
  const { pending } = useArc();
  if (!pending.length) return null;
  return (
    <Panel id="approvals" title="Needs your approval" meta={`${pending.length} waiting`} className="border-[color-mix(in_oklab,var(--accent)_30%,transparent)]">
      <div className="space-y-2.5">
        {pending.slice(0, 4).map((p) => (
          <ProposalCard key={p.id} p={p} compact />
        ))}
      </div>
    </Panel>
  );
}

// ---- Schedule (the Grove Clock) ----------------------------------------------------------------------------------

export function SchedulePanel() {
  const { overview: o, status, loaded } = useArc();
  const connected = status?.connectors.grove?.state === "connected";
  const blocks = o?.blocks ?? [];
  const now = o?.minute ?? 0;
  // The strip spans the part of the day that matters: your blocks and now, with an hour either side.
  const lo = Math.min(now, ...blocks.map((b) => b.start));
  const hi = Math.max(now, ...blocks.map((b) => b.end));
  let start = Math.max(0, Math.floor((lo - 60) / 60) * 60);
  let end = Math.min(1440, Math.ceil((hi + 60) / 60) * 60);
  if (end - start < 360) [start, end] = [Math.max(0, Math.min(start, end - 360)), Math.min(1440, Math.max(end, start + 360))];
  const pct = (m: number) => `${Math.max(0, Math.min(100, ((m - start) / (end - start)) * 100))}%`;
  const left = blocks.filter((b) => b.end > now).length;
  return (
    <Panel id="schedule" title="Today's schedule" meta={connected && o?.sources?.schedule !== "unavailable" ? (blocks.length ? `${left} of ${blocks.length} left` : "Grove Clock") : undefined}>
      {!loaded ? (
        <Quiet>Loading…</Quiet>
      ) : !connected ? (
        <Quiet>Connect Grove to see your Clock here.</Quiet>
      ) : o?.sources?.schedule === "unavailable" ? (
        <Quiet>Your Clock couldn't be read just now. Try refreshing.</Quiet>
      ) : (
        <>
          <div className="relative mb-1 mt-1 h-2 rounded-full bg-noir-800" aria-hidden>
            {blocks.map((b, i) => (
              <span key={i} className={cx("absolute top-0 h-2 rounded-full", b.end <= now ? "bg-bone-500/50" : b.task ? "bg-[var(--accent)]" : "bg-bone-200/70")} style={{ left: pct(b.start), width: `calc(${pct(b.end)} - ${pct(b.start)})` }} />
            ))}
            <span className="absolute -top-1 h-4 w-[2px] rounded bg-signal" style={{ left: pct(now) }} title={`Now ${clockText(now)}`} />
          </div>
          <div className="mb-2 flex justify-between text-[0.66rem] text-bone-500 num">
            <span>{clockText(start)}</span>
            <span>{end >= 1440 ? "24:00" : clockText(end)}</span>
          </div>
          {blocks.length ? (
            <ul>
              {blocks.map((b, i) => {
                const past = b.end <= now;
                const current = b.start <= now && now < b.end;
                return (
                  <li key={i} className={cx("row group", past && "opacity-45")}>
                    <span className={cx("w-[5.6rem] shrink-0 text-[0.76rem] num", current ? "text-[var(--accent-soft)]" : "text-bone-400")}>
                      {clockText(b.start)}–{clockText(b.end)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[0.86rem] text-bone-100" title={b.title}>
                      {b.title}
                    </span>
                    {current ? <span className="badge badge-medium">Now</span> : b.task ? <span className="badge">Task</span> : null}
                    {!past && (
                      <button type="button" aria-label={`Move ${b.title}`} title="Move on your Clock" onClick={() => fill(`Move ${b.title} on my Clock to `)} className="icon-btn focus-ring h-7 w-7 opacity-0 group-hover:opacity-100 focus:opacity-100">
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Quiet>Nothing on your Clock today.</Quiet>
          )}
        </>
      )}
    </Panel>
  );
}

// ---- Tasks -----------------------------------------------------------------------------------------------------------

function dueText(t: TaskRow, today: string) {
  if (!t.due) return "No date";
  if (t.due === today) return "Today";
  const d = new Date(`${t.due}T00:00:00`);
  const days = Math.round((d.getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000);
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days < 0) return `${-days} days late`;
  if (days < 7) return d.toLocaleDateString("en-GB", { weekday: "long" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function TaskItem({ t, today }: { t: TaskRow; today: string }) {
  const { send, busy } = useArc();
  return (
    <li className="row group">
      <button
        type="button"
        disabled={busy}
        aria-label={`Complete ${t.title}`}
        title="Complete (asks for approval)"
        onClick={() => void send(`Complete my task "${t.title}"`)}
        className="focus-ring grid h-[1.15rem] w-[1.15rem] shrink-0 place-items-center rounded-[0.35rem] border border-bone-500 text-transparent transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
      >
        <Check className="h-3 w-3" strokeWidth={3} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.86rem] text-bone-50" title={t.title}>
          {t.title}
        </p>
        <p className="mt-0.5 truncate text-[0.72rem] text-bone-400">
          <span className={cx(t.overdue && "text-signal")}>{dueText(t, today)}</span>
          {t.subject ? ` · ${t.subject}` : ""}
        </p>
      </div>
      {t.priority === "high" ? <span className="badge badge-high">High</span> : t.priority === "medium" ? <span className="badge badge-medium">Medium</span> : <span className="badge">Low</span>}
      <button type="button" title="Move to another day" aria-label={`Move ${t.title}`} onClick={() => fill(`Move my task "${t.title}" to `)} className="icon-btn focus-ring h-7 w-7 opacity-0 group-hover:opacity-100 focus:opacity-100">
        <ChevronRight className="h-4 w-4" />
      </button>
    </li>
  );
}

export function TasksPanel() {
  const { overview: o, status, loaded } = useArc();
  const connected = status?.connectors.grove?.state === "connected";
  const due = o?.due ?? [];
  const later = o?.later ?? [];
  const today = o?.date ?? "";
  return (
    <Panel
      id="tasks"
      title="Tasks"
      meta={connected && o?.sources?.tasks === "ready" ? `${due.length} due` : undefined}
      action={
        connected ? (
          <LinkButton onClick={() => fill("Add a task called ")}>
            <Plus className="h-3.5 w-3.5" /> Add
          </LinkButton>
        ) : undefined
      }
    >
      {!loaded ? (
        <Quiet>Loading…</Quiet>
      ) : !connected ? (
        <Quiet>Connect Grove to bring your tasks here. Conversation, memory and reminders work without it.</Quiet>
      ) : o?.sources?.tasks === "unavailable" ? (
        <Quiet>Your tasks couldn't be read just now. Try refreshing.</Quiet>
      ) : (
        <>
          {due.length ? (
            <ul>
              {due.map((t) => (
                <TaskItem key={t.title + t.due} t={t} today={today} />
              ))}
            </ul>
          ) : (
            <Quiet>Nothing due today or overdue.</Quiet>
          )}
          {later.length > 0 && (
            <>
              <p className="label mb-0.5 mt-3">Coming up</p>
              <ul>
                {later.map((t) => (
                  <TaskItem key={t.title + t.due} t={t} today={today} />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Panel>
  );
}

// ---- Reminders -----------------------------------------------------------------------------------------------------

function whenText(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const mins = Math.round((d.getTime() - Date.now()) / 60000);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (mins < 1) return "Now";
  if (mins < 60) return `In ${mins} min · ${time}`;
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? `Today · ${time}` : `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${time}`;
}

export function RemindersPanel() {
  const { reminders } = useArc();
  return (
    <Panel
      title="Reminders"
      meta={reminders.length ? `${reminders.length} set` : undefined}
      action={
        <LinkButton onClick={() => fill("Remind me to ")}>
          <Plus className="h-3.5 w-3.5" /> New
        </LinkButton>
      }
    >
      {reminders.length ? (
        <ul>
          {reminders.slice(0, 6).map((r: Reminder) => (
            <li key={r.id} className="row group">
              <Bell className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.8} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[0.86rem] text-bone-50" title={r.text}>
                  {r.kind === "focus" ? "Focus session ends" : r.text}
                </p>
                <p className="mt-0.5 text-[0.72rem] text-bone-400 num">{whenText(r.at)}</p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm focus-ring opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => fill(`Cancel my reminder ${r.text}`)}>
                Cancel
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet>No reminders set. Try “remind me to stretch in 45 minutes”.</Quiet>
      )}
    </Panel>
  );
}

// ---- Memory and activity previews ----------------------------------------------------------------------------------

export function MemoryPanel() {
  const { memories, setView } = useArc();
  const recent = [...memories].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 4);
  return (
    <Panel title="Memory" meta={`${memories.length} kept on this PC`} action={memories.length ? <LinkButton onClick={() => setView("memory")}>Open <ArrowRight className="h-3 w-3" /></LinkButton> : undefined}>
      {recent.length ? (
        <ul>
          {recent.map((m) => (
            <li key={m.id} className="row">
              <span className="badge w-[5.4rem] shrink-0 justify-center capitalize">{m.kind}</span>
              <span className="min-w-0 flex-1 truncate text-[0.84rem] text-bone-100" title={m.text}>
                {m.text}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet>ARC keeps only what you approve. Try “remember that I do deep work in the evening”.</Quiet>
      )}
    </Panel>
  );
}

function timeOf(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function ActivityRow({ a }: { a: Activity }) {
  return (
    <li className="row">
      <span className={cx("dot", a.tone === "bad" ? "dot-bad" : a.tone === "muted" ? "dot-off" : "dot-ok")} />
      <span className={cx("min-w-0 flex-1 truncate text-[0.84rem]", a.tone === "bad" ? "text-signal" : a.tone === "muted" ? "text-bone-300" : "text-bone-100")} title={a.label}>
        {a.label}
      </span>
      <span className="shrink-0 text-[0.72rem] text-bone-400 num">{timeOf(a.at)}</span>
    </li>
  );
}

export function ActivityPanel() {
  const { activity, setView } = useArc();
  return (
    <Panel title="Recent activity" action={activity.length > 4 ? <LinkButton onClick={() => setView("activity")}>All <ArrowRight className="h-3 w-3" /></LinkButton> : undefined}>
      {activity.length ? (
        <ul>
          {activity.slice(0, 4).map((a, i) => (
            <ActivityRow key={i} a={a} />
          ))}
        </ul>
      ) : (
        <Quiet>Changes you approve, reminders and notices show up here.</Quiet>
      )}
    </Panel>
  );
}

// ---- Full pages -------------------------------------------------------------------------------------------------------

function Page({ title, sub, action, children }: { title: string; sub: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[72rem]">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="serif text-[2.4rem] leading-[1.05] text-bone-50">{title}</h1>
          <p className="mt-1.5 max-w-2xl text-[0.86rem] leading-relaxed text-bone-400">{sub}</p>
        </div>
        {action}
      </header>
      <div className="mt-6">{children}</div>
    </div>
  );
}

function ForgetButton({ m }: { m: Memory }) {
  const { forget } = useArc();
  const [sure, setSure] = useState(false);
  return sure ? (
    <span className="flex shrink-0 gap-1.5">
      <button type="button" className="btn btn-sm focus-ring border-signal/50 text-signal" onClick={() => void forget(m)}>
        Forget
      </button>
      <button type="button" className="btn btn-ghost btn-sm focus-ring" onClick={() => setSure(false)}>
        Keep
      </button>
    </span>
  ) : (
    <button type="button" className="btn btn-ghost btn-sm focus-ring shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => setSure(true)}>
      Forget
    </button>
  );
}

export function MemoryPage() {
  const { memories } = useArc();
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
      sub="Only what you approved, stored on this PC. Ask ARC to correct something, or forget it here."
      action={
        <div className="flex gap-2">
          <label className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-bone-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search memory" aria-label="Search memory" className="field w-60 pl-8" />
          </label>
          <button type="button" className="btn btn-primary focus-ring" onClick={() => fill("Remember that ")}>
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
      }
    >
      {groups.length ? (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {groups.map(([kind, list]) => (
            <Panel key={kind} title={kind[0].toUpperCase() + kind.slice(1)} meta={String(list.length)}>
              <ul>
                {list.map((m) => (
                  <li key={m.id} className="row group items-start">
                    <span className="min-w-0 flex-1 text-[0.88rem] leading-snug text-bone-100">
                      {m.text}
                      {!m.share && <span className="badge ml-2">Private</span>}
                    </span>
                    <ForgetButton m={m} />
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
      ) : (
        <div className="panel p-6">
          <Quiet>{q ? "Nothing matches that search." : "Nothing yet. Try: “Remember that I prefer deep work in the evening.”"}</Quiet>
        </div>
      )}
    </Page>
  );
}

const CONNECTORS: Record<string, { name: string; what: string; how: string }> = {
  grove: { name: "Grove", what: "Tasks, your Clock and focus history. Every change needs your approval.", how: "Start Grove, or connect it: python -m arc_agent.cli connect-grove <url>" },
  "google-calendar": { name: "Google Calendar", what: "Read-only view of your calendar.", how: "Sign-in stays off until you approve it." },
  files: { name: "Shared folders", what: "Reads only folders you shared with ARC.", how: 'python -m arc_agent.cli files-allow "<folder>"' },
  github: { name: "GitHub", what: "Read-only context from repositories you allow.", how: "python -m arc_agent.cli github-add owner/repo" },
  desktop: { name: "Apps on this PC", what: "Opens only apps you allowlisted, after you confirm.", how: "python -m arc_agent.cli app-add <name> <path.exe>" },
};

export function ConnectionsPage() {
  const { status } = useArc();
  const rows = [
    { key: "model", name: "Local model", what: "Qwen in LM Studio. Nothing leaves this PC.", how: "Load Qwen3.5 9B in LM Studio.", state: status?.model.state ?? "…", detail: status?.model.name },
    ...Object.entries(status?.connectors ?? {}).map(([k, v]) => ({ key: k, ...(CONNECTORS[k] ?? { name: k, what: "", how: "" }), state: v.state, detail: v.message })),
  ];
  const ok = (s: string) => ["ready", "connected"].includes(s);
  const off = (s: string) => ["not-connected", "not-authorized", "…"].includes(s);
  return (
    <Page title="Connections" sub="What ARC can reach right now. Keys stay encrypted on this PC, and changing them needs the command line.">
      <div className="panel divide-y divide-white/[0.05]">
        {rows.map((r) => (
          <div key={r.key} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-4">
            <div className="min-w-[16rem] flex-1">
              <p className="text-[0.92rem] font-semibold text-bone-50">{r.name}</p>
              <p className="mt-0.5 text-[0.8rem] text-bone-400">{r.what}</p>
              {!ok(r.state) && r.how && <code className="mt-1.5 block text-[0.74rem] text-bone-300">{r.how}</code>}
            </div>
            <span className={cx("badge h-6 px-2.5", ok(r.state) ? "badge-ok" : off(r.state) ? "" : "badge-high")}>
              <span className={cx("dot", ok(r.state) ? "dot-ok" : off(r.state) ? "dot-off" : "dot-bad")} />
              {ok(r.state) ? (r.detail && r.key === "model" ? r.detail : "Connected") : r.state.replaceAll("-", " ")}
            </span>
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
            <Panel key={day} title={day} meta={`${list.length}`}>
              <ul>
                {list.map((a, i) => (
                  <ActivityRow key={i} a={a} />
                ))}
              </ul>
            </Panel>
          ))}
        </div>
      ) : (
        <div className="panel p-6">
          <Quiet>Nothing yet.</Quiet>
        </div>
      )}
    </Page>
  );
}
