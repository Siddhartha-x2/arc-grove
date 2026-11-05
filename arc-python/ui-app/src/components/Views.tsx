import { CalendarDays, Code2, Cpu, Folder, Leaf, Monitor, Search, Sparkles, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Memory, Prefs, Skill } from "../api";
import { useArc } from "../store";
import { ProposalCard } from "./ProposalCard";
import { cx, Empty, PageHeader, Panel, StatusDot, Switch } from "./ui";

function Page({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ y: 8 }} animate={{ y: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="h-full overflow-y-auto px-6 pb-16 pt-12 sm:px-12 lg:px-16">
      {children}
    </motion.div>
  );
}

export function MemoryView() {
  const { call, toast } = useArc();
  const [items, setItems] = useState<Memory[] | null>(null);
  const [q, setQ] = useState("");
  const [armed, setArmed] = useState<string | null>(null);
  const load = () => call<{ records: Memory[] }>("GET", "/v1/memory").then((r) => setItems(r.records)).catch(() => {});
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = (items || []).filter((m) => !q || m.text.toLowerCase().includes(q.toLowerCase()) || m.kind.includes(q.toLowerCase())).slice().reverse();
  const forget = async (id: string) => {
    if (armed !== id) {
      setArmed(id);
      setTimeout(() => setArmed((a) => (a === id ? null : a)), 3000);
      return;
    }
    await call("DELETE", `/v1/memory/${id}`, {});
    toast("Forgotten.");
    void load();
  };
  return (
    <Page>
      <PageHeader title="Memory" sub="What ARC remembers about you — only things you approved. Private memories never reach the model." />
      <div className="mb-6 flex max-w-3xl items-center gap-3">
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sand-500" />
          <input className="field w-full pl-10" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search memories" aria-label="Search memories" />
        </label>
        <span className="rounded-full bg-white/[0.05] px-3 py-1 text-[12.5px] text-sand-400">{items?.length ?? 0}</span>
      </div>
      {items && !shown.length ? (
        <Empty>{items.length ? "No memory matches." : "ARC doesn't remember anything yet. Tell ARC “remember that …” and approve it."}</Empty>
      ) : (
        <div className="grid max-w-6xl grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-4">
          {shown.map((m) => (
            <motion.div layout key={m.id} className="panel flex flex-col gap-3 p-5">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-gold-300">
                {m.kind}
                {!m.share && <span className="text-sand-500">· private</span>}
              </div>
              <p className="flex-1 text-[15px] leading-relaxed text-sand-100">{m.text}</p>
              <div className="flex items-center justify-between text-[12px] text-sand-500">
                <span>{m.updated_at.slice(0, 10)}</span>
                <button type="button" onClick={() => forget(m.id)} className={cx("inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition", armed === m.id ? "bg-rose-400/15 text-rose-300" : "text-sand-400 hover:bg-white/5 hover:text-rose-300")}>
                  <Trash2 className="h-3.5 w-3.5" /> {armed === m.id ? "Sure?" : "Forget"}
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </Page>
  );
}

export function ActionsView() {
  const { status, decisions } = useArc();
  const pending = status?.pending || [];
  const recent = Object.entries(decisions).sort((a, b) => b[1].at - a[1].at).slice(0, 20);
  return (
    <Page>
      <PageHeader title="Actions" sub="Changes ARC proposed. Nothing happens until you approve, and applied changes can be undone." />
      <h3 className="mb-3 text-[12px] font-semibold uppercase tracking-[0.18em] text-gold-300">Waiting for you</h3>
      <div className="max-w-3xl space-y-3">{pending.length ? pending.map((p) => <ProposalCard key={p.id} p={p} decision={decisions[p.id]} />) : <Empty>Nothing needs your approval.</Empty>}</div>
      <h3 className="mb-3 mt-10 text-[12px] font-semibold uppercase tracking-[0.18em] text-gold-300">Recent</h3>
      <div className="max-w-3xl space-y-3">
        {recent.length ? recent.map(([id, d]) => <ProposalCard key={id} p={{ id, tool: "", summary: d.summary || d.reply }} decision={d} />) : <Empty>Approved and rejected changes from this session appear here.</Empty>}
      </div>
    </Page>
  );
}

const INTEGRATIONS = [
  { key: "grove", name: "Grove", icon: Leaf, desc: "Tasks, Grove Clock and focus, through Grove's connector API with a scoped key." },
  { key: "google-calendar", name: "Google Calendar", icon: CalendarDays, desc: "Read-only events. Sign-in stays off until you approve it." },
  { key: "github", name: "GitHub", icon: Code2, desc: "Recent commits and pull requests in repositories you list." },
  { key: "files", name: "Files", icon: Folder, desc: "Small text files in folders you share, read-only." },
  { key: "desktop", name: "Local System", icon: Monitor, desc: "Opens apps from an allowlist, only after you confirm." },
];

export function IntegrationsView() {
  const { status } = useArc();
  return (
    <Page>
      <PageHeader title="Integrations" sub="Apps ARC can reach, each with its own permission. ARC keeps working when any of them is offline." />
      <div className="grid max-w-6xl grid-cols-[repeat(auto-fill,minmax(330px,1fr))] gap-4">
        <Panel className="flex gap-4 p-5">
          <Cpu className="mt-0.5 h-6 w-6 shrink-0 text-gold-300" strokeWidth={1.5} />
          <div className="min-w-0 flex-1">
            <div className="text-[15.5px] font-semibold text-sand-50">{status?.model.name || "Local model"}</div>
            <p className="mt-1 text-[13.5px] leading-relaxed text-sand-400">Qwen through LM Studio on this PC. Nothing you say leaves your laptop.</p>
          </div>
          <StatusDot state={status?.model.state || "offline"} />
        </Panel>
        {INTEGRATIONS.map(({ key, name, icon: Icon, desc }) => {
          const c = status?.connectors[key] || { state: "not-connected" };
          return (
            <Panel key={key} className="flex gap-4 p-5">
              <Icon className="mt-0.5 h-6 w-6 shrink-0 text-gold-300" strokeWidth={1.5} />
              <div className="min-w-0 flex-1">
                <div className="text-[15.5px] font-semibold text-sand-50">{name}</div>
                <p className="mt-1 text-[13.5px] leading-relaxed text-sand-400">{c.message || desc}</p>
              </div>
              <StatusDot state={c.state} />
            </Panel>
          );
        })}
      </div>
      <p className="mt-6 text-[13px] text-sand-500">Keys, folders and repositories are managed from the ARC command line — never from this window.</p>
    </Page>
  );
}

const SKILL_ICON: Record<string, typeof Leaf> = { arc: Sparkles, grove: Leaf, "google-calendar": CalendarDays, github: Code2, files: Folder, desktop: Monitor };
const SKILL_GROUP: Record<string, string> = { arc: "ARC", grove: "Grove", "google-calendar": "Calendar", github: "GitHub", files: "Files", desktop: "Apps" };

export function SkillsView() {
  const { call } = useArc();
  const [skills, setSkills] = useState<Skill[]>([]);
  useEffect(() => void call<{ skills: Skill[] }>("GET", "/v1/skills").then((r) => setSkills(r.skills)).catch(() => {}), [call]);
  return (
    <Page>
      <PageHeader title="Skills" sub="Everything ARC can do. “Asks first” skills only propose a change for your approval." />
      <div className="grid max-w-6xl grid-cols-[repeat(auto-fill,minmax(330px,1fr))] gap-4">
        {skills.map((s) => {
          const Icon = SKILL_ICON[s.connector] || Sparkles;
          const nice = s.name.split(".").pop()!.replace(/_/g, " ");
          return (
            <Panel key={s.name} className="flex gap-4 p-5">
              <Icon className="mt-0.5 h-6 w-6 shrink-0 text-gold-300" strokeWidth={1.5} />
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-sand-50">
                  <span className="text-sand-400">{SKILL_GROUP[s.connector] || s.connector} · </span>
                  {nice[0].toUpperCase() + nice.slice(1)}
                </div>
                <p className="mt-1 text-[13.5px] leading-relaxed text-sand-400">{s.description}</p>
              </div>
              <span className={cx("h-fit shrink-0 rounded-full px-2.5 py-0.5 text-[12px]", s.effect === "confirm" ? "bg-gold-400/12 text-gold-200" : "bg-white/[0.05] text-sand-400")}>
                {s.effect === "confirm" ? "Asks first" : "Reads"}
              </span>
            </Panel>
          );
        })}
      </div>
    </Page>
  );
}

const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fromTime = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-4 py-1.5 text-[14px]">
      <span className="text-sand-300">{label}</span>
      {children}
    </label>
  );
}

export function SettingsView() {
  const { call, toast, refresh, speak, setSpeak, voice, setVoice, rate, setRate, say, overview, ambientAfter, setAmbientAfter, setAmbient } = useArc();
  const [p, setP] = useState<Prefs | null>(null);
  const [voices, setVoices] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    call<Prefs>("GET", "/v1/settings").then(setP).catch(() => {});
    call<{ voices: string[] }>("GET", "/v1/voice/voices").then((r) => setVoices(r.voices)).catch(() => {});
  }, [call]);
  const save = async (e: FormEvent, which: string, changes: Partial<Prefs>) => {
    e.preventDefault();
    try {
      setP(await call<Prefs>("POST", "/v1/settings", changes));
      setSaved(which);
      setTimeout(() => setSaved(null), 1800);
      void refresh();
    } catch (err) {
      toast((err as Error).message, true);
    }
  };
  if (!p) return <Page><PageHeader title="Settings" sub="Stored only on this PC." /></Page>;
  const card = "panel flex flex-col gap-1 p-6";
  const h = "mb-3 text-[16px] font-semibold text-sand-50";
  return (
    <Page>
      <PageHeader title="Settings" sub="Stored only on this PC." />
      <div className="grid max-w-6xl grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-4">
        <form className={card} onSubmit={(e) => save(e, "you", { display_name: p.display_name.trim(), time_zone: p.time_zone.trim() })}>
          <h3 className={h}>You</h3>
          <Row label="Your name"><input className="field w-48" maxLength={40} value={p.display_name} onChange={(e) => setP({ ...p, display_name: e.target.value })} placeholder="How ARC greets you" /></Row>
          <Row label="Time zone"><input className="field w-48" spellCheck={false} value={p.time_zone} onChange={(e) => setP({ ...p, time_zone: e.target.value })} /></Row>
          <div className="mt-3 flex items-center gap-3"><button className="btn-gold">Save</button>{saved === "you" && <span className="text-[12.5px] text-mint-400">Saved</span>}</div>
        </form>
        <div className={card}>
          <h3 className={h}>Voice</h3>
          <Row label="Speak replies"><Switch checked={speak} onChange={setSpeak} label="Speak replies" /></Row>
          <Row label="Voice">
            <select className="field w-48" value={voice} onChange={(e) => setVoice(e.target.value)}>
              <option value="">Default voice</option>
              {voices.map((v) => <option key={v} value={v}>{v.replace(/^Microsoft /, "").replace(/ Desktop$/, "")}</option>)}
            </select>
          </Row>
          <Row label="Speed">
            <span className="flex items-center gap-3"><input type="range" min={-5} max={5} value={rate} onChange={(e) => setRate(Number(e.target.value))} className="w-36 accent-gold-400" /><output className="w-5 text-right text-[12px] text-sand-400">{rate}</output></span>
          </Row>
          <div className="mt-3"><button type="button" className="btn-ghost" onClick={() => say(`Hi${overview?.name ? " " + overview.name : ""}, I'm ARC. This is how I sound.`)}>Test voice</button></div>
        </div>
        <form className={card} onSubmit={(e) => save(e, "day", { day_start: p.day_start, day_end: p.day_end, focus_minutes: p.focus_minutes, briefing_time: p.briefing_time })}>
          <h3 className={h}>Your day</h3>
          <Row label="Day starts"><input type="time" className="field w-48" value={toTime(p.day_start)} onChange={(e) => setP({ ...p, day_start: fromTime(e.target.value) })} /></Row>
          <Row label="Day ends"><input type="time" className="field w-48" value={toTime(Math.min(p.day_end, 1439))} onChange={(e) => setP({ ...p, day_end: fromTime(e.target.value) })} /></Row>
          <Row label="Focus length (min)"><input type="number" min={15} max={120} step={5} className="field w-48" value={p.focus_minutes} onChange={(e) => setP({ ...p, focus_minutes: Number(e.target.value) })} /></Row>
          <Row label="Daily briefing"><Switch checked={p.briefing_time !== null} onChange={(v) => setP({ ...p, briefing_time: v ? 480 : null })} label="Daily briefing" /></Row>
          {p.briefing_time !== null && <Row label="Briefing time"><input type="time" className="field w-48" value={toTime(p.briefing_time)} onChange={(e) => setP({ ...p, briefing_time: fromTime(e.target.value) })} /></Row>}
          <div className="mt-3 flex items-center gap-3"><button className="btn-gold">Save</button>{saved === "day" && <span className="text-[12.5px] text-mint-400">Saved</span>}</div>
        </form>
        <div className={card}>
          <h3 className={h}>Ambient mode</h3>
          <p className="mb-2 text-[13px] leading-relaxed text-sand-400">When you leave ARC alone, the window becomes a calm desk display: a big clock, your day as a ring, and what's now and next. Any key wakes it.</p>
          <Row label="Start after">
            <select className="field w-48" value={ambientAfter} onChange={(e) => setAmbientAfter(Number(e.target.value))}>
              <option value={0}>Never</option>
              {[1, 2, 5, 10, 30].map((m) => <option key={m} value={m}>{m} minute{m === 1 ? "" : "s"} idle</option>)}
            </select>
          </Row>
          <div className="mt-3"><button type="button" className="btn-ghost" onClick={() => setAmbient(true)}>Try it now</button></div>
        </div>
        <div className={card}>
          <h3 className={h}>Shortcuts</h3>
          <ul className="space-y-2.5 text-[13.5px] text-sand-300">
            {[["Space", "tap to talk, or hold and release"], ["Ctrl K or /", "commands: ask, jump, act"], ["Y / N", "approve or reject the waiting change"], ["U", "undo the change you just approved"], ["Esc", "stop speaking / cancel"], ["Ctrl Alt A", "talk to ARC from any app (tray)"]].map(([k, v]) => (
              <li key={k} className="flex items-center gap-3"><kbd className="rounded-md border border-b-2 border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11.5px] font-semibold text-sand-100">{k}</kbd>{v}</li>
            ))}
          </ul>
        </div>
      </div>
    </Page>
  );
}
