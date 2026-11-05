import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { signIn } from "./api";
import { Ambient } from "./components/Ambient";
import { UndoBar } from "./components/Dock";
import { Home } from "./components/Home";
import { Palette } from "./components/Palette";
import { Corner, MobileNav, Rail, Sidebar } from "./components/Shell";
import { Mark } from "./components/ui";
import { ActionsView, IntegrationsView, MemoryView, SettingsView, SkillsView } from "./components/Views";
import { ArcProvider, useArc } from "./store";

function Keys() {
  const { view, pressTalk, releaseTalk, stopTalk, stopSpeaking, palette, setPalette } = useArc();
  useEffect(() => {
    const typing = () => ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "");
    const down = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette(!palette);
        return;
      }
      if (palette) return;
      if (e.key === "/" && !typing()) {
        e.preventDefault();
        setPalette(true);
        return;
      }
      if (e.code === "Space" && !typing() && !e.repeat && view === "chat") {
        e.preventDefault();
        pressTalk();
      }
      if (e.key === "Escape") {
        void stopTalk(false);
        stopSpeaking();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing() && !palette) {
        e.preventDefault();
        releaseTalk();
      }
    };
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
    };
  }, [view, pressTalk, releaseTalk, stopTalk, stopSpeaking, palette, setPalette]);
  return null;
}

function Toasts() {
  const { toasts } = useArc();
  return (
    <div className="pointer-events-none fixed bottom-24 left-1/2 z-50 grid -translate-x-1/2 gap-2 md:bottom-8" role="status" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }}
            className={`rounded-2xl border bg-ink-800/95 px-5 py-3 text-[13.5px] text-sand-100 shadow-2xl backdrop-blur-xl ${t.bad ? "border-rose-400/40" : "border-gold-400/30"}`}>
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function Shell() {
  const { view } = useArc();
  const page = { memory: MemoryView, actions: ActionsView, integrations: IntegrationsView, skills: SkillsView, settings: SettingsView }[view as "memory"];
  return (
    <div className={`relative grid h-dvh grid-rows-[minmax(0,1fr)_auto] md:grid-cols-[88px_minmax(0,1fr)] md:grid-rows-1 lg:grid-cols-[256px_minmax(0,1fr)] ${view === "chat" ? "xl:grid-cols-[256px_minmax(0,1fr)_420px]" : ""}`}>
      <Sidebar />
      <main className="relative min-h-0 min-w-0">
        <Corner />
        <AnimatePresence mode="wait">
          {view === "chat" ? (
            <motion.div key="chat" className="h-full" initial={{ opacity: 0.6 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
              <Home />
            </motion.div>
          ) : (
            <motion.div key={view} className="h-full" initial={{ opacity: 0.6 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
              {page && <PageOf C={page} />}
            </motion.div>
          )}
        </AnimatePresence>
      </main>
      {view === "chat" && <Rail />}
      <MobileNav />
      <Keys />
      <Toasts />
      <UndoBar />
      <Palette />
      <Ambient />
    </div>
  );
}
const PageOf = ({ C }: { C: () => React.JSX.Element }) => <C />;

function Gate({ text }: { text: string }) {
  return (
    <div className="grid h-dvh place-items-center p-4">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="panel max-w-md p-10 text-center">
        <Mark className="mx-auto h-14 w-14" />
        <h1 className="mt-5 text-[24px] font-semibold tracking-tight text-sand-50">ARC is locked</h1>
        <p className="mt-2 text-[14.5px] leading-relaxed text-sand-400">{text}</p>
      </motion.div>
    </div>
  );
}

export function App() {
  const [ready, setReady] = useState<boolean | null>(null);
  const [lockText, setLockText] = useState("Open ARC from the tray icon (right-click → Open ARC window) to sign this window in.");
  useEffect(() => void signIn().then(setReady), []);
  const onLocked = useCallback((t: string) => {
    setLockText(t);
    setReady(false);
  }, []);
  return (
    <div className="ambient relative h-dvh overflow-hidden">
      <div className="grain" aria-hidden />
      {ready === false && <Gate text={lockText} />}
      {ready && (
        <ArcProvider onLocked={onLocked}>
          <Shell />
        </ArcProvider>
      )}
    </div>
  );
}
