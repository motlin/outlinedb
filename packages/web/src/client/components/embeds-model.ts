export interface EmbedFlags
{
	ignoreYoutube: boolean;
	ignoreYtShort: boolean;
	ignoreTwitter: boolean;
	ignoreLoom: boolean;
}

export type Embed =
	|
	  {
			kind: "youtube" | "yt_short" | "loom";
			src: string;
			aspectRatio: "16 / 9" | "9 / 16";
	  }
	|
	  {
			kind: "twitter";
			tweetId: string;
	  };

// Upstream's regexes, verbatim.
const YOUTUBE =
	/(?:https?:\/\/)?(?:youtu\.be\/|(?:www\.|m\.)?youtube\.com\/(?:watch|v|embed|shorts)(?:\.php)?(?:\?.*v=|\/))([a-zA-Z0-9_-]+)/u;
const TWEET = /https?:\/\/(twitter|x)\.com\/(?:#!\/)?(\w+)\/status(es)?\/(\d+)/u;
const SHORTS_PREFIXES = ["https://youtube.com/shorts/", "https://www.youtube.com/shorts/"];
const LOOM_SHARE = "https://www.loom.com/share/";

/**
 * Which embed a link gets, trying upstream's handlers in order: youtube, twitter, loom, yt_short. The youtube regex also
 * matches `/shorts/`, so it wins for Shorts links unless YouTube embeds are ignored. A flag set turns its handler off.
 */
export function embedFor(href: string, flags: EmbedFlags): Embed | null
{
	const youtube = flags.ignoreYoutube ? null : YOUTUBE.exec(href);
	if (youtube?.[1] !== undefined)
	{
		return {
			kind: "youtube",
			src: `https://beta.workflowy.com/media/youtube.html?v=${youtube[1]}`,
			aspectRatio: "16 / 9",
		};
	}
	const tweet = flags.ignoreTwitter ? null : TWEET.exec(href);
	if (tweet?.[4] !== undefined)
	{
		return {
			kind: "twitter",
			tweetId: tweet[4],
		};
	}
	if (!flags.ignoreLoom && href.startsWith(LOOM_SHARE))
	{
		return {
			kind: "loom",
			src: href.replace("/share/", "/embed/"),
			aspectRatio: "16 / 9",
		};
	}
	if (!flags.ignoreYtShort && SHORTS_PREFIXES.some((prefix) => href.startsWith(prefix)))
	{
		return {
			kind: "yt_short",
			src: href.replace("shorts", "embed"),
			aspectRatio: "9 / 16",
		};
	}
	return null;
}

/** Only the first link in a row's name counts. Returns its href, or null. */
export function firstLinkHref(nameHtml: string | null): string | null
{
	const match = /<a\s[^>]*href="([^"]*)"/u.exec(nameHtml ?? "");
	return match?.[1] === undefined ? null : match[1].replaceAll("&amp;", "&");
}
