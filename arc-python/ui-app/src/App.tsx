import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { signIn } from "./api";
import { Composer, Hero } from "./components/Home";
import { ActivityPage, ActivityPanel, ConnectionsPage, MemoryPage, MemoryPanel, UpNext } from "./components/Panels";
import { Logo, MobileNav, Rail, Toasts, TopBar } from "./components/Shell";
import { ArcProvider, useArc } from "./store";

function Keys() {
  const { pressTalk, releaseTalk, stopTalk, stopSpeaking, view } = useArc();
  useEffect(() => {
    const typing = () => ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "");
    const down = (e: KeyboardEvent) => {
      if (e.key === "/" && !typing()) {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('input[aria-label="Message ARC"]')?.focus();
      } else if (e.code === "Space" && !typing() && !e.repeat && view === "home") {
        e.preventDefault();
        pressTalk();
      } else if (e.key === "Escape") {
        void stopTalk(false);
        stopSpeaking();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing() && view === "home") {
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
  }, [pressTalk, releaseTalk, stopTalk, stopSpeaking, view]);
  return null;
}

function Main() {
  const { view } = useArc();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 sm:px-6 lg:overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="h-full"
          >
            {view === "home" ? (
              <div className="grid h-full gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,22rem)]">
                <Hero />
                <div className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
                  <UpNext />
                  <MemoryPanel />
                  <ActivityPanel />
                </div>
              </div>
            ) : view === "memory" ? (
              <MemoryPage />
            ) : view === "connections" ? (
              <ConnectionsPage />
            ) : (
              <ActivityPage />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="px-4 pb-4 sm:px-6 sm:pb-5">
        <Composer />
      </div>
      <MobileNav />
    </div>
  );
}

function Gate({ text }: { text: string }) {
  return (
    <div className="grid h-dvh place-items-center p-6">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="card max-w-md p-10 text-center">
        <Logo className="mx-auto h-14 w-14" />
        <h1 className="serif mt-5 text-[2.2rem] leading-none text-bone-50">ARC is locked</h1>
        <p className="mt-3 text-[0.92rem] leading-relaxed text-bone-300">{text}</p>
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
  if (ready === false) return <Gate text={lockText} />;
  if (!ready) return null;
  return (
    <ArcProvider onLocked={onLocked}>
      <div className="flex h-dvh p-0 sm:p-3 lg:p-4">
        <div className="relative flex min-h-0 w-full overflow-hidden bg-noir-900/60 sm:rounded-[1.9rem] sm:border sm:border-white/[0.05] sm:shadow-[0_40px_120px_-40px_rgba(0,0,0,0.9)]">
          <Rail />
          <Main />
        </div>
      </div>
      <Keys />
      <Toasts />
    </ArcProvider>
  );
}
