// The roles in effect at a place, and which of them can be used there.

import { idOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { autoLevels } from "./auto-effort/effort.ts";
import { RolesKind } from "./contract.ts";

/** What a reader of the settings reads. */
export const SETTINGS = ["roles", "onByDefault"] as const;

export type RolesHere =
	| { readonly kind: "loading" }
	/** Disabled here, or not for this reader. */
	| { readonly kind: "none" }
	/**
	 * `usable`: at least one role has a model the agents here can use. `startsOn`: a new chat here starts in Director
	 * mode, as the setting says and a role can be used.
	 */
	| { readonly kind: "ready"; readonly thing: ThingId; readonly usable: boolean; readonly startsOn: boolean };

/** The roles at `workspace`: a session's own agents' (`own`), or a new session's there. */
export function useRolesHere(workspace: WorkspaceId, agents: "own" | "new"): RolesHere {
	const list = useThings(workspace, { kind: RolesKind });
	const row = list.kind === "ready" ? list.rows.findLast((each) => !each.hidden) : undefined;
	const hold = useThing(RolesKind, workspace, row === undefined ? undefined : idOf(RolesKind, row), SETTINGS);
	const models = useSessionModels(workspace, agents);
	if (list.kind === "loading") return { kind: "loading" };
	if (row === undefined || hold.kind === "unavailable" || hold.kind === "failed") return { kind: "none" };
	if (hold.kind === "loading" || models.kind === "loading") return { kind: "loading" };
	const rows = models.kind === "ready" ? models.rows : [];
	const { roles, onByDefault } = hold.held.data;
	const usable = roles.some(({ model }) => model !== null && offers(rows, model));
	return { kind: "ready", thing: row.thing, usable, startsOn: onByDefault && usable };
}

/** Whether Auto may pick a level for `choice`'s model; so it is said while the models load, or without the model. */
export function takesAuto(models: readonly ProviderRows[] | undefined, choice: ModelChoice): boolean {
	const row = models?.find(({ provider }) => provider === choice.provider);
	const model = row?.models.find(({ model }) => model === choice.model);
	return model === undefined || autoLevels(model.thinkingLevels).length > 0;
}

/** Whether `models` have `choice`'s model. */
export function offers(models: readonly ProviderRows[], choice: ModelChoice): boolean {
	return models.some(
		({ provider, models }) => provider === choice.provider && models.some(({ model }) => model === choice.model),
	);
}
