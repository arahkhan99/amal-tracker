/*
 * When the Witr chip is offered for a day (on ʿIshāʾ). No DOM here, so the home-screen widget snapshot
 * (widgets.js) and tests can use it.
 *
 * The same rule as Today's witrShown (views/home.js): Witr shows wherever it is allowed (not on an excused day or an
 * excused ʿIshāʾ, store.witrChip) and either it is owed when missed (Hanafi: wājib, so it shows even with the Sunnah
 * option off) or the Sunnah option is on. Keep the two in step (home.js can import this one).
 */
import * as store from "./store.js";
import { isOn } from "./features.js";

/** The Witr chip (store.witrChip) when Today would show it for day `key`, else null. */
export function witrShown(S, key) {
  const w = store.witrChip(S, key);
  return w.allowed && (w.inQada || isOn(S, "sunnah")) ? w : null;
}
