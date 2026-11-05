import { motion, MotionConfig } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { signIn } from "./api";
import { Conversation, DayStats, TodayHeader } from "./components/Home";
import { ActivityPage, ActivityPanel, ApprovalsPanel, ConnectionsPage, MemoryPage, MemoryPanel, RemindersPanel, SchedulePanel, TasksPanel } from "./components/Panels";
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

function Today() {
  return (
    <div className="mx-auto flex w-full max-w-[110rem] flex-col gap-5 lg:h-full lg:min-h-0">
      <TodayHeader />
      <DayStats />
      <div className="grid gap-5 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(22rem,27rem)]">
        <div className="flex min-h-0 flex-col">
          <Conversation />
        </div>
        <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto lg:pr-1" aria-label="Your day">
          <ApprovalsPanel />
          <SchedulePanel />
          <TasksPanel />
          <RemindersPanel />
          <MemoryPanel />
          <ActivityPanel />
        </aside>
      </div>
    </div>
  );
}

function Main() {
  const { view, online } = useArc();
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {!online && <div className="border-b border-signal/30 bg-signal/10 px-6 py-2 text-[0.8rem] text-[#f29a88]" role="alert">ARC isn't answering. It may be restarting; this window reconnects by itself.</div>}
      <main className={cx("min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-8 lg:px-10", view === "home" && "lg:overflow-hidden")}>
        <motion.div key={view} initial={{ opacity: 0.4, y: 3 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.15 }} className="lg:h-full">
          {view === "home" ? <Today /> : view === "memory" ? <MemoryPage /> : view === "connections" ? <ConnectionsPage /> : <ActivityPage />}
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
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="panel max-w-md p-10 text-center">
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
        <div className="flex h-dvh bg-noir-950">
          <Sidebar />
          <Main />
        </div>
        <Keys />
        <Toasts />
      </ArcProvider>
    </MotionConfig>
  );
}
