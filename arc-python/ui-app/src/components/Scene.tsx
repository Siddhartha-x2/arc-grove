import { Check, ChevronDown, ImagePlus, Shuffle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ComponentType } from "react";
import type { ArtScene } from "../api";
import { useArc } from "../store";
import { SCENES, DEFAULT_SCENE, type SceneProps } from "./scenes";
import { ArtSceneView } from "./scenes/Art";
const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

type Entry = { id: string; name: string; short: string; note: string; swatch: string; group: "art" | "code" | "off"; Component: ComponentType<SceneProps> | null; art?: ArtScene };

function useEntries(): Entry[] {
  const { art } = useArc();
  const mine: Entry[] = art.map((a) => ({
    id: `art:${a.id}`, name: a.name, short: a.name.split(" ")[0], note: a.kind === "video" ? "Your video loop, brought to life" : "Your painting, brought to life",
    swatch: `linear-gradient(135deg, ${a.tone || "#e6a774"}, #131315)`, group: "art", Component: null, art: a,
  }));
  return [...mine, ...SCENES.map((s) => ({ ...s, group: (s.Component ? "code" : "off") as Entry["group"] }))];
}

function pick(entries: Entry[], id: string): Entry {
  return entries.find((e) => e.id === id) ?? entries.find((e) => e.id === DEFAULT_SCENE)!;
}

/** The chosen scene, cross-fading when you switch. */
export function Scene() {
  const { scene, phase, level } = useArc();
  const entries = useEntries();
  const info = pick(entries, scene);
  const C = info.Component;
  return (
    <AnimatePresence>
      {(C || info.art) && (
        <motion.div key={info.id} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }}>
          {info.art ? <ArtSceneView art={info.art} phase={phase} level={level} /> : C && <C phase={phase} level={level} />}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Swatch({ bg }: { bg: string }) {
  return <span className="h-7 w-10 shrink-0 rounded-[0.4rem] ring-1 ring-white/10" style={{ background: bg }} aria-hidden />;
}

/** A compact menu for choosing the scene; also cycles with the shuffle button. */
export function ScenePicker() {
  const { scene, setScene, artFolder, refresh } = useArc();
  const entries = useEntries();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const current = pick(entries, scene);
  useEffect(() => {
    if (!open) return;
    void refresh(); // pick up art added to the folder since the window opened
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", esc);
    };
  }, [open, refresh]);
  const cycle = entries.filter((s) => s.group !== "off");
  const next = () => {
    const i = cycle.findIndex((s) => s.id === current.id);
    setScene(cycle[(i + 1) % cycle.length].id);
  };
  const row = (s: Entry) => (
    <button
      key={s.id}
      type="button"
      role="menuitemradio"
      aria-checked={s.id === current.id}
      onClick={() => {
        setScene(s.id);
        setOpen(false);
      }}
      className="focus-ring flex w-full items-center gap-3 rounded-[0.55rem] px-2.5 py-2 text-left transition hover:bg-white/[0.05]"
    >
      <Swatch bg={s.swatch} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.84rem] font-semibold text-bone-50">{s.name}</span>
        <span className="block truncate text-[0.72rem] text-bone-400">{s.note}</span>
      </span>
      {s.id === current.id && <Check className="h-4 w-4 text-[var(--accent)]" />}
    </button>
  );
  const mine = entries.filter((e) => e.group === "art");
  return (
    <div ref={box} className="relative flex items-center gap-1">
      <button type="button" className="icon-btn focus-ring h-8 w-8" aria-label="Next scene" title="Next scene" onClick={next}>
        <Shuffle className="h-3.5 w-3.5" />
      </button>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="btn btn-ghost btn-sm focus-ring max-w-[16rem]" title="Choose the scene">
        <span className="truncate">{current.name}</span>
        <ChevronDown className={cx("h-3.5 w-3.5 shrink-0 transition", open && "rotate-180")} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label="Scenes"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.12 }}
            className="panel absolute right-0 top-10 z-30 max-h-[min(32rem,72vh)] w-80 overflow-y-auto p-1.5 shadow-2xl shadow-black/60"
          >
            <p className="label px-2.5 pb-1 pt-1.5">Your art</p>
            {mine.length ? (
              mine.map(row)
            ) : (
              <div className="flex gap-3 rounded-[0.55rem] px-2.5 py-2">
                <ImagePlus className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" strokeWidth={1.6} />
                <p className="text-[0.74rem] leading-relaxed text-bone-300">
                  Drop paintings (.jpg, .png, .webp) or video loops (.mp4, .webm) into
                  <span className="mt-1 block break-all font-mono text-[0.7rem] text-bone-100">{artFolder || "the scenes folder in ARC's data"}</span>
                  and they appear here with living effects.
                </p>
              </div>
            )}
            <p className="label px-2.5 pb-1 pt-3">Animated</p>
            {entries.filter((e) => e.group === "code").map(row)}
            <div className="divider my-1" />
            {entries.filter((e) => e.group === "off").map(row)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The same choice as a row of options, for the Preferences menu. */
export function SceneOptions() {
  const { scene, setScene } = useArc();
  const entries = useEntries();
  const current = pick(entries, scene);
  return (
    <div className="mt-2 grid max-h-44 grid-cols-3 gap-1.5 overflow-y-auto" role="radiogroup" aria-label="Scene">
      {entries.map((s) => (
        <button key={s.id} type="button" role="radio" aria-checked={s.id === current.id} onClick={() => setScene(s.id)} title={s.name}
          className={cx("btn btn-sm focus-ring h-auto flex-col gap-1 px-1 py-1.5", s.id === current.id && "border-[var(--accent)] text-[var(--accent-soft)]")}>
          <span className="h-5 w-full rounded-[0.3rem]" style={{ background: s.swatch }} aria-hidden />
          <span className="w-full truncate text-[0.68rem]">{s.short}</span>
        </button>
      ))}
    </div>
  );
}
