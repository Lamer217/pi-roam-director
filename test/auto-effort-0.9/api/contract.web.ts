// Auto in the thinking menu of a form's own `ModelPicker`, such as a role's. The form provides `EffortDraft` around the
// picker; without Auto effort nobody reads it, and the picker is Pi's own.

import { namedContext, plugin } from "@earendil-works/pi-roam/v1/web";

const autoWeb = plugin("lamer217.auto-effort");

/**
 * Whether the form's choice is on Auto, and its change. A fixed level picked calls `onAuto(false)` and then the picker's
 * `onChange` with that level; picking Auto calls `onAuto(true)` alone, so the choice keeps its level.
 */
export type EffortDraft = { readonly auto: boolean; readonly onAuto: (auto: boolean) => void };

export const EffortDraft = namedContext<EffortDraft | undefined>(autoWeb.id("draft"), undefined);

/** `useRegistry(EffortDrafts)`: `true` while the page's picker offers Auto to an `EffortDraft`, else `undefined`. */
export const EffortDrafts = autoWeb.registry<true, true | undefined>("drafts", { version: 1 });
