// How a worker's thinking level stands, as the director's tools report it, and the roles on Auto effort. Auto effort is
// another plugin, used where it is there and never required: `auto-effort/` is its contract, a copy of its `api/`.

import { described, obj, oneOf, opt, type Static } from "@earendil-works/pi-roam/v1";
import { ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { EffortReason, type EffortStatus } from "./auto-effort/effort.ts";

export const Effort = obj({
	configured: described(
		oneOf("auto", "fixed"),
		"`auto`: judged from the words of its task, and of each message you or a person sends it while it isn't working; `fixed`: a level a person chose",
	),
	state: described(
		oneOf("resolved", "pending", "fallback", "unavailable"),
		"`resolved`: at `level`; `pending`: not judged yet; `fallback`: the judge gave no level, `reason` says why; `unavailable`: the worker stays at `level`, its own, as Auto effort isn't running, couldn't take the worker or, with `reason` `noLevel`, has no level to pick for its model",
	),
	level: opt(described(ThinkingLevel, "The level it runs at; left out while pending")),
	reason: opt(described(EffortReason, "Why Auto is at `level`, where no judge chose it")),
});
export type Effort = Static<typeof Effort>;

export const fixedAt = (level: ThinkingLevel): Effort => ({ configured: "fixed", state: "resolved", level });

/** A worker of a role on Auto that runs without it. */
export const withoutAutoAt = (level: ThinkingLevel): Effort => ({ configured: "auto", state: "unavailable", level });

/** `status` of a worker on Auto whose own level is `own`. */
export function autoAt({ level, reason }: EffortStatus, own: ThinkingLevel): Effort {
	if (reason === "noLevel") return { ...withoutAutoAt(own), reason };
	if (level === null) return { configured: "auto", state: "pending" };
	if (reason === null || reason === "judged") return { configured: "auto", state: "resolved", level };
	// With one level alone there was nothing to judge, which is no failure.
	return { configured: "auto", state: reason === "onlyLevel" ? "resolved" : "fallback", level, reason };
}
