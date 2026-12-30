// The plugin was named `roam.director` up to 0.8. What it stored stays under that name, as Pi moves nothing along with a
// new one: its settings (settings-before.ts), each session's mode (mode-before.ts) and the mentions in sent messages.
// All of it is only read here, and counts where nothing is stored under today's name.

import { obj, plugin } from "@earendil-works/pi-roam/v1";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";

/** Not the maker of any name of today's. */
export const before = plugin("roam.director");

/** The two mentions as messages sent up to 0.8 have them, and drafts written then: they still show and still count. */
export const MentionBefore = defineMentionType(before.id("start"), obj({}));
export const OffMentionBefore = defineMentionType(before.id("off"), obj({}));
