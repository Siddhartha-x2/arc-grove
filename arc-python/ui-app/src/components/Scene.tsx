import { Check, ChevronDown, Shuffle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useArc } from "../store";
import { SCENES, sceneById } from "./scenes";
const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

/** The chosen scene, cross-fading when you switch. */
export function Scene() {
  const { scene, phase, level } = useArc();
  const info = sceneById(scene);
  const C = info.Component;
  return (
    <AnimatePresence>
      {C && (
        <motion.div key={info.id} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }}>
          <C phase={phase} level={level} />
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
  const { scene, setScene } = useArc();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const current = sceneById(scene);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", esc);
    };
  }, [open]);
  const animated = SCENES.filter((s) => s.Component);
  const next = () => {
    const i = animated.findIndex((s) => s.id === current.id);
    setScene(animated[(i + 1) % animated.length].id);
  };
  return (
    <div ref={box} className="relative flex items-center gap-1">
      <button type="button" className="icon-btn focus-ring h-8 w-8" aria-label="Next scene" title="Next scene" onClick={next}>
        <Shuffle className="h-3.5 w-3.5" />
      </button>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="btn btn-ghost btn-sm focus-ring" title="Choose the scene">
        {current.name}
        <ChevronDown className={cx("h-3.5 w-3.5 transition", open && "rotate-180")} />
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
            className="panel absolute right-0 top-10 z-30 max-h-[min(30rem,70vh)] w-72 overflow-y-auto p-1.5 shadow-2xl shadow-black/60"
          >
            {SCENES.map((s) => (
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
                  <span className="block text-[0.84rem] font-semibold text-bone-50">{s.name}</span>
                  <span className="block truncate text-[0.72rem] text-bone-400">{s.note}</span>
                </span>
                {s.id === current.id && <Check className="h-4 w-4 text-[var(--accent)]" />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The same choice as a row of options, for the Preferences menu. */
export function SceneOptions() {
  const { scene, setScene } = useArc();
  const current = sceneById(scene);
  return (
    <div className="mt-2 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Scene">
      {SCENES.map((s) => (
        <button key={s.id} type="button" role="radio" aria-checked={s.id === current.id} onClick={() => setScene(s.id)} title={s.note}
          className={cx("btn btn-sm focus-ring h-auto flex-col gap-1 px-1 py-1.5", s.id === current.id && "border-[var(--accent)] text-[var(--accent-soft)]")}>
          <span className="h-5 w-full rounded-[0.3rem]" style={{ background: s.swatch }} aria-hidden />
          <span className="w-full truncate text-[0.68rem]">{s.short}</span>
        </button>
      ))}
    </div>
  );
}
