import { motion, MotionConfig } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { signIn } from "./api";
import { Stage } from "./components/Home";
import { ActivityPage, ActivityPanel, ApprovalsPanel, ConnectionsPage, ConnectionsPanel, ContextPanel, MemoryPage, MemoryPanel } from "./components/Panels";
import { Logo, MobileNav, Sidebar, Toasts } from "./components/Shell";
import { ArcProvider, useArc } from "./store";

function Keys() {
  const { pressTalk, releaseTalk, stopTalk, stopSpeaking, view, setView } = useArc();
  useEffect(() => {
    const typing = () => ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "") || !!document.activeElement?.closest("[role=dialog]");
    const down = (e: KeyboardEvent) => {
      if (e.key === "/" && !typing()) {
        e.preventDefault();
        setView("home");
        requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('[aria-label="Message ARC"]')?.focus());
      } else if (e.code === "Space" && !typing() && !e.repeat && view === "home" && !(document.activeElement instanceof HTMLButtonElement)) {
        e.preventDefault();
        pressTalk();
      } else if (e.key === "Escape") {
        void stopTalk(false);
        stopSpeaking();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing() && view === "home" && !(document.activeElement instanceof HTMLButtonElement)) {
        e.preventDefault();
        releaseTalk();
      }
    };
    const toHome = () => setView("home");
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("arc:fill", toHome);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("arc:fill", toHome);
    };
  }, [pressTalk, releaseTalk, stopTalk, stopSpeaking, view, setView]);
  return null;
}

/** Assistant first: the stage holds the presence and the conversation; the rail keeps context close. */
function Assistant() {
  return (
    <div className="assistant-layout">
      <Stage />
      <aside className="rail" aria-label="Context">
        <ApprovalsPanel />
        <ContextPanel />
        <MemoryPanel />
        <ActivityPanel />
        <ConnectionsPanel />
      </aside>
    </div>
  );
}

function Main() {
  const { view, online } = useArc();
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {!online && <div className="offline-bar" role="alert"><i className="dot dot-bad" /> ARC isn't answering. It may be restarting; this window reconnects by itself.</div>}
      <main className={cx("min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 lg:p-6", view === "home" && "lg:overflow-hidden")}>
        <motion.div key={view} initial={{ opacity: 0.4 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }} className="lg:h-full">
          {view === "home" ? <Assistant /> : view === "memory" ? <MemoryPage /> : view === "connections" ? <ConnectionsPage /> : <ActivityPage />}
        </motion.div>
      </main>
      <MobileNav />
    </div>
  );
}

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

function Gate({ text }: { text: string }) {
  return (
    <div className="grid h-dvh place-items-center p-6">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="card max-w-md p-10 text-center">
        <Logo className="mx-auto h-14 w-14" />
        <h1 className="serif mt-5 text-[2.2rem] leading-none text-bone-50">ARC is locked</h1>
        <p className="mt-3 text-[0.9rem] leading-relaxed text-bone-300">{text}</p>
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
    <MotionConfig reducedMotion="user">
      <ArcProvider onLocked={onLocked}>
        <div className="app-bg flex h-dvh">
          <Sidebar />
          <Main />
        </div>
        <Keys />
        <Toasts />
      </ArcProvider>
    </MotionConfig>
  );
}
