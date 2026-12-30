// The plugin's page side: the roles' settings and the composer's parts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { MentionBefore, OffMentionBefore } from "./before-rename.ts";
import { DirectorButton, DirectorLine } from "./composer.tsx";
import { DirectorMention, DirectorOffMention, RolesKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { directorPlugin } from "./plugin.ts";
import { SETTINGS } from "./roles.ts";
import { RolesMake, RolesSettings } from "./roles-form.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, RolesKind, {
		title: messages.message("title"),
		icon: CallSplitIcon,
		views: [],
		configuration: true,
		make: { component: RolesMake },
		settings: { component: RolesSettings, read: SETTINGS },
		hiddenLine: messages.message("hiddenLine"),
	});
	composerPart(self, { slot: "controls", part: directorPlugin.id("button"), component: DirectorButton });
	composerPart(self, { slot: "below", part: directorPlugin.id("line"), component: DirectorLine });
	mentionType(self, DirectorMention, {
		title: messages.message("title"),
		icon: CallSplitIcon,
		describe: () => messages.message("mentionAbout"),
	});
	mentionType(self, DirectorOffMention, {
		title: messages.message("offMentionTitle"),
		icon: CallSplitIcon,
		describe: () => messages.message("offMentionAbout"),
	});
	// Without a `source` they are never suggested: only messages and drafts from before the rename have them.
	mentionType(self, MentionBefore, {
		title: messages.message("title"),
		icon: CallSplitIcon,
		describe: () => messages.message("mentionAbout"),
	});
	mentionType(self, OffMentionBefore, {
		title: messages.message("offMentionTitle"),
		icon: CallSplitIcon,
		describe: () => messages.message("offMentionAbout"),
	});
	self.contribute(Translations, messages.translations);
});
