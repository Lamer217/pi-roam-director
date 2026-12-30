// How a conversation's Auto stands, and which levels it picks from. This folder is Auto effort's contract for other
// plugins: it imports only Pi Roam's entry points, so a plugin keeps a copy of it whole (docs/effort-api.md).

import { bool, nul, obj, oneOf, type Static, union } from "@earendil-works/pi-roam/v1";
import { ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";

/** The levels Auto may pick, lowest first. Max is never picked. */
export type AutoLevel = "minimal" | "low" | "medium" | "high" | "xhigh";

const UP_TO_XHIGH: readonly ThinkingLevel[] = ["low", "medium", "high", "xhigh"];

/**
 * The levels Auto may pick among those a model has (`thinkingLevels` of its row): Low to Extra high, or Minimal where
 * there is nothing above it. None: Auto can't be used with the model, so a form doesn't offer it, and a conversation on
 * Auto runs at its own level until its model is another.
 */
export function autoLevels(offered: readonly ThinkingLevel[]): readonly AutoLevel[] {
	const usual = offered.filter((level) => UP_TO_XHIGH.includes(level));
	if (usual.length > 0) return usual as AutoLevel[];
	return offered.includes("minimal") && !offered.includes("max") ? ["minimal"] : [];
}

/**
 * How Auto came to its level: `judged`, `onlyLevel` (one level to pick, so no judge was asked), `noLevel` (none to
 * pick: the conversation runs at its own level), or why the judge gave none, in which case the level is the fallback.
 */
export const EffortReason = oneOf(
	"judged",
	"onlyLevel",
	"noLevel",
	"timeout",
	"error",
	"invalid",
	"noJudge",
	"interrupted",
);
export type EffortReason = Static<typeof EffortReason>;

export const EffortStatus = obj({
	auto: bool(),
	/**
	 * The level Auto runs at; `null` before the first message, while judging, after a model change and with a model it
	 * can't be used with (`reason`: `noLevel`).
	 */
	level: union([ThinkingLevel, nul()]),
	/** `null` with a level: an agent's message came before any was judged, which runs at High or the nearest below. */
	reason: union([EffortReason, nul()]),
	/** A request went out at another level: its body wasn't one the plugin knows how to change. */
	late: bool(),
});
export type EffortStatus = Static<typeof EffortStatus>;
