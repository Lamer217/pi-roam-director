// Every text a person reads.

import { directorPlugin } from "./plugin.ts";

export const messages = directorPlugin.messages({
	en: {
		title: "Director",
		tickRead: "Read",
		tickUse: "Use",
		tickEdit: "Edit",

		// The settings.
		startOn: "Start new chats in Director mode",
		startOnAbout: "Needs a role with a model. The button beside Send turns it off for one chat.",
		rolesNote:
			"In Director mode Pi plans and checks while workers do the work. Each worker runs on the model of its role; Pi picks the role from its description.",
		copyNote: "Starts with a copy of these settings. Change them here once it is made.",
		hiddenLine: "Disabled here: no Director mode here and below.",
		needsModel: "Needs a model",
		modelGone: (model: string) => `${model} isn't available here`,
		auto: "auto",
		autoOff: (level: string) => `${level} (auto is off)`,
		autoUnavailable: (level: string) => `${level} · auto unavailable`,
		autoOffNote:
			"This role is set to auto, but Auto effort is off or not installed. Until it is on, new workers think at the level above. Pick another level to take the role off auto.",
		autoUnavailableNote:
			"This role is set to auto, but its model has no level Auto effort can pick, so new workers think at the level above. With another model it is on auto again.",
		noRoles: "No roles yet",
		addRole: "Add role",
		roleName: "Name",
		roleNameHint: "reviewer",
		roleAbout: "Use it for",
		remove: "Remove",
		removeRole: "Remove role",
		removeRoleText: (name: string) =>
			`Pi can no longer start workers as ${name}. Workers already started keep going.`,
		save: "Save",
		nameTaken: (name: string) => `There is already a role named ${name}.`,
		roleMissing: (name: string) => `The role ${name} is gone. Someone else may have changed it.`,
		tooManyRoles: "That is as many roles as fit here. Remove one first.",

		// The composer.
		turnOn: "Turn Director mode on",
		turnOff: "Turn Director mode off",
		setUp: "Director mode: choose a model for a role first",
		mentionAbout: "starts the session in Director mode",
		offMentionTitle: "Director off",
		offMentionAbout: "starts the session without Director mode",
		on: "Director mode is on",
		off: "Turn off",
		debrief: "Debrief",
		debriefRequest:
			"Debrief this Director run so far. What held you or your workers up? What information, tools or instructions were missing? What one thing should we change next time? Quote the real exchanges behind each point, naming the worker, and say where you have no evidence.",
		stillRunning: (count: number) =>
			count === 1
				? "Director mode is off. One worker was asked to stop and may still be running."
				: `Director mode is off. ${count} workers were asked to stop and may still be running.`,
		dismiss: "Dismiss",

		// Refusals.
		alreadyOn: "Director mode is already on.",
		busyOn: "Pi is still working. Turn Director mode on once it finishes.",
		busyOff: "Pi is still working. Wait until it finishes or press Stop, then turn Director mode off.",
	},
});
