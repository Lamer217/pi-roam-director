// What the director may read on the web itself: only what a person gave the URL of in a message of the conversation.

import { BACKGROUND_CONTEXT, type Context, reportError } from "@earendil-works/pi-roam/v1";
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { Cursor, EntryRecord, HookApi, JsonObject } from "@earendil-works/pi-roam/v1/worker";

/** Whether a URL a person gave is the one a call would read. */
type Matches = (given: URL) => boolean;

/** A URL in a text, with a scheme or, from its host on, without one; what wraps or ends it is cut off after. */
const REST = '[^\\s<>"`“”«»]*';
const LINK = new RegExp(
	`(?<![a-z0-9])https?://${REST}|(?<![\\p{L}\\p{N}_@/.-])(?:[a-z0-9-]+\\.)+[a-z]{2,}(?!\\.?[\\p{L}\\p{N}_@-])(?::\\d+)?(?:[/?#]${REST})?`,
	"giu",
);
const CLOSING: Readonly<Record<string, string>> = { "(": ")", "[": "]", "{": "}" };

/** `link` up to the first bracket that closes one opened before it: `https://a.com/b` of `https://a.com/b)`. */
function unwrapped(link: string): string {
	const open: string[] = [];
	for (let i = 0; i < link.length; i++) {
		const char = link[i]!;
		const closing = CLOSING[char];
		if (closing !== undefined) open.push(closing);
		else if (")]}".includes(char) && open.pop() !== char) return link.slice(0, i);
	}
	return link;
}

/** The URLs in `text`. One without a scheme counts as both its `http` and its `https` one. */
function urlsIn(text: string): URL[] {
	const urls: URL[] = [];
	LINK.lastIndex = 0;
	for (let match = LINK.exec(text); match !== null; match = LINK.exec(text)) {
		const link = unwrapped(match[0]);
		// The rest may hold another: `[https://a.com](https://b.com)`.
		LINK.lastIndex = match.index + link.length;
		let end = link.length;
		while (end > 0 && ".,;:!?'’".includes(link[end - 1]!)) end--;
		const bare = link.slice(0, end);
		for (const full of /^https?:\/\//i.test(bare) ? [bare] : [`http://${bare}`, `https://${bare}`]) {
			const url = URL.parse(full);
			if (url !== null) urls.push(url);
		}
	}
	return urls;
}

/** Whether a person wrote `entry`: by its recorded author, never by its text. */
const byPerson = (entry: EntryRecord) =>
	(ChatEntry.is(entry) ? entry.data.author : inputAuthor(entry))?.kind === "person";

/** What the person said in their message `entry`. */
function personSaid(entry: EntryRecord): string {
	if (ChatEntry.is(entry)) return typeof entry.data.said === "string" ? entry.data.said : "";
	const message = entry.model?.[0];
	if (message?.role !== "user" || typeof message.content === "string") return "";
	return saidParts(message.content, entry)
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("\n");
}

const named = (value: unknown): value is string => typeof value === "string" && value !== "";
const segments = ({ pathname }: URL) => pathname.split("/").filter((segment) => segment !== "");
const path = ({ pathname }: URL) => (pathname.endsWith("/") ? pathname.slice(0, -1) : pathname);

function page({ url }: JsonObject): Matches | undefined {
	const target = named(url) ? URL.parse(url) : null;
	if (target === null || !["http:", "https:"].includes(target.protocol)) return undefined;
	return (given) =>
		given.protocol === target.protocol &&
		given.username === target.username &&
		given.password === target.password &&
		given.host === target.host &&
		path(given) === path(target) &&
		given.search === target.search;
}

function repo({ owner, repo }: JsonObject): Matches | undefined {
	if (!named(owner) || !named(repo)) return undefined;
	// GitHub takes names in any case, and a repository's clone URL for its page.
	const target = [owner.toLowerCase(), repo.toLowerCase()];
	return (given) => {
		const [first, second] = segments(given).map((segment) => segment.toLowerCase());
		return given.hostname === "github.com" && first === target[0] && second?.replace(/\.git$/, "") === target[1];
	};
}

function issue(args: JsonObject): Matches | undefined {
	const { number } = args;
	const inRepo = repo(args);
	if (inRepo === undefined || typeof number !== "number" || !Number.isInteger(number) || number < 1) return undefined;
	return (given) => {
		const [, , kind, id] = segments(given);
		return inRepo(given) && (kind === "issues" || kind === "pull") && id === String(number);
	};
}

function video({ videoId }: JsonObject): Matches | undefined {
	if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return undefined;
	return (given) => {
		const parts = segments(given);
		if (given.hostname === "youtu.be") return parts.length === 1 && parts[0] === videoId;
		if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(given.hostname)) return false;
		if (parts.length === 1) return parts[0] === "watch" && given.searchParams.get("v") === videoId;
		return parts.length === 2 && (parts[0] === "shorts" || parts[0] === "live") && parts[1] === videoId;
	};
}

/** The tools that read one page, each with what tells its page from a call's arguments: `undefined` when they don't. */
export const READERS: ReadonlyMap<string, (args: JsonObject) => Matches | undefined> = new Map([
	["firecrawl__web__scrape", page],
	["agent_reach__web__read", page],
	["agent_reach__web__github_repo", repo],
	["agent_reach__web__github_issue", issue],
	["agent_reach__web__youtube_video", video],
	["agent_reach__web__youtube_subtitles", video],
]);

/**
 * Whether a person gave the URL of what reader `name` would read with `args`, in any message of the conversation, also
 * one from before a compaction. Not when the messages can't be read.
 */
export async function personGave(
	name: string,
	args: JsonObject,
	api: Pick<HookApi, "entries">,
	ctx: Context,
): Promise<boolean> {
	const matches = READERS.get(name)?.(args);
	if (matches === undefined) return false;
	try {
		let cursor: Cursor | undefined;
		do {
			const { items, next } = await api.entries({ order: "ascending" }, 100, cursor, ctx);
			if (items.some((entry) => byPerson(entry) && urlsIn(personSaid(entry)).some(matches))) return true;
			cursor = next;
		} while (cursor !== undefined);
	} catch (error) {
		reportError("director: nothing is read, as the person's messages can't be", error, BACKGROUND_CONTEXT);
	}
	return false;
}
