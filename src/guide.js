/*
 * Setup "Can you read Arabic?", the Home tour and the one-time tool tips: the logic only (no DOM),
 * so it can be tested. Drawing lives in views/onboarding.js, views/tour.js and views/help.js.
 *
 * Everything "seen" is kept in S.settings.help, so it persists and syncs with the rest of the settings:
 *   S.settings.help = {
 *     tour: "pending" | "done",   // "pending" from "Show me around" (or Replay) until the tour is finished or skipped
 *     tips: { adhkar: true, cal: true, ... }, // one-time tips already dismissed with Got it
 *     opened: true,                // Settings → Help & tour has been opened (drops the "New" tag)
 *   }
 * The reading answer is S.settings.reading ("yes" | "little" | "notyet"). It sets the tools' prefs
 * (S.tools.prefs, see views/tools/core.js prefs()).
 */
import { isOn, navTabs } from "./features.js";

/* ---------- reading ---------- */
export const READING = ["yes", "little", "notyet"];

/** What each answer sets. "Not yet" behaves like "A little" (no separate layout). */
export function readingPrefs(answer) {
  return answer === "yes" ? { translit: false, translation: false } : { translit: true, translation: true };
}

/** Defaults of the tools' reading switches (S.tools.prefs); views/tools/core.js prefs() starts from a copy of these. */
export const PREF_DEFAULTS = Object.freeze({ translit: false, translation: false, size: 1, evWords: true });

/** Save the answer and set the tools' transliteration and meaning switches. Caller commits. */
export function applyReading(S, answer) {
  if (!READING.includes(answer)) return false;
  S.settings.reading = answer;
  const tools = (S.tools ||= {});
  tools.prefs = { ...PREF_DEFAULTS, ...(tools.prefs || {}), ...readingPrefs(answer) };
  return true;
}

/** The current answer. Users who never answered get one read off their switches. */
export function readingOf(S) {
  const r = S?.settings?.reading;
  if (READING.includes(r)) return r;
  const p = S?.tools?.prefs;
  return p && (p.translit || p.translation) ? "little" : "yes";
}

/* ---------- seen flags ---------- */
export function helpState(S) {
  const h = (S.settings.help ||= {});
  if (!h.tips || typeof h.tips !== "object") h.tips = {};
  return h;
}

/** "Show me around" on You're all set (or Replay): the tour shows the next time Today opens. */
export function queueTour(S) { helpState(S).tour = "pending"; }
export function tourDue(S) { return !!S?.profile?.onboarded && S?.settings?.help?.tour === "pending"; }
/** Finished or skipped: never shown again (until Replay). */
export function endTour(S) { helpState(S).tour = "done"; }

/** One-time tips: the tools (Adhkār, Qurʾān, Hizb), and the first open of the calendar and of Progress. */
export const TIP_TOOLS = ["adhkar", "quran", "hizb", "cal", "progress", "read"];
export function tipDue(S, tool) { return TIP_TOOLS.includes(tool) && !S?.settings?.help?.tips?.[tool]; }
export function dismissTip(S, tool) { helpState(S).tips[tool] = true; }

/** Replay the tour: queue it again and bring the tool tips back. */
export function replayTour(S) { const h = helpState(S); h.tour = "pending"; h.tips = {}; }

export function helpIsNew(S) { return !S?.settings?.help?.opened; }
export function markHelpOpened(S) { helpState(S).opened = true; }

/* ---------- tour steps ---------- */
/**
 * The tour's steps for this user, in order. It is offered on You're all set ("Show me around") and replayed from
 * Settings → Help & feedback. Steps whose tab or feature is off are left out.
 *   now    the arch: the prayer that's in now (Prayed, Qibla, ⋯, its sunnah)
 *   row    the current prayer's row: swipe right to log (further for congregation), left for the rest; a tap works too
 *   cal    the calendar icon: past days and days ahead
 *   pills  Good deeds and / or Make-ups, below the list
 *   tabs   Read and / or Progress (one highlight around both)
 *   me     your initial: Settings (and the provisions ring beside it)
 *   finish Log from anywhere (reminders, the widget, app-icon shortcuts, Siri on iPhone) on the phone app; You're all set on the web
 * env (read off Today by views/tour.js):
 *   hero   what the arch shows: "pray" (a prayer is in), "remember" (an excused day), "next" (nothing open yet)
 *   chips  the arch shows sunnah chips · mkPill the Make-ups pill shows · native the phone app · ios an iPhone
 * Each step: { id, target, variant, ... }.
 */
export function tourSteps(S, env = {}) {
  const tabs = navTabs(S).map(t => t.id);
  const gender = S?.profile?.gender === "f" ? "f" : S?.profile?.gender === "m" ? "m" : "";
  const out = [];
  const hero = env.hero === "remember" || env.hero === "next" ? env.hero : "pray";
  out.push({ id: "now", target: "hero", variant: hero, sunnah: hero === "pray" && isOn(S, "sunnah") && env.chips !== false });
  out.push({ id: "row", target: "row", variant: gender === "f" ? "sister" : "brother", gender, excused: S?.settings?.excusedDays !== false });
  out.push({ id: "cal", target: "cal" });
  const deeds = isOn(S, "deeds"), mk = isOn(S, "makeups") && env.mkPill !== false;
  if (deeds || mk) out.push({ id: "pills", target: "pills", variant: deeds && mk ? "both" : deeds ? "deeds" : "makeups" });
  const read = tabs.includes("tools"), prog = tabs.includes("progress");
  if (read || prog) {
    const ids = [...(read ? ["tools"] : []), ...(prog ? ["progress"] : [])];
    // the Progress tab opens Make-ups when Progress itself is off
    out.push({ id: "tabs", target: "tabs", tabs: ids, variant: [read ? "read" : "", prog ? (isOn(S, "progress") ? "progress" : "makeups") : ""].filter(Boolean).join("+") });
  }
  out.push({ id: "me", target: "me", pv: !!S?.settings?.provisions?.on });
  out.push({ id: "finish", target: null, variant: env.native ? "native" : "web", ios: !!(env.native && env.ios) });
  return out;
}
