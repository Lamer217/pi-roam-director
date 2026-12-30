/** What the director may call to ask for a role, look at its requests and give the role back. */
export const ELEVATION = [
	"pi__things__workspace__ask_elevation",
	"pi__things__workspace__requests",
	"pi__things__workspace__drop_elevation",
] as const;

/** Tools beside them which it may not, some with a name that starts like theirs. */
export const NEIGHBORS = [
	"pi__things__workspace__ask",
	"pi__things__workspace__request",
	"pi__things__workspace__request_schema",
	"pi__things__workspace__withdraw",
	"pi__things__workspace__set_role",
	"pi__things__workspace__move",
	"pi__things__workspace__archive",
	"pi__things__workspace__remove",
] as const;

export const NAMES = [...ELEVATION, ...NEIGHBORS];

/** What the director may call to read only what the person gave the URL of. */
export const READERS = [
	"firecrawl__web__scrape",
	"agent_reach__web__read",
	"agent_reach__web__github_repo",
	"agent_reach__web__github_issue",
	"agent_reach__web__youtube_video",
	"agent_reach__web__youtube_subtitles",
] as const;

/** Tools beside those which it may not call at all; `read_extra` only starts like a reader. */
export const READER_NEIGHBORS = [
	"firecrawl__web__map",
	"firecrawl__web__crawl",
	"firecrawl__web__crawl_result",
	"agent_reach__web__search",
	"agent_reach__web__read_extra",
	"agent_reach__accounts__x_search",
	"searxng__web__search",
] as const;
