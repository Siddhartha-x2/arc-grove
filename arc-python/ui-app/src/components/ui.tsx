import { motion } from "motion/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

export function Mark({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <linearGradient id="mark-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fbf0d6" />
          <stop offset="0.45" stopColor="#e5ad55" />
          <stop offset="1" stopColor="#a26d2a" />
        </linearGradient>
      </defs>
      <path d="M8 54 30.5 10a1.7 1.7 0 0 1 3 0L56 54l-9-6.5L32 20 17 47.5 8 54z" fill="url(#mark-g)" />
    </svg>
  );
}

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx("panel", className)}>{children}</section>;
}

export function IconButton({ className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...p}
      className={cx(
        "relative grid h-11 w-11 place-items-center rounded-full border border-white/[0.08] bg-white/[0.03] text-sand-200 transition hover:border-white/15 hover:bg-white/[0.07] active:scale-95",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx("relative h-6 w-11 shrink-0 rounded-full border transition", checked ? "border-transparent bg-gold-400" : "border-white/15 bg-white/[0.06]")}
    >
      <motion.span
        className={cx("absolute top-[2px] h-[18px] w-[18px] rounded-full", checked ? "bg-[#1f1407]" : "bg-sand-200")}
        animate={{ left: checked ? 22 : 2 }}
        transition={{ type: "spring", stiffness: 500, damping: 32 }}
      />
    </button>
  );
}

export const stateTone = (s: string) =>
  ["connected", "ready"].includes(s) ? "ok" : ["rate-limited", "conflict", "unloaded"].includes(s) ? "warn" : ["not-connected", "not-authorized"].includes(s) ? "off" : "bad";

export const stateLabel = (s: string) =>
  ({ connected: "Connected", ready: "Ready", "not-connected": "Not connected", "not-authorized": "Not signed in", unavailable: "Unavailable", unauthorized: "Key rejected", "rate-limited": "Busy", unloaded: "Not loaded", offline: "Offline" })[s] ||
  s.replace(/-/g, " ");

export function StatusDot({ state, children }: { state: string; children?: ReactNode }) {
  const tone = stateTone(state);
  return (
    <span
      className={cx(
        "inline-flex items-center gap-2 text-[12.5px]",
        tone === "ok" && "text-mint-400",
        tone === "warn" && "text-gold-300",
        tone === "bad" && "text-rose-400",
        tone === "off" && "text-sand-500",
      )}
    >
      <span
        className={cx(
          "h-1.5 w-1.5 rounded-full",
          tone === "ok" && "bg-mint-400 shadow-[0_0_8px] shadow-mint-400/70",
          tone === "warn" && "bg-gold-300",
          tone === "bad" && "bg-rose-400",
          tone === "off" && "bg-sand-600",
        )}
      />
      {children ?? stateLabel(state)}
    </span>
  );
}

export function PageHeader({ title, sub }: { title: string; sub: string }) {
  return (
    <header className="mb-8 max-w-3xl">
      <h2 className="text-[34px] font-semibold tracking-[-0.025em] text-sand-50">{title}</h2>
      <p className="mt-2 text-[15px] text-sand-400">{sub}</p>
    </header>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-white/10 px-5 py-6 text-[14px] text-sand-400">{children}</div>;
}
