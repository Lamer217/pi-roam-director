// The plugin's shared data: the settings (`RolesKind`), a session's mode for its people (`Director`), and the mentions
// that start a new session in the mode or without it.

import {
	arr,
	bool,
	editor,
	int,
	lit,
	method,
	nul,
	obj,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { before } from "./before-rename.ts";
import { messages } from "./messages.ts";
import { directorPlugin } from "./plugin.ts";

export const RoleName = str({ min: 1, max: 40 });

const fixedRole = { name: RoleName, about: str({ max: 400 }), model: union([ModelChoice, nul()]) };

/** A role as versions 1 and 2 of the settings have it, and as it is stored (stored-settings.ts). */
export const FixedRole = obj(fixedRole);
export type FixedRole = Static<typeof FixedRole>;

/**
 * A kind of worker: what it is for, and the model it runs on (`null`: none chosen, so it can't be used). With `auto`
 * Auto effort judges the thinking level of each task, and of each message to a worker that isn't working;
 * `model.thinking` stays the role's fixed level, which its workers run at where Auto effort isn't there.
 */
export const Role = obj({ ...fixedRole, auto: opt(lit(true)) });
export type Role = Static<typeof Role>;

export const MAX_ROLES = 20;
export const FixedRoles = arr(FixedRole, { max: MAX_ROLES });
export const Roles = arr(Role, { max: MAX_ROLES });

/** `role` at its fixed level, off Auto. */
export function fixed({ name, about, model }: Role): FixedRole {
	return { name, about, model };
}

/** The roles a new Pi starts with, without models: those are the person's to choose. */
export const FIRST_ROLES: readonly Role[] = [
	{
		name: "fast",
		about: "Mechanical, well-specified work: small edits, renames, boilerplate, running checks, gathering facts.",
		model: null,
	},
	{
		name: "good",
		about: "Work that needs judgement: design, debugging, larger changes, reviewing another worker's result.",
		model: null,
	},
];

/**
 * Version 1, before new chats could start in the mode: the base of the kind's history. The kind keeps the name the plugin
 * had up to 0.8 (before-rename.ts), also where the plugin is new: Pi finds a kind's things, what they store and who may
 * use them by that name, and lets nobody remove the one it made. Another name would leave that one behind as a second
 * row without a title.
 */
export const RolesKindV1 = before.thing("roles", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: { roles: FixedRoles },
	methods: {
		/** Writes `role` in place of the one named `was`, or adds it. */
		saveRole: method(obj({ was: opt(RoleName), role: FixedRole })),
		removeRole: method(obj({ name: RoleName })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["roles"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "saveRole", "removeRole"],
			atLeast: editor,
		},
	},
	input: obj({ roles: opt(FixedRoles) }),
	seed: { name: "Director", input: {} },
});

/** Version 2, before roles could be on Auto. */
export const RolesKindV2 = RolesKindV1.evolve(
	(e) =>
		e
			/** Whether new chats start in Director mode, where a role can be used. */
			.addState("onByDefault", bool())
			.addMethod("setOnByDefault", obj({ on: bool() }), nul())
			.changeTick("read", { gives: ["roles", "onByDefault"] })
			.changeTick("edit", { gives: ["read", "saveRole", "removeRole", "setOnByDefault"] }),
	{ input: obj({ roles: opt(FixedRoles), onByDefault: opt(bool()) }) },
);

/** The Director settings: one in Pi, and one more at each place that overrides it. The nearest applies. */
export const RolesKind = RolesKindV2.evolve(
	(e) => e.state("roles", Roles).args("saveRole", obj({ was: opt(RoleName), role: Role })),
	{ input: obj({ roles: opt(Roles), onByDefault: opt(bool()) }) },
);

/**
 * Whether the mode is on, and how many workers the last exit asked to stop that aren't known to have stopped.
 * `undecided`: nobody chose yet, and the session's first message will start in the mode if the settings say so.
 */
export const Mode = obj({ on: bool(), stopping: int({ min: 0 }), undecided: bool() });

/** Session `session`'s mode, on its worker. Its ticks are the session's own of the same names. */
export const Director = directorPlugin.remote("director", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { mode: Mode },
	methods: { enter: method(), exit: method(), dismiss: method() },
	ticks: {
		read: { gives: ["mode"] },
		configure: { gives: ["enter", "exit", "dismiss"] },
	},
});

/**
 * In a new session's first message: turns the mode on before that message starts the agent. The start screen has no
 * session to turn on yet and offers plugins no hook on its send, so the message itself carries the choice.
 */
export const DirectorMention = defineMentionType(directorPlugin.id("start"), obj({}));
export const MENTION_LABEL = "Director";

/** In a new session's first message: starts it without the mode where new chats start in it. */
export const DirectorOffMention = defineMentionType(directorPlugin.id("off"), obj({}));
export const OFF_LABEL = "Director off";
