import type { ReactNode } from "react";
import type { PortableReport } from "../../src/report.ts";

type IconName = "activity" | "grid" | "graph" | "terminal" | "compare" | "upload" | "check" | "alert" |
  "question" | "cutoff" | "arrow" | "left" | "right" | "voucher" | "warehouse" | "publication" | "close" | "file" | "world" | "copy";

const paths: Record<IconName, string> = {
  copy: "M8 8h12v12H8z M4 16V4h12",
  activity: "M2 13h5l3-7 4 12 3-5h5",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  graph: "M8 4h8v5H8z M3 15h7v5H3z M14 15h7v5h-7z M12 9v3M6.5 15v-3h11v3",
  terminal: "M3 4h18v16H3z M7 9l3 3-3 3m6 0h4",
  compare: "M4 6h14l-3-3m5 15H6l3 3 M20 10l-3-4M4 14l3 4",
  upload: "M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5",
  check: "m5 12 4 4L19 6",
  alert: "M12 8v5m0 3h.01M10.2 4.5l-8 13.5A2 2 0 0 0 4 21h16a2 2 0 0 0 1.8-3l-8-13.5a2 2 0 0 0-3.6 0Z",
  question: "M9 9a3 3 0 1 1 4 2.83c-1 .35-1 1.17-1 2.17m0 3h.01 M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z",
  cutoff: "M2 12h4m3 0h4m3 0h5M18 8l4 4-4 4",
  arrow: "M4 12h15m-5-5 5 5-5 5",
  left: "m15 5-7 7 7 7",
  right: "m9 5 7 7-7 7",
  voucher: "M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4z M15 6v3m0 3v1m0 3v2",
  warehouse: "M3 10l9-6 9 6v10H3z M8 20v-7h8v7m-8-4h8",
  publication: "m3 7 9-4 9 4v10l-9 4-9-4z m0 0 9 4 9-4m-9 4v10",
  close: "m6 6 12 12M18 6 6 18",
  file: "M5 3h9l5 5v13H5z M14 3v6h5M8 13h8m-8 4h6",
  world: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM2 12h20m-10-10c4 5 4 15 0 20m0-20c-4 5-4 15 0 20",
};

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

const verdicts = {
  violation: { label: "Violation", tone: "danger", icon: "alert", detail: "A failure was witnessed in every assumption world." },
  "conditional-risk": { label: "Conditional risk", tone: "warning", icon: "question", detail: "Explored alternatives exposed a failure in some assumption worlds." },
  "pass-within-bounds": { label: "Bounded pass", tone: "success", icon: "check", detail: "Complete exploration found no modeled failure within these bounds." },
  incomplete: { label: "Incomplete", tone: "incomplete", icon: "cutoff", detail: "Exploration stopped with unresolved paths." },
} as const;

export function verdictInfo(verdict: PortableReport["verdict"]) {
  return verdicts[verdict];
}

export function Verdict({ value, unverified = false }: { value: PortableReport["verdict"]; unverified?: boolean }) {
  const { label, tone, icon } = verdictInfo(value);
  if (unverified) return <span className="badge warning"><Icon name="question" size={13} />Reported {label.toLowerCase()}</span>;
  return <span className={`badge ${tone}`}><Icon name={icon} size={13} />{label}</span>;
}

export function SectionTitle({ id, title, description, action }: { id?: string; title: string; description?: string; action?: ReactNode }) {
  return <header className="section-heading">
    <div><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div>
    {action}
  </header>;
}

export function humanize(value: string) {
  const text = value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
  return text ? text[0].toUpperCase() + text.slice(1) : value;
}

export function ruleName(value: string) {
  return humanize(value.split("/").at(-1) ?? value);
}

export function DataRows({ rows, empty }: { rows: readonly (readonly [string, ReactNode])[]; empty: string }) {
  if (!rows.length) return <p className="subtle">{empty}</p>;
  return <dl className="data-rows">{rows.map(([key, value]) =>
    <div key={key}><dt><code>{key}</code></dt><dd>{value}</dd></div>)}</dl>;
}

export function EmptyState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return <div className="empty-state">
    <span className="empty-icon"><Icon name="file" size={22} /></span>
    <h3>{title}</h3><p>{detail}</p>{action}
  </div>;
}
