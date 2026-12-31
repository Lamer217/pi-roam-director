// The plugin was named `roam.director` up to 0.8, and Pi moves nothing it stored along with a new name. The settings
// therefore keep that name for good (`RolesKind`, stored-settings.ts). Each session's mode (mode-before.ts) and the
// mentions in sent messages have today's: what is there under the old one is only read, and counts where nothing is
// stored under today's.

import { obj, plugin } from "@earendil-works/pi-roam/v1";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";

/** The maker of the settings' names, and of what is only read. */
export const before = plugin("roam.director");

/** The two mentions as messages sent up to 0.8 have them, and drafts written then: they still show and still count. */
export const MentionBefore = defineMentionType(before.id("start"), obj({}));
export const OffMentionBefore = defineMentionType(before.id("off"), obj({}));
