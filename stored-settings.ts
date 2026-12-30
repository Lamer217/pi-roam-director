// The form a settings thing is stored in, the same under the plugin's name and the one it had before
// (settings-before.ts): the roles at their fixed levels, and beside them those on Auto.
// A stored value belongs to its schema: a change here is a new version of today's (server.ts), and the old one's stays.

import { arr, bool, nul, obj, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { FIRST_ROLES, type FixedRole, fixed, type Role } from "./contract.ts";

export const ListValues = obj({
	roles: arr(obj({ name: str({ min: 1, max: 40 }), about: str({ max: 400 }), model: union([ModelChoice, nul()]) }), {
		max: 20,
	}),
	onByDefault: bool(),
});
export type ListValues = Static<typeof ListValues>;

/** What nobody changed. */
export const DEFAULTS: ListValues = { roles: FIRST_ROLES.map(fixed), onByDefault: true };

/**
 * The roles on Auto, each with the model it was put on Auto with. A role whose model or level was changed since by a
 * version that knows no Auto (0.3) no longer matches here, and stays at the level chosen there.
 */
export const AutoValues = arr(obj({ role: str({ min: 1, max: 40 }), model: ModelChoice }));
export type AutoValues = Static<typeof AutoValues>;

export const autoOf = ({ name, model, auto }: Role): AutoValues =>
	auto === true && model !== null ? [{ role: name, model }] : [];

export function withAuto(role: FixedRole, onAuto: AutoValues): Role {
	const { name, model } = role;
	const on = onAuto.some(
		(each) =>
			each.role === name &&
			each.model.provider === model?.provider &&
			each.model.model === model.model &&
			each.model.thinking === model.thinking,
	);
	return on ? { ...role, auto: true } : role;
}
