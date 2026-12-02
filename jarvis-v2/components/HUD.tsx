"use client";

import {dashboardStore,publishProvider} from '@/lib/dashboard-store';
import {SKILLS} from '../../obsidian-v2/shared/contract.mjs';
import { memo, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import type { VaultState, Metric } from "@/lib/vault";
import { voice, voicePrefs } from "@/lib/voiceClient";
import {initialLive,type LiveSnapshot} from '../../obsidian-v2/shared/live-session';
import {liveLabel,liveToggleLabel} from '../../obsidian-v2/shared/live-controls';
import {LiveCallBar,LiveVoiceSettings} from './LiveVoiceControls';
import {scheduleNote} from '@/lib/schedule-note';
import type {ScheduleNote} from '../../obsidian-v2/shared/schedule-note';
import {voiceGroups,VOICE_RATES,rateLabel,type VoicePrefs,type VoicePrefsSnapshot} from '../../obsidian-v2/shared/voice-prefs';
import {useAgentWork} from '@/lib/useAgentWork';
import {localTaskSpeech} from '../../obsidian-v2/shared/task-activity';
import {getWorkSelection,openWork,setWorkProvider,type WorkTask} from '@/lib/work';
import {dashboardEntries,dashboardSkillsStore,launchInstalledSkill,skillUnavailable,type DashboardProvider,type DashboardState} from '@/lib/dashboard-skills';
import {isPendingCallout,liveActivityCallout,queueWorkflowCallout,reconcileTaskCallouts,reconcileWorkflowCallouts,type WorkflowCallout} from '@/lib/workflow-callouts';
import {shortConversationTitle} from '../../obsidian-v2/shared/work-presentation';
import { scrubRunSummary, humanizeFailure } from "@/lib/spokenText";
import { BG_MODES, type BgMode, type CoreMode } from "./GraphCore";
import ReportOverlay from "./ReportOverlay";
import ArtifactOverlay from './ArtifactOverlay';
import {ArtifactPresenter,validateArtifact,type ArtifactView} from '../lib/artifact-viewer';
import type {ArtifactOpener} from '../../obsidian-v2/shared/artifact-delivery';
import StarField from "./StarField";
import UltronField from "./UltronField";
import SkillBrowser from './SkillBrowser';
import DashboardCustomizer from './DashboardCustomizer';
import ProviderUsage from './ProviderUsage';
import {useLiveHealth} from '@/lib/liveHealth';
import {useWestFeeds} from '@/lib/useWestFeeds';
import {useTodayPriorities} from '@/lib/useTodayPriorities';
import type {TodayPriority} from '@/lib/todayPriorities';
import type {FeedItem, BankRow} from '@/lib/westFeeds';
import {fmtClock12, fmtHHMM12} from '@/lib/time12';
import {useOrbDrag} from '@/lib/useOrbDrag';

const GalaxyCore = dynamic(() => import("./GalaxyCore"), { ssr: false });
const GraphCore = dynamic(() => import("./GraphCore"), { ssr: false });
const AgentWorkDrawer = dynamic(() => import('./AgentWorkDrawer'), {ssr:false});
const AgentChats = dynamic(() => import('./AgentChats'), { ssr: false });

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function fmt(n: number): string {
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(2) + "M";
  if (Math.abs(n) >= 10_000) return Math.round(n / 1000) + "K";
  if (Math.abs(n) >= 1_000) return (n / 1000).toFixed(1) + "K";
  return String(Math.round(n));
}

function fmtFull(n: number): string {
  return n.toLocaleString("en-US");
}

function useVaultState(_intervalMs = 1000) {
  const [snapshot,setSnapshot]=useState<{state:VaultState|null;error:boolean}>(dashboardStore.getSnapshot());
  useEffect(()=>dashboardStore.subscribe(setSnapshot),[]);
  return {...snapshot,refresh:dashboardStore.refresh};
}

function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function findMetric(metrics: Metric[], source: string, metric: string): Metric | null {
  return metrics.find((m) => m.source === source && m.metric === metric) ?? null;
}

// relative age of an ISO timestamp; stale = older than two missed 6h pulls
function fmtAge(ts: string | null): { label: string; stale: boolean } {
  if (!ts) return { label: "stale", stale: true };
  const ms = Date.now() - Date.parse(ts);
  if (Number.isNaN(ms)) return { label: "stale", stale: true };
  const stale = ms > 13 * 3600 * 1000;
  const m = Math.floor(ms / 60000);
  let age = "now";
  if (m >= 1 && m < 60) age = `${m}m`;
  else if (m >= 60) {
    const h = Math.floor(m / 60);
    age = h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
  }
  // Money (and any aged feed): keep the age, but say stale out loud when old.
  return { label: stale && age !== "now" ? `stale · ${age}` : age, stale };
}

function fmtDur(s: number): string {
  if (s < 100) return `${s}s`;
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
}

// task callouts speak stopwatch ("0:42") — fmtDur is for completed-run feed lines
function fmtClock(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function noteAgeDays(date: string): number {
  const ms = Date.now() - Date.parse(`${date}T12:00:00`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

// animated count-up
function CountUp({ value, full = false }: { value: number; full?: boolean }) {
  const [display, setDisplay] = useState(0);
  const fromRef = useRef(0);
  useEffect(() => {
    const from = fromRef.current;
    if (from === value) {
      setDisplay(value);
      return;
    }
    const start = performance.now();
    const dur = 1400;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min((t - start) / dur, 1);
      const eased = 1 - Math.pow(1 - p, 4);
      setDisplay(from + (value - from) * eased);
      if (p < 1) raf = requestAnimationFrame(step);
      else fromRef.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{full ? fmtFull(Math.round(display)) : fmt(display)}</>;
}

// inline sparkline from metric history — real data, no fake bars
function Sparkline({ points, animated=false }: { points: number[]; animated?:boolean }) {
  if (points.length < 2) return <div className="spark spark-flat" />;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const W = 280;
  const H = 24;
  const path = points
    .map((v, i) => {
      const x = 4 + (i / (points.length - 1)) * (W - 8);
      const y = H - 4 - ((v - min) / range) * (H - 8);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const last = points[points.length - 1];
  const lastY = H - 4 - ((last - min) / range) * (H - 8);
  return (
    <svg className={`spark ${animated?'spark-accent':''}`} aria-hidden="true" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      <path className="spark-line" d={path} fill="none" stroke="currentColor" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      <circle className="spark-end" cx={W-4} cy={lastY} r="1.8" fill="currentColor" />
      {animated&&<g className="spark-traveler" style={{offsetPath:`path('${path}')`}}><circle r="5" fill="currentColor" opacity=".14"/><circle r="2.2" fill="currentColor"/></g>}
    </svg>
  );
}

// section heading — typographic, no box
function SectionTitle({ title, tick, href }: { title: string; tick?: string; href?: string }) {
  return (
    <div className="sec-title">
      {href ? (
        <a className="sec-link" href={href} target="_blank" rel="noreferrer">
          {title} ↗
        </a>
      ) : (
        <span>{title}</span>
      )}
      {tick && <span className="tick">{tick}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// feed lines (voice transcript + run events — shown in the AudioIO mini feed)
// ---------------------------------------------------------------------------

interface FeedLine {
  ts: string;
  cls: string;
  text: string;
}

function nowHHMMSS(): string {
  return fmtClock12(new Date(), true);
}

// spoken line for a finished run — short, no markdown, summary clamped.
// Summaries pass through scrubRunSummary so prompt-contract violations
// ("(headless)", SAVED-path tails) never reach the speakers.
function runAnnouncement(skill: string, status: string, summary: string, label?: string | null): string {
  const name = label ? `${label} ask` : skill.replace(/-/g, " ");
  if (status !== "ok") {
    const why = summary ? humanizeFailure(summary) : "";
    return `${name} hit a snag${why ? ` — ${why.slice(0, 120)}` : "."}`;
  }
  const clean = scrubRunSummary(summary);
  // voice-ask runs put the spoken answer in line 1 of output (= summary) —
  // speak it directly instead of "voice ask complete"
  if (skill === "voice-ask" && clean) {
    return clean.slice(0, 220);
  }
  // "plan today is done. Done." — a summary that only says done adds nothing
  const redundant = /^(done|complete|completed|finished|all done|ok)[.!]?$/i.test(clean);
  return `${name} is done.${clean && !redundant ? ` ${clean.slice(0, 160)}` : ""}`;
}

// ---------------------------------------------------------------------------
// panels (memoized — only re-render when their slice of state changes)
// ---------------------------------------------------------------------------

// West life vitals first. Creator social metrics still render if present (Chase guidance, not law).
const LIFE_DEFS: { source: string; metric: string; label: string; unit?: string; accent: string }[] = [
  { source: "nightscout", metric: "glucose", label: "Glucose (Dexcom)", unit: "mg/dL", accent: "glucose" },
  { source: "trio", metric: "iob", label: "IOB (Trio)", unit: "U", accent: "glucose" },
  { source: "nightscout", metric: "tir_24h", label: "TIR 24h", unit: "%", accent: "recovery" },
  { source: "whoop", metric: "recovery", label: "WHOOP Recovery", unit: "%", accent: "recovery" },
  { source: "whoop", metric: "strain", label: "WHOOP Strain", unit: "", accent: "sleep" },
  { source: "whoop", metric: "hrv", label: "WHOOP HRV", unit: "ms", accent: "sleep" },
  { source: "whoop", metric: "sleep_perf", label: "WHOOP Sleep", unit: "%", accent: "sleep" },
  { source: "school", metric: "days_to_next_exam", label: "Days to next exam", unit: "d", accent: "exam" },
  { source: "canvas", metric: "due_today", label: "Canvas due today", unit: "", accent: "exam" },
];
const SOCIAL_DEFS: { source: string; metric: string; label: string }[] = [
  { source: "youtube", metric: "subscribers", label: "YT Subscribers" },
  { source: "instagram", metric: "followers", label: "Instagram" },
];

function VitalLabel({ m, label }: { m: Metric; label: string }) {
  const age = fmtAge(m.timestamp);
  return (
    <span className="label">
      <i className={`status-dot ${m.status !== "ok" ? m.status : ""}`} />
      {label}
      {m.status === "mock" && <span className="sim-tag">SIM</span>}
      <span className={`age ${age.stale ? "stale" : ""}`}>{age.label}</span>
    </span>
  );
}

function formatVital(value: number, unit?: string) {
  if (unit === "$") return `$${fmtFull(Math.round(value))}`;
  if (unit === "%") return `${Math.round(value)}%`;
  if (unit === "d") return String(Math.round(value));
  if (unit === "mg/dL" || unit === "ms") return String(Math.round(value));
  if (unit === "U") return `${value.toFixed(2)} U`;
  return fmt(value);
}

const Vitals = memo(function Vitals({ state, hot, provider, live }: { state: VaultState; hot?: boolean; provider:'codex'|'claude'; live?: ReturnType<typeof useLiveHealth> }) {
  const metrics = [...state.metrics];
  if (live?.live) {
    const stamp = live.pulledAt || new Date().toISOString();
    const upsert = (source: string, metric: string, value: number | null) => {
      if (value == null) return;
      const i = metrics.findIndex(m => m.source === source && m.metric === metric);
      const point = { timestamp: stamp, value, status: "ok" };
      if (i >= 0) {
        const prev = metrics[i];
        metrics[i] = { ...prev, value, status: "ok", timestamp: stamp, history: [...prev.history, point].slice(-18), delta: value - prev.value };
      } else {
        metrics.push({ source, metric, value, status: "ok", timestamp: stamp, history: [point], delta: null, deltaWeek: null });
      }
    };
    upsert("nightscout", "glucose", live.glucose);
    upsert("trio", "iob", live.iob);
    upsert("whoop", "recovery", live.whoopRecovery);
    upsert("whoop", "strain", live.whoopStrain);
    upsert("whoop", "hrv", live.whoopHrv);
    upsert("whoop", "sleep_perf", live.whoopSleep);
  }
  const vidMetric = findMetric(metrics, "youtube", "latest_video_views");
  const v = state.latestVideo;
  const life = LIFE_DEFS.map((def) => ({ def, m: findMetric(metrics, def.source, def.metric) })).filter((x) => x.m);
  const social = SOCIAL_DEFS.map((def) => ({ def, m: findMetric(metrics, def.source, def.metric) })).filter((x) => x.m);

  const vidDays = v ? Math.max((Date.now() - Date.parse(v.published_at)) / 86_400_000, 0.25) : null;
  const vidPerDay = v && vidDays ? v.views / vidDays : null;

  return (
    <section data-panel="vitals" className={`block boot-stagger ${hot ? "voice-hot" : ""}`} style={{ animationDelay: "0.1s" }}>
      <SectionTitle title="Life Vitals" tick={live?.live ? "NIGHTSCOUT · WHOOP LIVE" : "CACHED · LIVE FEED OFFLINE"} />
      {life.map(({ def, m }) => {
        const metric = m!;
        const dw = metric.delta;
        const deltaCls = dw == null || dw === 0 ? "zero" : dw < 0 ? "neg" : "";
        const age = fmtAge(metric.timestamp);
        return (
          <div className={`vital metric-${def.accent} ${age.stale ? "is-stale" : ""}`} key={`${def.source}:${def.metric}`}>
            <VitalLabel m={metric} label={def.label} />
            <span className="value">
              {def.unit === "$" || def.unit === "%" || def.unit === "mg/dL" || def.unit === "d" || def.unit === "U"
                ? formatVital(metric.value, def.unit)
                : <CountUp value={metric.value} />}
            </span>
            <span className={`delta ${deltaCls}`}>
              {dw == null ? "—" : dw === 0 ? "steady" : `${dw > 0 ? "▲" : "▼"} ${formatVital(Math.abs(dw), def.unit === "$" ? "$" : undefined)}`}
            </span>
            <div className="spark-row">
              <Sparkline animated points={metric.history.map((h) => h.value)} />
            </div>
          </div>
        );
      })}
      {!life.length && <p className="deck-hint">No life vitals yet — run west-vitals-to-metrics.py</p>}

      {social.map(({ def, m }) => {
        const metric = m!;
        const dw = metric.deltaWeek;
        const deltaCls = !dw ? "zero" : dw < 0 ? "neg" : "";
        const age = fmtAge(metric.timestamp);
        return (
          <div className={`vital metric-${def.source} ${age.stale ? "is-stale" : ""}`} key={`${def.source}:${def.metric}`}>
            <VitalLabel m={metric} label={def.label} />
            <span className="value"><CountUp value={metric.value} /></span>
            <span className={`delta ${deltaCls}`}>
              {dw === null ? "—" : dw === 0 ? "steady /wk" : `${dw > 0 ? "▲" : "▼"} ${fmt(Math.abs(dw))} /wk`}
            </span>
            <div className="spark-row">
              <Sparkline animated points={metric.history.map((h) => h.value)} />
            </div>
          </div>
        );
      })}

      {v && vidMetric && (
        <div className={`vital metric-video ${fmtAge(vidMetric.timestamp).stale ? "is-stale" : ""}`}>
          <VitalLabel m={vidMetric} label="Latest Video" />
          <span className="value"><CountUp value={v.views} /></span>
          <span className="delta">{vidPerDay !== null ? `≈${fmt(vidPerDay)} /day` : "—"}</span>
          <div className="spark-row">
            <Sparkline animated points={vidMetric.history.map((h) => h.value)} />
          </div>
        </div>
      )}

      <ProviderUsage provider={provider}/>
    </section>
  );
});

type GlanceMetric = { key: string; label: string; value: string; status: string; hot?: boolean };

function homeGlanceMetrics(state: VaultState | null, live?: ReturnType<typeof useLiveHealth>): GlanceMetric[] {
  const bgM = state ? findMetric(state.metrics, "nightscout", "glucose") : null;
  const recM = state ? findMetric(state.metrics, "whoop", "recovery") : null;
  const iobM = state ? findMetric(state.metrics, "trio", "iob") : null;
  const bg = live?.glucose ?? bgM?.value ?? null;
  const iob = live?.iob ?? iobM?.value ?? null;
  const rec = live?.whoopRecovery ?? recM?.value ?? null;
  const arrow = live?.directionArrow || "";
  const out: GlanceMetric[] = [];
  if (bg != null) {
    const hot = !!(live?.live && (bg >= 180 || bg < 70));
    const status = bg < 70 ? "LOW" : bg >= 180 ? "HIGH" : bg >= 140 ? "RISING ZONE" : "IN RANGE";
    out.push({ key: "bg", label: "GLUCOSE", value: `${Math.round(bg)}${arrow}`, status, hot });
  }
  if (rec != null) {
    const hot = rec < 34;
    const status = rec < 34 ? "RED DAY" : rec < 67 ? "YELLOW" : "GREEN";
    out.push({ key: "rec", label: "RECOVERY", value: `${Math.round(rec)}%`, status, hot });
  }
  if (iob != null) {
    out.push({
      key: "iob",
      label: "IOB",
      value: `${Number(iob).toFixed(2)}U`,
      status: Math.abs(Number(iob)) >= 2.5 ? "HIGH IOB" : "ON BOARD",
      hot: Math.abs(Number(iob)) >= 2.5,
    });
  }
  return out;
}

/** WHOOP-like Home glance: one primary big number + secondary row. Subtle flash on real change. */
const HomeGlance = memo(function HomeGlance({ state, live }: { state: VaultState | null; live?: ReturnType<typeof useLiveHealth> }) {
  const prev = useRef<Record<string, string>>({});
  const [flash, setFlash] = useState<Record<string, boolean>>({});
  const metrics = homeGlanceMetrics(state, live);
  // Primary = hottest life signal (low/high BG, then red recovery), else glucose, else recovery.
  const primary =
    metrics.find((m) => m.key === "bg" && m.hot) ||
    metrics.find((m) => m.key === "rec" && m.hot) ||
    metrics.find((m) => m.key === "bg") ||
    metrics.find((m) => m.key === "rec") ||
    metrics[0] ||
    null;
  const secondary = metrics.filter((m) => m.key !== primary?.key).slice(0, 2);
  const signature = metrics.map((c) => `${c.key}:${c.value}`).join("|");
  useEffect(() => {
    const next: Record<string, boolean> = {};
    let changed = false;
    for (const c of metrics) {
      if (prev.current[c.key] != null && prev.current[c.key] !== c.value) {
        next[c.key] = true;
        changed = true;
      }
      prev.current[c.key] = c.value;
    }
    if (!changed) return;
    setFlash(next);
    const t = setTimeout(() => setFlash({}), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  if (!primary) return null;
  return (
    <div className={`home-glance ${live?.live && !live?.stale ? "is-live" : live?.stale ? "is-stale" : ""}`}>
      <div className={`home-primary ${primary.hot ? "hot" : ""} ${flash[primary.key] ? "flash" : ""}`}>
        <span className="home-primary-label">{primary.label}</span>
        <span className="home-primary-value">{primary.value}</span>
        <span className="home-primary-status">{primary.status}</span>
      </div>
      {!!secondary.length && (
        <div className="home-secondary" aria-hidden="true">
          {secondary.map((c) => (
            <div key={c.key} className={`home-secondary-chip ${c.hot ? "hot" : ""} ${flash[c.key] ? "flash" : ""}`}>
              <span className="orbital-label">{c.label}</span>
              <span className="orbital-value">{c.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

/** Honest freshness — “updated 12s ago”, not a fake spinner. */
const LiveAge = memo(function LiveAge({
  pulledAt,
  live,
  stale,
}: {
  pulledAt: string | null | undefined;
  live?: boolean;
  stale?: boolean;
}) {
  const [, bump] = useState(0);
  useEffect(() => {
    const id = setInterval(() => bump((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const age = pullAgeLabel(pulledAt).replace(/^pulled /, "");
  const tone = live && !stale ? "live" : stale ? "stale" : "off";
  return (
    <div className={`live-age tone-${tone}`} aria-live="polite">
      <i className="live-age-dot" aria-hidden="true" />
      <span>{age}{live && !stale ? "" : stale ? " · held" : ""}</span>
    </div>
  );
});

const SoftReconnect = memo(function SoftReconnect({
  offline,
  detail,
  onRetry,
}: {
  offline: boolean;
  detail?: string | null;
  onRetry: () => void;
}) {
  if (!offline) return null;
  return (
    <div className="soft-reconnect" role="status">
      <span>Connection soft — last numbers held{detail ? ` · ${detail}` : ""}</span>
      <button type="button" onClick={onRetry}>Retry</button>
    </div>
  );
});

function urgencyClass(u: string) {
  return u === "now" ? "urg-now" : u === "soon" ? "urg-soon" : u === "watch" ? "urg-watch" : "";
}

const WestSays = memo(function WestSays({ feeds }: { feeds: ReturnType<typeof useWestFeeds> }) {
  const w = feeds.westSays;
  const t = feeds.threat;
  const sourceTick = w.source === "ollama+rules" ? `LOCAL · ${w.model || "ollama"}` : "RULES";
  const detailBits = [...w.risks, ...w.next];
  const hasDetail = detailBits.length > 0 || !!w.why || !!feeds.error;
  return (
    <section data-panel="west-says" className={`block boot-stagger west-says threat-${t.level}`} style={{ animationDelay: "0.08s" }}>
      <SectionTitle title="West says" tick={t.label} />
      <div className="threat-meter" aria-hidden="true"><i style={{ width: `${t.score}%` }} /></div>
      <div className="west-headline">{w.headline}</div>
      {hasDetail && (
        <details className="west-says-more">
          <summary>Why · next · {sourceTick}</summary>
          {!!feeds.error && <p className="deck-hint">Feeds: {feeds.error}</p>}
          <ul className="west-list risks">
            {w.risks.map((r, i) => (
              <li key={i} className="urg-now">{r}</li>
            ))}
          </ul>
          <ul className="west-list next">
            {w.next.map((n, i) => (
              <li key={i} className="urg-soon">{n}</li>
            ))}
          </ul>
          {!!w.why && <p className="west-why">{w.why}</p>}
        </details>
      )}
    </section>
  );
});

const BrainPanel = memo(function BrainPanel({ feeds }: { feeds: ReturnType<typeof useWestFeeds> }) {
  const b = feeds.brain;
  return (
    <section data-panel="brain" className="block boot-stagger brain-panel" style={{ animationDelay: "0.09s" }}>
      <SectionTitle title="Second brain" tick={b.updated ? `NOW · ${b.updated}` : "WEST VAULT"} />
      <p className="brain-who">{b.who}</p>
      {b.flag && <div className="feed-row urg-soon"><span className="feed-label">{b.flag}</span></div>}
      <div className="score-grid">
        {b.scores.map((s) => (
          <div className="score-chip" key={s.course}>
            <span>{s.course}</span>
            <strong>{s.score}</strong>
          </div>
        ))}
      </div>
      {!b.scores.length && <p className="deck-hint">Open AI Context - Now for live grades</p>}
    </section>
  );
});

/** One-tap Ultron strikes — press → pending → ok/fail (real /api/queue). */
const StrikeBar = memo(function StrikeBar({
  state,
  provider,
  onQueued,
}: {
  state: VaultState | null;
  provider: "codex" | "claude";
  onQueued: (skill: string, ok: boolean, id?: string) => void;
}) {
  const [phase, setPhase] = useState<Record<string, "idle" | "pending" | "ok" | "fail">>({});
  const [err, setErr] = useState("");
  // First viewport: 3 strikes max. Rest of skills live under More.
  const strikes = [
    { id: "plan-today", label: "Plan Today" },
    { id: "inbox-brief", label: "Inbox Brief" },
    { id: "morning-intel", label: "Morning Intel" },
  ];
  const busy = Object.values(phase).some((p) => p === "pending");
  const fire = async (skill: string) => {
    if (busy) return;
    setPhase((p) => ({ ...p, [skill]: "pending" }));
    setErr("");
    try {
      const selection = { provider, model: provider === "codex" ? "astra" : "sonnet" };
      const res = await fetch("/api/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skill, args: {}, selection }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Queue failed");
      openWork();
      onQueued(skill, true, body.id);
      setPhase((p) => ({ ...p, [skill]: "ok" }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Strike failed");
      onQueued(skill, false);
      setPhase((p) => ({ ...p, [skill]: "fail" }));
    } finally {
      setTimeout(() => setPhase((p) => ({ ...p, [skill]: "idle" })), 3500);
    }
  };
  const labelFor = (id: string, label: string) => {
    const p = phase[id] || "idle";
    if (p === "pending") return "PENDING…";
    if (p === "ok") return "QUEUED ✓";
    if (p === "fail") return "FAILED";
    return label;
  };
  return (
    <section data-panel="strike" className="block boot-stagger strike-bar" style={{ animationDelay: "0.07s" }}>
      <SectionTitle title="Strike" tick="BRIDGE · LIVE" />
      <div className="strike-grid">
        {strikes.map((s) => (
          <button
            key={s.id}
            className={`strike-btn ${phase[s.id] === "pending" ? "fired" : ""} ${phase[s.id] === "ok" ? "ok" : ""} ${phase[s.id] === "fail" ? "fail" : ""}`}
            disabled={busy}
            onClick={() => void fire(s.id)}
          >
            {labelFor(s.id, s.label)}
          </button>
        ))}
      </div>
      {err && <p className="voice-message" role="alert">{err}</p>}
      {!state && <p className="deck-hint">Vault warming — strikes still queue</p>}
    </section>
  );
});

function pullAgeLabel(iso: string | null | undefined): string {
  if (!iso) return "pull —";
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms) || ms < 0) return "pull —";
  const s = Math.floor(ms / 1000);
  if (s < 5) return "pulled just now";
  if (s < 60) return `pulled ${s}s ago`;
  return `pulled ${Math.floor(s / 60)}m ago`;
}

const BanksPanel = memo(function BanksPanel({ rows }: { rows: BankRow[] }) {
  // Phone relevance: money / card pressure before Codex usage wallpaper.
  const moneyFirst = [...rows].sort((a, b) => {
    const money = (id: string) => /check|card|due|wf|bank|min_/i.test(id) ? 0 : 1;
    const ua = a.urgency === "now" ? 0 : a.urgency === "soon" ? 1 : 2;
    const ub = b.urgency === "now" ? 0 : b.urgency === "soon" ? 1 : 2;
    return money(a.id) - money(b.id) || ua - ub;
  });
  const liveCount = moneyFirst.filter((r) => !r.stale).length;
  const tick = liveCount ? `LIVE · ${liveCount}` : "HONEST AGE";
  return (
    <section data-panel="banks" className="sheet-list boot-stagger" style={{ animationDelay: "0.12s" }}>
      <SectionTitle title="Banks" tick={tick} />
      {!moneyFirst.length && <p className="deck-hint">No money / usage banks yet</p>}
      {moneyFirst.map((r) => (
        <div className={`sheet-row ${urgencyClass(r.urgency)} ${r.stale ? "is-stale" : "is-live"} bank-${/codex|chatgpt|claude/i.test(r.id) ? "usage" : "money"}`} key={r.id}>
          <span className="feed-label">{r.label}</span>
          <span className="feed-value">{r.value}</span>
          <span className="feed-meta">{r.age}</span>
        </div>
      ))}
    </section>
  );
});

/** Home-only: one critical money line (now/soon). Full banks live on Money tab. */
const CriticalBankLine = memo(function CriticalBankLine({ rows }: { rows: BankRow[] }) {
  const hit = rows
    .filter((r) => !/codex|chatgpt|claude/i.test(r.id) && (r.urgency === "now" || r.urgency === "soon"))
    .sort((a, b) => (a.urgency === "now" ? 0 : 1) - (b.urgency === "now" ? 0 : 1))[0];
  if (!hit) return null;
  return (
    <div className={`critical-bank ${urgencyClass(hit.urgency)}`} data-panel="bank-critical" role="status">
      <span className="critical-bank-label">{hit.label}</span>
      <span className="critical-bank-value">{hit.value}</span>
    </div>
  );
});

type HudArea = "home" | "today" | "health" | "money" | "ai";
const HUD_TABS: { id: HudArea; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "today", label: "Today" },
  { id: "health", label: "Health" },
  { id: "money", label: "Money" },
  { id: "ai", label: "AI" },
];

/** iOS-style bottom tab bar — short labels, Ultron crimson active. */
const AreaTabs = memo(function AreaTabs({
  area,
  onChange,
  todayCount,
}: {
  area: HudArea;
  onChange: (next: HudArea) => void;
  todayCount?: number;
}) {
  return (
    <nav className="area-tabs area-tabs-bottom" aria-label="West areas" role="tablist">
      {HUD_TABS.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={area === t.id}
          className={`area-tab ${area === t.id ? "is-active" : ""}`}
          onClick={() => onChange(t.id)}
        >
          <span className="area-tab-label">{t.label}</span>
          {t.id === "today" && todayCount === 5 && (
            <span className="area-tab-badge" aria-hidden="true">5</span>
          )}
        </button>
      ))}
    </nav>
  );
});

/** Compact Home dock: Claude-driven chat line + mic FAB. Orb stays the hero. */
const HomeChatDock = memo(function HomeChatDock({
  mode,
  voiceMode,
  call,
  message,
  driverError,
  ensuring,
  onEnsureClaude,
}: {
  mode: CoreMode;
  voiceMode: CoreMode;
  call: LiveSnapshot;
  message: string;
  driverError: string;
  ensuring: boolean;
  onEnsureClaude: () => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [micHint, setMicHint] = useState("");
  const [sound] = useState(() => voicePrefs.getSnapshot());
  const useLive = sound.prefs.voiceMode === "live";
  const textBlocked = !!call.occupied || call.state === "connecting" || ensuring;
  const micBusy = voiceMode === "working" || ensuring;
  const liveFeel = mode === "listening" || mode === "working" || mode === "speaking";
  const insecureHud =
    typeof window !== "undefined" &&
    window.isSecureContext === false &&
    !/^(127\.0\.0\.1|localhost)$/i.test(window.location.hostname);

  const statusText =
    micHint ||
    call.unavailable ||
    message ||
    (voiceMode === "working" ? "west is thinking…" : liveFeel ? mode : "");
  const statusIsHint = !!(micHint || call.unavailable || insecureHud);

  const send = async () => {
    const trimmed = text.trim();
    if (!trimmed || textBlocked) return;
    const ok = await onEnsureClaude();
    if (!ok) return;
    setText("");
    setMicHint("");
    void voice.sendText(trimmed);
  };

  const mic = async () => {
    if (micBusy || !!call.occupied || (useLive && !!call.unavailable)) {
      if (useLive && call.unavailable) setMicHint(call.unavailable);
      return;
    }
    if (insecureHud) {
      setMicHint("Mic needs HTTPS so this iPhone can use its mic. Type and Send still work.");
      return;
    }
    const ok = await onEnsureClaude();
    if (!ok) return;
    try {
      setMicHint("");
      await voice.toggle();
    } catch (e) {
      setMicHint(e instanceof Error ? e.message : "Mic failed — type and Send instead.");
    }
  };

  const micLabel = useLive
    ? liveToggleLabel(call)
    : voiceMode === "listening"
      ? "Send recording"
      : voiceMode === "working"
        ? "…"
        : voiceMode === "speaking"
          ? "Stop"
          : "Talk";

  return (
    <div className={`home-chat-dock ${liveFeel ? "is-live" : ""} ${insecureHud ? "mic-http" : ""}`} data-panel="home-chat">
      {driverError && <p className="home-chat-error" role="alert">{driverError}</p>}
      <form
        className="home-chat-line"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          aria-label="Message west"
          placeholder="Message west…"
          value={text}
          maxLength={4000}
          disabled={textBlocked}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          className="home-chat-send"
          disabled={textBlocked || !text.trim() || voiceMode === "listening"}
        >
          Send
        </button>
        <button
          type="button"
          className={`home-mic-fab ${voiceMode === "listening" ? "is-hot" : ""} ${liveFeel ? "is-live" : ""}`}
          aria-label={micLabel}
          title={
            insecureHud
              ? "Mic needs HTTPS — use Send for now"
              : useLive
                ? call.unavailable || "Live voice"
                : "Talk to west"
          }
          disabled={micBusy || !!call.occupied || (useLive && !!call.unavailable) || insecureHud}
          onClick={() => void mic()}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18">
            <path
              fill="currentColor"
              d="M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11h-2z"
            />
          </svg>
        </button>
      </form>
      {statusText && (
        <p className={`home-chat-status ${statusIsHint ? "home-chat-hint" : ""}`} role="status">
          {statusText}
        </p>
      )}
    </div>
  );
});

const TodayTop5 = memo(function TodayTop5({
  items,
  pulledAt,
  source,
  model,
  vaultWritten,
  error,
  needsCreds,
  onRefresh,
}: {
  items: TodayPriority[];
  pulledAt: string;
  source: string;
  model?: string;
  vaultWritten: boolean;
  error: string | null;
  needsCreds?: string | null;
  onRefresh: () => void;
}) {
  const tick = [
    source || "rules",
    model ? model.split(":")[0] : null,
    vaultWritten ? "vault↔" : null,
    pulledAt ? fmtClock12(new Date(pulledAt)) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section data-panel="today-top5" className="sheet-list today-top5">
      <div className="sheet-heading">
        <h2 className="sheet-title">Today</h2>
        <span className="sheet-tick">{tick || "Top 5"}</span>
      </div>
      {needsCreds && <p className="deck-hint" role="status">{needsCreds}</p>}
      {error && !items.length && <p className="deck-hint">{error}</p>}
      {!error && !items.length && <p className="deck-hint">Warming Top 5…</p>}
      <ol className="today-list">
        {items.map((it) => (
          <li className="today-row" key={`${it.rank}-${it.title.slice(0, 24)}`}>
            <span className="today-rank" aria-hidden="true">{it.rank}</span>
            <div className="today-body">
              <span className="today-title">{it.title}</span>
              <span className="today-meta">
                {[it.when, it.why, it.source].filter(Boolean).join(" · ")}
              </span>
            </div>
          </li>
        ))}
      </ol>
      <button type="button" className="today-refresh" onClick={onRefresh}>
        Refresh
      </button>
    </section>
  );
});

const FeedPanel = memo(function FeedPanel({
  title,
  tick,
  panel,
  items,
  empty,
}: {
  title: string;
  tick: string;
  panel: string;
  items: FeedItem[];
  empty?: string;
}) {
  return (
    <section data-panel={panel} className="sheet-list boot-stagger" style={{ animationDelay: "0.16s" }}>
      <SectionTitle title={title} tick={tick} />
      {!items.length && <p className="deck-hint">{empty || "Nothing here"}</p>}
      {items.map((it) => (
        <div className={`sheet-row ${urgencyClass(it.urgency)}`} key={it.id}>
          <span className="feed-label">{it.label}</span>
          {(it.when || it.detail) && (
            <span className="feed-meta">{[it.when, it.detail].filter(Boolean).join(" · ")}</span>
          )}
        </div>
      ))}
    </section>
  );
});

// Bundled skills queue reports; registered installed skills open interactive work.

function CommandDeck({
  state,
  provider,
  hot,
  onQueued,
}: {
  state: VaultState | null;
  provider: DashboardProvider;
  hot?: boolean;
  onQueued: (skill: string, ok: boolean, id?:string) => void;
}) {
  const [cooldown, setCooldown] = useState<Record<string, boolean>>({});
  const [argument,setArgument]=useState<{skill:string;label:string;key:string;installed:boolean}|null>(null);
  const [argumentText,setArgumentText]=useState('');
  const [queueError,setQueueError] = useState("");
  const [browsing,setBrowsing]=useState(false);
  const [customizing,setCustomizing]=useState(false);
  // What is scheduled to run by itself (read-only here; changed with `node aos.mjs schedule`).
  const [schedule,setSchedule]=useState<ScheduleNote>(()=>scheduleNote.getSnapshot());
  useEffect(()=>scheduleNote.subscribe(setSchedule),[]);
  const [preferences,setPreferences]=useState<DashboardState>(dashboardSkillsStore.getSnapshot());
  useEffect(()=>dashboardSkillsStore.subscribe(setPreferences),[]);
  const catalog=preferences.data.catalog;

  const fire = async (skill: string, args:Record<string,string> = {}) => {
    const spec=catalog.find(entry=>entry.id===skill);
    if(!spec){setQueueError('This skill is no longer available. Customize your dashboard to replace it.');return;}
    const unavailable=skillUnavailable(spec,provider,preferences.data.installedProviders);if(unavailable){setQueueError(unavailable);return;}
    const key=spec.kind==='installed'?'request':spec.arg;
    if(key&&!args[key]){setArgument({skill,label:spec.label,key,installed:spec.kind==='installed'});setArgumentText('');return;}
    if (cooldown[skill]) return;
    setCooldown((c) => ({ ...c, [skill]: true }));
    try {
      if(spec.kind==='installed'){
        const selection=await getWorkSelection();
        const task=await launchInstalledSkill(spec,args.request,selection,undefined,preferences.data.installedProviders);
        openWork([task.id]);setQueueError('');setCooldown(c=>({...c,[skill]:false}));return;
      }
      const selection = { provider, model: provider === "codex" ? "astra" : "sonnet" };
      const res = await fetch("/api/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skill, args, selection }),
      });
      if(!res.ok) { const result=await res.json();throw new Error(result.error||"Could not queue this workflow."); }
      const task=await res.json();openWork();setQueueError("");onQueued(skill, true,task.id);
      void dashboardStore.refresh();
    } catch (e) {
      setQueueError(e instanceof Error?e.message:"V2 bridge unavailable");setCooldown(c=>({...c,[skill]:false}));if(spec.kind==='builtin')onQueued(skill,false);return;
    }
    setTimeout(() => setCooldown((c) => ({ ...c, [skill]: false })), 15000);
  };

  return (
    <section data-panel="deck" className={`block boot-stagger ${hot ? "voice-hot" : ""}`} style={{ animationDelay: "0.26s" }}>
      <SectionTitle
        title="Skills"
        tick="QUICK ACCESS"
      />
      {state && state.queue.length > 0 && (
        <div className="queue-list">
          {state.queue.slice(0, 3).map((q) => (
            <span key={q.id}>▸ {q.label ?? q.skill}</span>
          ))}
          {state.queue.length > 3 && <span className="dim">+{state.queue.length - 3} more</span>}
        </div>
      )}
      <div className="deck deck-compact">
        {dashboardEntries(preferences.data).map((d) => (
          <button
            key={d.id}
            className={`deck-btn ${cooldown[d.id] ? "fired" : ""}`}
            onClick={() => fire(d.id)}
            disabled={cooldown[d.id] || !state || !!skillUnavailable(d,provider,preferences.data.installedProviders)}
            title={skillUnavailable(d,provider,preferences.data.installedProviders)||d.description}
          >
            <span className="deck-dot" />
            <span className="deck-label">{cooldown[d.id] ? d.kind==='installed'?'OPENING…':'QUEUED' : d.label}{skillUnavailable(d,provider,preferences.data.installedProviders)&&<small className="deck-skill-reason">{skillUnavailable(d,provider,preferences.data.installedProviders)}</small>}</span>
            <span className="deck-arrow">→</span>
          </button>
        ))}
      </div>
      {!dashboardEntries(preferences.data).length&&<p className="dashboard-note">Choose shortcuts with Customize dashboard.</p>}
      <button className="browse-skills" onClick={()=>setBrowsing(true)}><span>Browse all skills</span><span>{catalog.length} <span aria-hidden="true">↗</span></span></button>
      <button className="browse-skills customize-dashboard" disabled={!preferences.loaded||!!preferences.error} onClick={()=>setCustomizing(true)}><span>Customize dashboard</span><span aria-hidden="true">⚙</span></button>
      {browsing&&<SkillBrowser onClose={()=>setBrowsing(false)} onSelect={skill=>void fire(skill)} available={!!state} catalog={catalog} provider={provider} installedProviders={preferences.data.installedProviders}/>}
      {customizing&&<DashboardCustomizer data={preferences.data} provider={provider} onClose={()=>setCustomizing(false)}/>}
      {argument && <form className="voice-message" onSubmit={e=>{e.preventDefault();const a=argument;if(argumentText.trim()){setArgument(null);void fire(a.skill,{[a.key]:argumentText.trim()})}}}>
        <label>{argument.installed?`What should ${argument.label} do?`:argument.label}<input autoFocus aria-label={argument.label+" "+argument.key} value={argumentText} maxLength={4000} placeholder={argument.installed?'Describe your task…':argument.key==='url'?'https://…':'Enter a topic…'} onChange={e=>setArgumentText(e.target.value)}/></label>
        <button type="submit" disabled={!argumentText.trim()}>{argument.installed?'Open in terminal':'Run skill'}</button><button type="button" onClick={()=>setArgument(null)}>Cancel</button>
      </form>}
      {queueError && <p className="voice-message" role="alert">{queueError}</p>}
      {(preferences.error||preferences.data.error)&&<p className="voice-message" role="alert">Dashboard preferences: {preferences.error||preferences.data.error}{preferences.error&&!preferences.loaded?' · Showing default shortcuts.':preferences.error?' · Showing last loaded shortcuts.':''}</p>}
      <div className="deck-hint">{state?'Bundled skills → reports here · installed skills → terminals':'Workflow runner offline'}</div>
      {schedule.lines.length>0&&<div className="deck-hint" role="status" title="Change it with: node aos.mjs schedule">Scheduled · {schedule.lines.join(' · ')}</div>}
      {schedule.error&&<p className="voice-message" role="alert">Schedule: {schedule.error}</p>}
    </section>
  );
}

const AudioIO = memo(function AudioIO({ mode, voiceMode, call, message, provider, tasks, target, selectionError, onTarget, onOpen }: { mode: CoreMode; voiceMode: CoreMode; call:LiveSnapshot; message: string; provider: "codex" | "claude"; tasks:WorkTask[]; target:string|null; selectionError:string; onTarget:(id:string|null)=>Promise<void>; onOpen:()=>void }) {
  const [text,setText] = useState("");
  const [choosing,setChoosing]=useState(false);
  const live = mode === "speaking" || mode === "listening";
  const providerTasks=tasks.filter(task=>task.provider===provider&&task.execution!=='script'&&task.execution!=='headless'&&!task.background);
  const selectedTask = providerTasks.find(task=>task.id===target);
  const voiceBusy=voiceMode==='listening'||voiceMode==='working'||voiceMode==='speaking';
  const choose=async(id:string|null)=>{if(choosing)return;setChoosing(true);try{await onTarget(id)}finally{setChoosing(false)}};
  // How voice sounds in this vault, shared with the Obsidian plugin.
  const [sound,setSound]=useState<VoicePrefsSnapshot>(()=>voicePrefs.getSnapshot());
  const useLive=sound.prefs.voiceMode==='live';
  const voiceState=useLive?liveLabel(call):voiceMode==='idle'?'Tap to talk':voiceMode==='working'?'Thinking':voiceMode==='error'?'Try again':voiceMode;
  const textBlocked=!!call.occupied||call.state==='connecting';
  const [soundError,setSoundError]=useState('');
  useEffect(()=>voicePrefs.subscribe(setSound),[]);
  const saveSound=(changes:Partial<VoicePrefs>,sample=false)=>{setSoundError('');void voicePrefs.save(changes).then(()=>{if(sample)voice.sample()}).catch(e=>setSoundError(String(e?.message||e)))};
  return (
    <section data-panel="voice" className="block boot-stagger" style={{ animationDelay: "0.42s" }}>
      <div className="voice-card-heading">
        <SectionTitle title="Voice" tick={voiceState.toUpperCase()} />
        <details className="voice-conversation-controls" onKeyDown={event=>{if(event.key==='Escape'){event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus();event.stopPropagation()}}}>
          <summary aria-label="Voice conversation controls" title="Conversation and sound">···</summary>
          <div className="voice-conversation-menu">
            <div className="voice-conversation-heading"><label htmlFor="jarvis-voice-conversation">Conversation</label><button type="button" disabled={choosing||voiceBusy} onClick={()=>void choose(null)}>+ New conversation</button></div>
            <select id="jarvis-voice-conversation" aria-label="Voice conversation" title={selectedTask?.title} disabled={choosing||voiceBusy} value={target||''} onChange={e=>void choose(e.target.value||null)}>
              <option value="">New conversation</option>
              {target&&!selectedTask&&<option value={target} disabled>Conversation unavailable</option>}
              {providerTasks.map(task=><option key={task.id} value={task.id}>{shortConversationTitle(task)}</option>)}
            </select>
            {target&&!selectedTask&&<p role="status">Choose a conversation or start a new one.</p>}
            {selectionError&&<p role="alert">{selectionError}</p>}
            {sound.ready&&!useLive&&<div className="voice-sound">
              <button type="button" className="voice-mute" aria-pressed={!sound.prefs.spokenReplies} title="Replies are still written here, and hearing you keeps working." onClick={()=>saveSound({spokenReplies:!sound.prefs.spokenReplies})}><span>Spoken replies</span><strong>{sound.prefs.spokenReplies?'On':'Off'}</strong></button>
              {sound.voices.length>0&&<label>Voice<select aria-label="Voice" disabled={voiceBusy} value={sound.prefs.voice||sound.fallback||''} onChange={e=>saveSound({voice:e.target.value===sound.fallback?null:e.target.value},true)}>{voiceGroups(sound.voices).map(set=><optgroup key={set.group} label={set.group}>{set.voices.map(choice=><option key={choice.id} value={choice.id}>{choice.name}</option>)}</optgroup>)}</select></label>}
              <label>Speed<select aria-label="Speaking speed" disabled={voiceBusy} value={String(sound.prefs.rate)} onChange={e=>saveSound({rate:Number(e.target.value)},true)}>{(VOICE_RATES.includes(sound.prefs.rate)?VOICE_RATES:[...VOICE_RATES,sound.prefs.rate].sort((a,b)=>a-b)).map(rate=><option key={rate} value={String(rate)}>{rateLabel(rate)}</option>)}</select></label>
              {soundError&&<p role="alert">{soundError}</p>}
            </div>}
            {sound.ready&&<LiveVoiceSettings prefs={sound.prefs} live={call} save={saveSound}/>}
            {useLive&&soundError&&<p role="alert">{soundError}</p>}
          </div>
        </details>
      </div>
      <div className={`wave ${live ? "live" : "idle"} ${mode === "listening" ? "cobalt" : ""}`}>
        {Array.from({ length: 36 }, (_, i) => (
          <i key={i} style={{ "--i": i } as React.CSSProperties} />
        ))}
      </div>
      <div className="audio-meta">
        <button disabled={choosing||!!call.occupied||useLive&&!!call.unavailable} onClick={() => void voice.toggle()}>{useLive?liveToggleLabel(call):voiceMode === "listening" ? "Send recording" : voiceMode === "working" ? "Cancel request" : voiceMode === "speaking" ? "Interrupt & talk" : "Tap to talk"}</button>
        <span>{useLive?'GPT-Live':'Whisper / Kokoro · local speech'}</span>
      </div>
      <LiveCallBar live={call}/>
      <p className="voice-message" role="status">{message || (useLive?call.unavailable||'Start a call to talk. End call hangs up.':"Tap to talk, then pause to send. Escape cancels.")}</p>
      <form className="voice-text" onSubmit={e=>{e.preventDefault();if(!textBlocked&&text.trim()){void voice.sendText(text);setText("");}}}>
        <input aria-label="Type a voice request" placeholder="Ask or continue…" value={text} maxLength={4000} onChange={e=>setText(e.target.value)}/>
        <button disabled={textBlocked||choosing||!text.trim()||voiceMode==="working"||voiceMode==="listening"}>Send</button>
      </form>
      <button className="agent-open-link" onClick={onOpen}>Open terminals</button>
      <small className="voice-disclosure">{useLive?(sound.prefs.liveShareBrief?'Call audio, a vault snapshot and your whole morning brief go to OpenAI.':'Call audio and a vault snapshot go to OpenAI.'):'Speech stays local. Transcripts go to the selected provider.'}</small>
    </section>
  );
});

const Priorities = memo(function Priorities({
  state,
  hot,
  onToggle,
}: {
  state: VaultState;
  hot?: boolean;
  onToggle: (index: number, done: boolean) => void;
}) {
  const d = state.daily;
  const ageDays = d && !d.isToday ? noteAgeDays(d.date) : 0;
  const veryStale = ageDays > 2;
  return (
    <section
      data-panel="today"
      className={`block boot-stagger ${!d || d.isToday ? "" : "note-stale"} ${hot ? "voice-hot" : ""}`}
      style={{ animationDelay: "0.18s" }}
    >
      <SectionTitle title="Today" tick="TOP.3" />
      {d ? (
        <>
          {!d.isToday && (
            <div className={`stale-banner ${veryStale ? "err" : ""}`}>
              ⚠ note is {ageDays}d old — run /today
            </div>
          )}
          {d.top3.map((p, i) => (
            <div
              className={`prio ${p.done ? "done" : ""} ${d.isToday ? "clickable" : ""}`}
              key={i}
              role={d.isToday ? "button" : undefined}
              title={d.isToday ? (p.done ? "mark open" : "mark done") : undefined}
              onClick={d.isToday ? () => onToggle(i, !p.done) : undefined}
            >
              <span className="box">{p.done ? "■" : "□"}</span>
              <span>{p.text}</span>
            </div>
          ))}
          <div className="prio-date">{d.isToday ? "today" : `carried · ${d.date}`}</div>
        </>
      ) : (
        <div className="prio dim">no daily note found</div>
      )}
    </section>
  );
});

// recent deliverables — every run that produced a document, newest first.
// The reveal chip is one-shot; this is the persistent trail.
const Documents = memo(function Documents({
  state,
  hot,
  onOpen,
}: {
  state: VaultState;
  hot?: boolean;
  onOpen: (path: string) => void;
}) {
  const docs: { path: string; skill: string; ts: string | null }[] = [];
  for (const r of state.runs) {
    if (r.status !== "ok" || !r.deliverable_path) continue;
    if (docs.some((d) => d.path === r.deliverable_path)) continue;
    docs.push({ path: r.deliverable_path, skill: r.label ?? r.skill, ts: r.ts_completed });
    if (docs.length >= 5) break;
  }
  if (docs.length === 0) return null;
  return (
    <section data-panel="docs" className={`block boot-stagger ${hot ? "voice-hot" : ""}`} style={{ animationDelay: "0.26s" }}>
      <SectionTitle title="Documents" tick="INBOX.TRAIL" />
      {docs.map((doc) => (
        <div className="doc-row" key={doc.path} role="button" onClick={() => onOpen(doc.path)}>
          <span className="doc-skill">{doc.skill.replace(/-/g, " ")}</span>
          <span className="doc-age">{fmtAge(doc.ts).label}</span>
        </div>
      ))}
    </section>
  );
});

// AI Wire — today's morning-report headlines, click → full report overlay
const Wire = memo(function Wire({
  state,
  onOpen,
}: {
  state: VaultState;
  onOpen: (path: string) => void;
}) {
  const m = state.morning;
  if (!m || m.heads.length === 0) return null;
  return (
    <section data-panel="wire" className="block boot-stagger" style={{ animationDelay: "0.5s" }}>
      <SectionTitle title="AI Wire" tick="MORNING.INTEL" />
      {/* top 3 only — the panel sits at the viewport's edge and more cuts off */}
      {m.heads.slice(0, 3).map((h, i) => (
        <div className="wire-row" key={i} role="button" onClick={() => onOpen(m.rel)}>
          <span className="wire-bullet">▸</span>
          <span>{h}</span>
        </div>
      ))}
    </section>
  );
});

function parseHHMM(t: string): number {
  const m = t.match(/^(\d{1,2}):(\d{2})$/);
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : -1;
}

const Schedule = memo(function Schedule({ state, hot }: { state: VaultState; hot?: boolean }) {
  const d = state.daily;
  const now = useClock();
  if (!d || d.schedule.length === 0) return null;
  const nowMin = now && d.isToday ? now.getHours() * 60 + now.getMinutes() : -1;
  const items = d.schedule.map((s) => ({ ...s, min: parseHHMM(s.time) }));
  // current block = latest item that has started
  let currentIdx = -1;
  if (nowMin >= 0) {
    for (let i = 0; i < items.length; i++) {
      if (items[i].min >= 0 && items[i].min <= nowMin) currentIdx = i;
    }
  }
  const ageDays = d.isToday ? 0 : noteAgeDays(d.date);
  return (
    <section
      className={`block boot-stagger ${d.isToday ? "" : "note-stale"} ${hot ? "voice-hot" : ""}`}
      style={{ animationDelay: "0.34s" }}
    >
      <SectionTitle
        title="Schedule"
        tick={state?.daily?.date || "NO DAILY NOTE"}
        
      />
      <div className="sched">
        {items.map((s, i) => (
          <div
            key={`${s.time}-${i}`}
            className={`sched-row ${i === currentIdx ? "now" : ""} ${
              currentIdx >= 0 && i < currentIdx ? "past" : ""
            }`}
          >
            <span className="t">{fmtHHMM12(s.time)}</span>
            <span className="i">{s.item}</span>
            {i === currentIdx && <span className="now-tag">NOW</span>}
          </div>
        ))}
      </div>
      {d.focus && <div className="focus-line">focus · {d.focus}</div>}
    </section>
  );
});

// State-picked directive: a fresh upload (<48h) takes the board as a live
// velocity battle; otherwise the long campaign — road to the NEXT subscriber
// milestone, with the projected arrival date from the real weekly delta.
const MILESTONES = [100_000, 250_000, 500_000, 1_000_000, 2_000_000];
const nextMilestone = (subs: number) =>
  MILESTONES.find((m) => m > subs) ?? Math.ceil(subs / 1_000_000 + 1) * 1_000_000;
const LIVE_DEPLOY_H = 48;

const Objective = memo(function Objective({ state, hot }: { state: VaultState; hot?: boolean }) {
  const subs = findMetric(state.metrics, "youtube", "subscribers");
  const v = state.latestVideo;

  const ageH = v?.published_at ? (Date.now() - Date.parse(v.published_at)) / 3_600_000 : null;
  const liveDeploy = v !== null && ageH !== null && ageH >= 0 && ageH <= LIVE_DEPLOY_H;

  const deployLine = v && (
    <div className="video-title">
      latest deploy ·{" "}
      <a href={v.url} target="_blank" rel="noreferrer">
        <b>{v.title}</b>
      </a>{" "}
      — {fmtFull(v.views)} views
    </div>
  );

  if (liveDeploy && v) {
    const days = Math.max(ageH! / 24, 0.25);
    const perDay = Math.round(v.views / days);
    const windowPct = Math.min((ageH! / LIVE_DEPLOY_H) * 100, 100);
    return (
      <section className={`objective boot-stagger ${hot ? "voice-hot" : ""}`} style={{ animationDelay: "0.58s" }}>
        <div className="obj-label">Primary Directive · Live Deploy</div>
        <div className="big">
          <CountUp value={v.views} full />
          <span className="unit">VIEWS</span>
        </div>
        <div className="progress">
          <i style={{ width: `${windowPct}%` }} />
        </div>
        <div className="sub">
          <span>
            velocity <b>{fmtFull(perDay)}/day</b>
          </span>
          <span>
            live <b>{Math.round(ageH!)}h</b>
          </span>
          <span>
            spotlight <b>{Math.max(LIVE_DEPLOY_H - Math.round(ageH!), 0)}h left</b>
          </span>
        </div>
        {deployLine}
      </section>
    );
  }

  const target = subs ? nextMilestone(subs.value) : MILESTONES[0];
  const pct = subs ? Math.min((subs.value / target) * 100, 100) : 0;
  // honest clock: at the current weekly pace, when does the next plaque land?
  const eta =
    subs && subs.deltaWeek && subs.deltaWeek > 0
      ? new Date(
          Date.now() + ((target - subs.value) / subs.deltaWeek) * 7 * 86_400_000
        ).toLocaleDateString("en-US", { month: "short", year: "numeric" })
      : null;
  return (
    <section className={`objective boot-stagger ${hot ? "voice-hot" : ""}`} style={{ animationDelay: "0.58s" }}>
      <div className="obj-label">Primary Directive · Road to {fmt(target)}</div>
      <div className="big">
        {subs ? <CountUp value={subs.value} full /> : "—"}
        <span className="unit">SUBS</span>
      </div>
      <div className="progress">
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="sub">
        <span>
          target <b>{fmtFull(target)}</b>
        </span>
        <span>
          this week <b>{subs?.deltaWeek ? `+${fmtFull(subs.deltaWeek)}` : "—"}</b>
        </span>
        <span>
          {eta ? (
            <>
              at this pace <b>{eta}</b>
            </>
          ) : (
            <b>{pct.toFixed(1)}%</b>
          )}
        </span>
      </div>
      {deployLine}
    </section>
  );
});

function TopBar({
  state,
  online,
  mode,
}: {
  state: VaultState | null;
  online: boolean;
  mode: CoreMode;
}) {
  const now = useClock();
  const r = state?.runner;
  return (
    <header className="topbar hud-top boot-stagger" style={{ animationDelay: "0.05s" }}>
      <div className="wordmark">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="west-logo" src="/west-logo.png" alt="" width={44} height={44} />
        <div className="wordmark-text">
          <span className="name">WEST<span className="v2-mark"> / ULTRON</span></span>
          <span className="expansion">Command center · Mac mini · second brain</span>
        </div>
      </div>
      <div className="status-line">
        <span className={`mode-chip mode-${mode}`}>
          <i className="status-dot" /> core · {mode}
        </span>
        <span className={`chip ${online ? "on" : "dead"}`}>
          {online ? "connected vault" : "preview unavailable"}
        </span>
        <span className="chip pending">
          terminals · {r?.alive ? "connected" : "offline"}
        </span>
      </div>
      <div className="clock-wrap">
        <div className="clock" suppressHydrationWarning>
          {now ? fmtClock12(now) : "--:--"}
        </div>
        <div className="clock-date" suppressHydrationWarning>
          {now
            ? `${["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][now.getDay()]} · ${
                ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][
                  now.getMonth()
                ]
              } ${now.getDate()}`
            : ""}
        </div>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// root
// ---------------------------------------------------------------------------

const MODE_KEYS: Record<string, CoreMode> = {
  "1": "idle",
  "2": "working",
  "3": "listening",
  "4": "speaking",
  "5": "error",
};

export default function HUD() {
  const { state, error, refresh } = useVaultState(1000);
  const liveHealth = useLiveHealth(15_000);
  const westFeeds = useWestFeeds(20_000);
  const todayPriorities = useTodayPriorities(20_000);
  const [area, setArea] = useState<HudArea>("home");
  const { shellRef: orbShellRef, pos: orbPos } = useOrbDrag(area === "home");
  const [feed, setFeed] = useState<FeedLine[]>([]);
  const [modeOverride, setModeOverride] = useState<CoreMode | null>(null);
  const [bgMode, setBgMode] = useState<BgMode>("depth");
  /** Claude is the Home chat/voice driver; Codex remains available via provider switch. */
  const [provider, setProvider] = useState<"claude" | "codex">("claude");
  const [visited,setVisited]=useState({codex:true,claude:true});
  useEffect(()=>setVisited(old=>old[provider]?old:{...old,[provider]:true}),[provider]);
  const [selecting, setSelecting] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const [claudeDriverError, setClaudeDriverError] = useState("");
  const [paused, setPaused] = useState(false);
  const selectedVoiceModel=(state as (VaultState & {preview?:{model?:string}})|null)?.preview?.model;
  useEffect(() => {
    const selected = (state as (VaultState & {preview?: {provider: "claude" | "codex";model?:string}}) | null)?.preview;
    if (selected && !selecting){setWorkProvider(selected.provider,selected.model);setProvider(selected.provider)}
  }, [state, selecting]);
  const chooseProvider = async (next: "claude" | "codex") => {
    if (next === provider) return;
    if (selecting)throw new Error('A provider switch is still saving. Try again.');
    voice.cancelArtifact();
    setSelecting(true); setSelectionError("");
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: next,
          model: next === "claude" ? "sonnet" : "astra",
        }),
      });
      if (!response.ok) throw new Error("Selection was not saved. Try again.");
      const chosen=await response.json();setWorkProvider(next,chosen.model|| (next==="claude"?"sonnet":"astra"));publishProvider(next);setProvider(next);
      if (next === "claude") setClaudeDriverError("");
    } catch(e) { setSelectionError("Selection was not saved. Try again.");throw e; }
    finally { setSelecting(false); }
  };
  /** Home chat/mic → Claude Code (CLI) Sonnet at medium effort. */
  const ensureClaudeDriver = async (): Promise<boolean> => {
    try {
      if (provider !== "claude") await chooseProvider("claude");
      // Pin Sonnet for Home worker turns (adapters already pass --effort medium).
      setWorkProvider("claude", "sonnet");
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "claude", model: "sonnet" }),
      });
      if (!response.ok) throw new Error("Selection was not saved.");
      const chosen = await response.json().catch(() => ({}));
      setWorkProvider("claude", chosen.model === "sonnet" ? "sonnet" : "sonnet");
      setProvider("claude");
      setClaudeDriverError("");
      return true;
    } catch {
      setClaudeDriverError(
        "Claude Code unavailable — finish Claude login on the Mac mini (`claude auth`), then try again."
      );
      return false;
    }
  };
  const ensureCodexDriver = async (): Promise<boolean> => {
    if (provider === "codex") return true;
    try {
      await chooseProvider("codex");
      return true;
    } catch {
      return false;
    }
  };
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const work=useAgentWork();
  const [voiceMessage,setVoiceMessage] = useState("");
  const [voiceMode, setVoiceMode] = useState<CoreMode>("idle");
  const [liveCall,setLiveCall]=useState(initialLive);
  const [voiceSettings,setVoiceSettings]=useState(voicePrefs.getSnapshot);
  useEffect(()=>voicePrefs.subscribe(setVoiceSettings),[]);
  useEffect(()=>voice.onLive(setLiveCall),[]);
  useEffect(()=>voice.syncLiveContext(),[work.target,provider,selectedVoiceModel]);
  useEffect(() => voice.onMode(setVoiceMode), []);
  useEffect(() => { voice.stop('provider-change');setWorkProvider(provider); }, [provider]);
  const [ptt, setPtt] = useState(false);
  const [wakeListening, setWakeListening] = useState(false);
  const [hotPanels, setHotPanels] = useState<string[]>([]);
  // report reveal: callouts = cards branching off the core (max 4 anchor
  // slots around the orb — same hairline language). kind "doc" opens the
  // overlay, kind "link" opens the source in a new tab, kind "task" is a
  // live run (elapsed / ~eta progress) that morphs into its doc card on
  // completion — target stays `run:<id>` until the morph swaps it.
  const [callouts, setCallouts] = useState<WorkflowCallout[]>([]);
  const calloutSeq = useRef(0);
  const addCallout = useCallback(
    (target: string, label: string, kind: "doc" | "link" = "doc",liveReport=false) => {
      setCallouts((cur) => {
        if (cur.some((c) => c.target === target&&!!c.liveReport===liveReport)) return cur; // already on screen
        const used = new Set(cur.map((c) => c.slot));
        const free = [0, 1, 2, 3].find((s) => !used.has(s));
        const entry = { id: ++calloutSeq.current, kind, target, label,...(liveReport?{liveReport}: {}) };
        // all four slots taken → oldest card yields its slot, but never a
        // live task (its run is still going — evicting it hides real work)
        if (free === undefined) {
          const victim = cur.find((c) => !isPendingCallout(c)) ?? cur[0];
          return [...cur.filter((c) => c !== victim), { ...entry, slot: victim.slot }];
        }
        return [...cur, { ...entry, slot: free }];
      });
    },
    []
  );
  const [report, setReport] = useState<{ path: string; content: string } | null>(null);
  const [artifactView,setArtifactView]=useState<ArtifactView|null>(null);
  const artifactPresenter=useRef<ArtifactPresenter|null>(null),reportRequest=useRef(0);
  const artifactLoaded=useCallback((generation:number)=>artifactPresenter.current?.loaded(generation),[]);
  const artifactFailed=useCallback((generation:number,error:string)=>artifactPresenter.current?.failed(generation,error),[]);
  const closeArtifact=useCallback(()=>artifactPresenter.current?.close(),[]);
  const openArtifact=useCallback<ArtifactOpener>((artifact,signal)=>{if(signal?.aborted)return Promise.reject(new Error('Opening was cancelled.'));try{validateArtifact(artifact)}catch(error){return Promise.reject(error)}reportRequest.current++;setReport(null);return artifactPresenter.current?.open(artifact,signal)??Promise.reject(new Error('The dashboard file viewer is unavailable.'))},[]);
  const reportOpenRef = useRef(false);
  reportOpenRef.current = report !== null||artifactView!==null;
  const seenRunsRef = useRef<Set<string>>(new Set());
  const spokenRunsRef = useRef<Set<string>>(new Set());

  const pushLine = useCallback((cls: string, text: string) => {
    setFeed((f) => [...f.slice(-30), { ts: nowHHMMSS(), cls, text }]);
  }, []);

  const openReport = useCallback(
    async (path: string,liveReport=false) => {
      const request=++reportRequest.current;artifactPresenter.current?.close();
      try {
        const j = liveReport?await voice.readLiveReport(path):await (async()=>{
          const res=await fetch(`/api/report?path=${encodeURIComponent(path)}`);
          if(!res.ok)throw new Error(String(res.status));
          return await res.json() as {path:string;content:string};
        })();
        if(request===reportRequest.current)setReport(j);
      } catch {
        if(request===reportRequest.current)pushLine("err", `couldn't open ${path}`);
      }
    },
    [pushLine]
  );
  useEffect(()=>{if(liveCall.state==='idle')setCallouts(current=>current.some(card=>card.liveReport)?current.filter(card=>!card.liveReport):current)},[liveCall.state]);
  useEffect(()=>{if(liveCall.state==='idle')setCallouts(current=>current.some(card=>card.target.startsWith('live:'))?current.filter(card=>!card.target.startsWith('live:')):current)},[liveCall.state]);

  // bottom-left TRANSCRIPT button — the voice conversation so far, rendered
  // in the same overlay as reports (memory.jsonl survives reloads, so this
  // shows exchanges from before the page opened too)
  const openTranscript = useCallback(async () => {
    const request=++reportRequest.current;artifactPresenter.current?.close();
    try {
      const res = await fetch("/api/transcript", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const report=(await res.json()) as {path:string;content:string};if(request===reportRequest.current)setReport(report);
    } catch {
      if(request===reportRequest.current)pushLine("err", "couldn't load transcript");
    }
  }, [pushLine]);

  const toggleDirective = useCallback(
    async (index: number, done: boolean) => {
      try {
        const daily = state?.daily;
        const priority = daily?.top3[index];
        if (!daily?.isToday || !priority) throw new Error("Only today's priorities can be changed.");
        const res = await fetch("/api/daily", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ index, done, date: daily.date, text: priority.text }),
        });
        if (!res.ok) {
          const result = await res.json();
          if (res.status === 409) await refresh();
          throw new Error(result.error || "Directive update failed");
        }
        await refresh();
      } catch (error) {
        pushLine("err", error instanceof Error ? error.message : "Directive update failed");
      }
    },
    [state?.daily, refresh, pushLine]
  );

  // ?demo=callouts — seed the doc callouts on demand (filming + layout checks)
  useEffect(() => {
    if (!window.location.search.includes("demo=callouts")) return;
    const seeds: [string, string][] = [
      ["inbox/reports/morning/demo-morning.md", "morning report"],
      ["inbox/voice/demo-voice-ask.md", "voice ask"],
      ["inbox/reports/trend-scan/demo-scan.md", "trend scan"],
      ["inbox/reports/inbox-briefs/demo-inbox.md", "inbox brief"],
    ];
    const timers = seeds.map(([p, l], i) => setTimeout(() => addCallout(p, l), 800 + i * 1400));
    return () => timers.forEach(clearTimeout);
  }, [addCallout]);

  // ?demo=livehandoff — the Live hand-off cards without a call (filming + layout checks):
  // one hand-off that starts a workflow, then one that V2 answers from the brief.
  useEffect(() => {
    if (!window.location.search.includes("demo=livehandoff")) return;
    const show = (key: string, phase: string, label = "") => setCallouts((cur) => liveActivityCallout(cur, { key, phase, label }, () => ++calloutSeq.current));
    const steps: [number, string, string, string?][] = [
      [800, "demo-1", "handoff"], [3000, "demo-1", "starting", "Start Inbox Brief"], [6500, "demo-1", "started", "Start Inbox Brief"],
      [9000, "demo-2", "handoff"], [11500, "demo-2", "answered", "the morning brief"],
    ];
    const timers = steps.map(([at, key, phase, label]) => setTimeout(() => show(key, phase, label), at));
    return () => timers.forEach(clearTimeout);
  }, []);

  // ?demo=taskwork — full task-callout lifecycle without queueing real runs:
  // two tasks spawn (one with eta, one indeterminate). First fills toward its
  // 10s median, runs OVERDUE at 10s (bar degrades to sweep), completes at 16s
  // and morphs into its doc card; the second fails at 22s
  useEffect(() => {
    if (!window.location.search.includes("demo=taskwork")) return;
    const seed = (label: string, etaS: number | null, slot: number) => ({
      id: ++calloutSeq.current,
      kind: "task" as const,
      target: `run:demo-${slot}`,
      label,
      startedAt: Date.now(),
      etaS,
      phase: "working" as const,
      slot,
    });
    const timers = [
      setTimeout(() => setCallouts((c) => [...c, seed("ai trend scan", 10, 0)]), 800),
      setTimeout(() => setCallouts((c) => [...c, seed("inbox brief", null, 1)]), 2600),
      setTimeout(
        () =>
          setCallouts((cur) =>
            cur.map((c) =>
              c.target === "run:demo-0"
                ? {
                    ...c,
                    kind: "doc" as const,
                    target: "inbox/reports/trend-scan/demo-scan.md",
                    phase: undefined,
                  }
                : c
            )
          ),
        16000
      ),
      setTimeout(
        () =>
          setCallouts((cur) =>
            cur.map((c) =>
              c.target === "run:demo-1" ? { ...c, phase: "failed" as const } : c
            )
          ),
        22000
      ),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  // voice link — P1: Jarvis speaks, no mic
  useEffect(() => {
    const presenter=new ArtifactPresenter(setArtifactView);artifactPresenter.current=presenter;
    const offArtifact=voice.onArtifact(openArtifact);
    voice.init();
    voice.onLog((kind,text)=>{pushLine(kind,text);setVoiceMessage(text);});
    voice.onPanels(setHotPanels);
    voice.onDeliverable((path, label,liveReport) => addCallout(path, label,'doc',liveReport));
    voice.onReveal((r,liveReport) => addCallout(r.target, r.label, r.kind,liveReport)); // sequenced to speech
    voice.onOpenDoc((path,liveReport) => void openReport(path,liveReport)); // "bring up the html" → overlay now
    voice.onListening(setWakeListening); // P4: hands-free wake window
    const off = voice.onSpeaking(setVoiceSpeaking);
    // A Live hand-off branches off the core like a skill run: handing off, then what V2 answered from or started.
    const offActivity = voice.onLiveActivity(item => setCallouts(cur => liveActivityCallout(cur, item, () => ++calloutSeq.current)));
    return () => { offArtifact();offActivity();presenter.destroy();if(artifactPresenter.current===presenter)artifactPresenter.current=null;off(); voice.destroy(); };
  }, [pushLine, openReport, addCallout,openArtifact]);

  // P3 choreography — highlights arrive with the reply and live for the
  // duration of speech; the grace window covers the response→playback gap
  // (and ends the glow if TTS never starts)
  useEffect(() => {
    if (voiceSpeaking || liveCall.state==='speaking' || hotPanels.length === 0) return;
    const id = setTimeout(() => setHotPanels([]), 2000);
    return () => clearTimeout(id);
  }, [voiceSpeaking,liveCall.state, hotPanels]);

  // demo mode keys: 1 idle / 2 working / 3 listening / 4 speaking / 5 error, 0|Esc auto
  useEffect(() => {
    // Escape never ends a Live call; only End call does (Chase, 2026-11-22). It still stops Local voice.
    const onKey = (e: KeyboardEvent) => {
      if (e.key!=='Escape'&&e.target instanceof HTMLElement && (e.target.matches("input, textarea, select, button, a") || e.target.isContentEditable)) return;
      if (e.key in MODE_KEYS) {
        setModeOverride(MODE_KEYS[e.key]);
        pushLine("sys", `core mode override → ${MODE_KEYS[e.key].toUpperCase()}`);
      } else if (e.key === "Escape") {
        // overlay open → Esc closes it and does nothing else
        if (reportOpenRef.current) {
          reportRequest.current++;artifactPresenter.current?.close();
          setReport(null);
          return;
        }
        // Live has its own Escape rule above (never while typing in a terminal or field); here only Local voice stops.
        if (voice.stop('local-only')) pushLine("sys", "voice — stopped");
        setModeOverride(null);
      } else if (e.key === "0") {
        setModeOverride(null);
        pushLine("sys", "core mode → AUTO");
      } else if (e.key === "b" || e.key === "B") {
        setBgMode((cur) => {
          const next = BG_MODES[(BG_MODES.indexOf(cur) + 1) % BG_MODES.length];
          pushLine("sys", `background → ${next.toUpperCase()}`);
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {window.removeEventListener("keydown", onKey)};
  }, [pushLine]);

  // real runs flow into the feed
  useEffect(() => {
    if (!state) return;
    const fresh = state.runs.filter((r) => !seenRunsRef.current.has(r.id));
    if (fresh.length === 0) return;
    [...fresh].reverse().forEach((r) => {
      seenRunsRef.current.add(r.id);
      const cls = r.status === "ok" ? "ok" : r.status === "running" ? "sys" : "err";
      const dur = r.duration_s !== null ? ` · ${fmtDur(r.duration_s)}` : "";
      const text = `run/${r.label ?? r.skill} — ${r.summary || r.status}${dur}`;
      const ts = r.ts_completed
        ? new Date(r.ts_completed).toTimeString().slice(0, 8)
        : nowHHMMSS();
      setFeed((f) => [...f.slice(-30), { ts, cls, text }]);
    });
  }, [state]);

  // task callouts — active runs branch off the core like doc reveals: skill
  // name + elapsed / ~eta bar while the runner works. On completion the card
  // morphs IN PLACE into the deliverable card (same slot, no jump) — this
  // effect must stay ABOVE the speak-completions effect so the morph happens
  // before addCallout's target dedupe sees the deliverable path.
  useEffect(() => {
    if (!state) return;
    setCallouts(cur=>reconcileWorkflowCallouts(cur,state.runs,state.etas,()=>++calloutSeq.current));
  }, [state]);

  // ok-but-no-deliverable tasks flash COMPLETE, then clear themselves
  useEffect(() => {
    if (!callouts.some((c) => c.phase === "done")) return;
    const id = setTimeout(
      () => setCallouts((cur) => cur.filter((c) => c.phase !== "done")),
      6000
    );
    return () => clearTimeout(id);
  }, [callouts]);

  // 1s re-render while a task works — elapsed + bar width derive from Date.now()
  const taskWorking = callouts.some(isPendingCallout);
  const [taskTick, setTaskTick] = useState(0);
  useEffect(() => {
    if (!taskWorking) return;
    const id = setInterval(() => setTaskTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [taskWorking]);

  // A card for work a call started follows that conversation: it stays while the conversation works, says when it
  // needs you, and finishes with it (Chase, 2026-11-23: "started" cleared after six seconds while the task kept going).
  // Checked on every task-list update and once a second while a card is pending.
  useEffect(() => {
    setCallouts(cur => reconcileTaskCallouts(cur, work.tasks, work.loaded));
  }, [work.tasks, work.loaded, taskTick]);

  // speak completions — separate from the feed diff: a run can first appear
  // as "running" (id lands in seenRunsRef), so completion is tracked by id
  // here, only once it reaches a terminal status. First snapshot seeds
  // silently — no replaying history out loud on page load.
  const runsPrimedRef = useRef(false);
  useEffect(() => {
    if (!state) return;
    const done = state.runs.filter(
      (r) => (r.status === "ok" || r.status === "error") && !spokenRunsRef.current.has(r.id)
    );
    if (!runsPrimedRef.current) {
      runsPrimedRef.current = true;
      done.forEach((r) => spokenRunsRef.current.add(r.id));
      return;
    }
    done.forEach((r) => {
      spokenRunsRef.current.add(r.id);
      if(localTaskSpeech(voiceSettings.prefs.voiceMode))void voice.announce(`run:${r.id}`,runAnnouncement(r.skill, r.status, r.summary ?? "", r.label)).catch(()=>spokenRunsRef.current.delete(r.id));
      // finished run left a document → offer it via the reveal chip. When
      // the run's REAL output lives at a URL (Gmail draft, video), the
      // callout sends you THERE — the md stays in the Documents trail.
      if (r.status === "ok" && r.deliverable_path) {
        addCallout(
          r.link ?? r.deliverable_path,
          r.label ?? r.skill.replace(/-/g, " "),
          r.link ? "link" : "doc"
        );
      }
    });
  }, [state,voiceSettings.prefs.voiceMode]);

  const onQueued = useCallback(
    (skill: string, ok: boolean, id?:string) => {
      pushLine(ok ? "sys" : "err", ok ? `workflow queued → ${skill}` : `could not queue → ${skill}`);
      if(ok&&id)setCallouts(cur=>{const queued=queueWorkflowCallout(cur,id,SKILLS[skill]?.label??skill.replace(/-/g," "),()=>++calloutSeq.current);const latest=dashboardStore.getSnapshot().state;return latest?reconcileWorkflowCallouts(queued,latest.runs,latest.etas,()=>++calloutSeq.current):queued});
    },
    [pushLine]
  );
  useEffect(()=>{
    const queued=(event:Event)=>{const detail=(event as CustomEvent<{id?:string;skill?:string}>).detail;if(typeof detail?.id==='string'&&typeof detail.skill==='string')onQueued(detail.skill,true,detail.id)};
    window.addEventListener('jarvis-workflow-queued',queued);
    return()=>window.removeEventListener('jarvis-workflow-queued',queued);
  },[onQueued]);

  // auto mode: fetch error → error; PTT held or wake window open → listening;
  // voice playing → speaking (orb mouths it, even mid-work); runner busy →
  // working; else idle
  const autoMode: CoreMode = error
    ? "error"
    : ptt || wakeListening
      ? "listening"
      : voiceSpeaking
        ? "speaking"
        : voiceMode === "error" ? "error" : voiceMode === "working" || state?.runner?.busy
          ? "working"
          : "idle";
  const liveMode=voiceSettings.prefs.voiceMode==='live';
  const mode = modeOverride ?? (liveCall.state==='speaking'?'speaking':liveCall.state==='listening'?'listening':liveCall.state==='connecting'?'working':autoMode);

  return (
    <main className={`stage v2-stage ultron provider-${provider}`} data-provider={provider} data-mode={mode} data-motion={paused?'paused':'running'} data-live-state={liveMode?liveCall.state:undefined} data-threat={westFeeds.threat.level} data-area={area}>
      <div hidden={provider!=='codex'} className="provider-stars"><StarField /></div>
      <UltronField active={area === "home" && !paused} />
      <div
        ref={orbShellRef}
        className={`orb-drag-shell ${area === "home" ? "is-home" : ""}`}
        style={
          area === "home"
            ? ({ ["--orb-x"]: `${orbPos.x}px`, ["--orb-y"]: `${orbPos.y}px` } as CSSProperties)
            : undefined
        }
        aria-hidden={area !== "home"}
      >
        {/* Ultron plasma orb stays on Home for both drivers; Claude answers chat/voice. */}
        <div className="core-transition provider-art">
          <GalaxyCore
            mode={mode}
            getLevel={voice.getLevel}
            paused={paused || area !== "home"}
            variant="tight"
            threat={westFeeds.threat.level}
          />
        </div>
        <div className={`threat-ring threat-${westFeeds.threat.level}`} aria-hidden="true" />
      </div>
      <nav className="provider-switch" aria-label="Agent provider">
        <button aria-pressed={provider === "claude"} disabled={selecting} onClick={() => void chooseProvider("claude").catch(()=>{})}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 2v20M2 12h20M5 5l14 14M5 19 19 5M8 2l8 20M2 8l20 8M2 16l20-8M8 22l8-20" /></svg>Claude Code</button>
        <button aria-pressed={provider === "codex"} disabled={selecting} onClick={() => void chooseProvider("codex").catch(()=>{})}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18" /></svg>Codex</button>
      </nav>
      <div className="preview-banner">WEST ULTRON <span>·</span> Mac mini command <span>·</span> {westFeeds.threat.label}</div>
      {selectionError && <div role="alert" className="selection-error">{selectionError}</div>}

      <div className="scrim scrim-l" aria-hidden="true" />
      <div className="scrim scrim-r" aria-hidden="true" />
      <div className="scrim scrim-b" aria-hidden="true" />
      <div className="scrim scrim-t" aria-hidden="true" />

      <div className="hud">
        <TopBar state={state} online={!error} mode={mode} />
        {(!state || error) && !liveHealth.error && !westFeeds.error && (
          <div className={`hud-status ${error ? "err" : ""}`} role="status" aria-live="polite">
            {!state ? (error ? "West offline — retrying" : "Loading West") : "Connection lost — last known data"}
          </div>
        )}
        <SoftReconnect
          offline={!!liveHealth.error || !!westFeeds.error || (!!error && !!state)}
          detail={liveHealth.error || westFeeds.error || (error ? "West offline" : null)}
          onRetry={() => {
            liveHealth.refresh();
            westFeeds.refresh();
            todayPriorities.refresh();
            void dashboardStore.refresh();
          }}
        />

        {/* HOME — orb + compact Claude chat/mic (no cards). */}
        <div className="hud-pane hud-home" role="tabpanel" hidden={area !== "home"}>
          <div className="hud-center hud-center-orb">
            <LiveAge pulledAt={liveHealth.pulledAt || westFeeds.pulledAt || todayPriorities.pulledAt} live={liveHealth.live} stale={liveHealth.stale} />
            {callouts.map((c) => {
              const isTask = c.kind === "task";
              const elapsed =
                isTask && c.startedAt ? Math.max(0, Math.floor((Date.now() - c.startedAt) / 1000)) : 0;
              const overdue = c.etaS != null && elapsed >= c.etaS;
              const pct = isTask && c.etaS && !overdue ? Math.min(95, (elapsed / c.etaS) * 100) : null;
              return (
                <div key={c.id} className={`callout slot-${c.slot}`}>
                  <i className="br br-a" aria-hidden="true" />
                  <i className="br br-b" aria-hidden="true" />
                  <div
                    className={`callout-box${isTask ? ` task ${c.phase === "queued" ? "working" : c.phase ?? ""}${c.taskId ? " linked" : ""}${c.attention ? " attention" : ""}` : ""}`}
                    title={c.detail}
                    {...(isTask && c.taskId && {
                      role: "button",
                      tabIndex: 0,
                      onKeyDown: (event: React.KeyboardEvent) => {if(event.target===event.currentTarget&&(event.key==="Enter"||event.key===" ")){event.preventDefault();openWork([c.taskId!],true)}},
                      onClick: () => openWork([c.taskId!],true),
                    })}
                    {...(!isTask && {
                      role: "button",
                      tabIndex: 0,
                      onKeyDown: (event: React.KeyboardEvent) => {if(event.target===event.currentTarget&&(event.key==="Enter"||event.key===" ")){event.preventDefault();c.kind==="link"?window.open(c.target,"_blank","noopener"):void openReport(c.target,c.liveReport)}},
                      onClick: () =>
                        c.kind === "link"
                          ? window.open(c.target, "_blank", "noopener")
                          : void openReport(c.target,c.liveReport),
                    })}
                  >
                    <span className="callout-dot" />
                    <span className="callout-text">
                      <span className="callout-label">{c.label}</span>
                      {isTask ? (
                        <span className="task-meta">
                          <span className={`task-bar${pct === null && isPendingCallout(c) ? " indet" : ""}`}>
                            <i
                              style={
                                !isPendingCallout(c)
                                  ? { width: "100%" }
                                  : pct !== null
                                    ? { width: `${pct}%` }
                                    : undefined
                              }
                            />
                          </span>
                          <span className="task-time">
                            {c.phase === "queued" ? "queued" : c.phase === "working"
                              ? `${fmtClock(elapsed)} · ${c.note ?? "working"}`
                              : c.phase === "failed"
                                ? `failed · ${fmtClock(elapsed)}`
                                : c.note ?? `complete · ${fmtClock(elapsed)}`}
                          </span>
                        </span>
                      ) : (
                        <span className="callout-file">
                          {c.kind === "link"
                            ? c.target.replace(/^https?:\/\/(www\.)?/, "").split("/")[0] + " ↗"
                            : c.target.split("/").pop()}
                        </span>
                      )}
                    </span>
                    <button
                      className="callout-x"
                      aria-label="dismiss"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCallouts((cur) => cur.filter((x) => x.id !== c.id));
                      }}
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })}
            {callouts.length > 1 && (
              <button className="callout-clear" onClick={() => setCallouts([])}>
                clear all ×{callouts.length}
              </button>
            )}
          </div>
          <HomeChatDock
            mode={mode}
            voiceMode={voiceMode}
            call={liveCall}
            message={voiceMessage}
            driverError={claudeDriverError}
            ensuring={selecting}
            onEnsureClaude={ensureClaudeDriver}
          />
        </div>

        {/* TODAY — Top 5 sheet + schedule list (no stacked cards). */}
        <div className="hud-pane hud-area hud-sheet" role="tabpanel" hidden={area !== "today"}>
          <TodayTop5
            items={todayPriorities.items}
            pulledAt={todayPriorities.pulledAt}
            source={todayPriorities.source}
            model={todayPriorities.model}
            vaultWritten={todayPriorities.vaultWritten}
            error={todayPriorities.error}
            needsCreds={todayPriorities.needsCreds}
            onRefresh={todayPriorities.refresh}
          />
          <FeedPanel title="Schedule" tick="TODAY" panel="calendar" items={westFeeds.calendar} empty="No schedule — run Plan Today" />
          <FeedPanel title="Canvas" tick="ICS" panel="canvas" items={westFeeds.canvas} empty="Canvas Daily.md missing" />
          {state && (
            <Priorities
              state={state}
              hot={hotPanels.includes("priorities")}
              onToggle={toggleDirective}
            />
          )}
        </div>

        {/* HEALTH */}
        <div className="hud-pane hud-area hud-sheet" role="tabpanel" hidden={area !== "health"}>
          <HomeGlance state={state} live={liveHealth} />
          <LiveAge pulledAt={liveHealth.pulledAt || westFeeds.pulledAt} live={liveHealth.live} stale={liveHealth.stale} />
          {!!liveHealth.risks?.length && (
            <section data-panel="body-risks" className="sheet-list body-risks">
              <SectionTitle title="Body risks" tick={liveHealth.live ? "NS · TRIO · WHOOP" : "OFFLINE"} />
              {liveHealth.risks.map((r, i) => (
                <div className="sheet-row urg-now" key={i}><span className="feed-label">{r}</span></div>
              ))}
              {liveHealth.glucoseTrend?.length > 1 && (
                <div className="spark-row"><Sparkline animated points={liveHealth.glucoseTrend} /></div>
              )}
            </section>
          )}
          {state && <Vitals state={state} hot={hotPanels.includes("vitals")} provider={provider} live={liveHealth} />}
          {!state && <p className="deck-hint">Health warming…</p>}
        </div>

        {/* MONEY — soft list, not boxes */}
        <div className="hud-pane hud-area hud-sheet" role="tabpanel" hidden={area !== "money"}>
          <CriticalBankLine rows={westFeeds.banks} />
          <BanksPanel rows={westFeeds.banks} />
        </div>

        {/* AI — conversational threads for real agents */}
        <div className="hud-pane hud-area hud-ai" role="tabpanel" hidden={area !== "ai"}>
          <AgentChats
            provider={provider}
            voiceMode={voiceMode}
            call={liveCall}
            voiceMessage={voiceMessage}
            ensuring={selecting}
            onEnsureClaude={ensureClaudeDriver}
            onEnsureCodex={ensureCodexDriver}
          />
          <details className="ai-more-tools">
            <summary>Skills & feeds</summary>
            <WestSays feeds={westFeeds} />
            <StrikeBar state={state} provider={provider} onQueued={onQueued} />
            <CommandDeck
              state={state}
              provider={provider}
              hot={hotPanels.includes("pipeline") || hotPanels.includes("diagnostics")}
              onQueued={onQueued}
            />
            <FeedPanel title="Msgs" tick="INBOX" panel="msgs" items={westFeeds.messages} empty="Queue Inbox Brief" />
            <button className="transcript-btn in-more" onClick={() => void openTranscript()}>Transcript</button>
          </details>
        </div>

        <AreaTabs area={area} onChange={setArea} todayCount={todayPriorities.items.length} />
      </div>

      <AgentWorkDrawer tasks={work.tasks} activityTasks={work.activityTasks} tasksLoaded={work.loaded} target={work.viewTarget} voiceTarget={work.target} select={work.select} dismissView={work.dismissView} open={work.open} setOpen={work.setOpen} connectionError={work.error} provider={provider} voiceMode={voiceMode} voiceMessage={voiceMessage} vaultRoot={state?.vault_root||''}/>
      {report && (
        <ReportOverlay
          report={report}
          onClose={() => setReport(null)}
          action={
            report.path === "system/voice/transcript"
              ? {
                  label: "reset transcript ×",
                  onClick: () => {
                    void fetch("/api/transcript", { method: "DELETE" }).then(() => {
                      setReport(null);
                      pushLine("sys", "voice transcript cleared");
                    });
                  },
                }
              : undefined
          }
        />
      )}
      {artifactView&&<ArtifactOverlay key={artifactView.generation} view={artifactView} onClose={closeArtifact} onLoaded={artifactLoaded} onFailed={artifactFailed}/>}

      <div className="grain" aria-hidden="true" />
    </main>
  );
}
