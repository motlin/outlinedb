import {useEffect, useRef} from "react";
import type {ReactNode} from "react";
import type {Embed} from "./embeds-model.js";

/** The embeds run their own scripts from their own origin, so they get everything but top navigation and forms. */
const EMBED_SANDBOX = "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox";

const FRAME_CLASS =
	"relative max-w-[540px] h-full aspect-[16/9] overflow-hidden [&>iframe]:absolute [&>iframe]:inset-0 [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:border-0 embed";

interface TwitterWindow extends Window
{
	twttr?:
	{
		widgets:
		{
			createTweet: (id: string, el: HTMLElement) => Promise<unknown>;
		};
	};
}

async function loadTwitterWidgets(): Promise<NonNullable<TwitterWindow["twttr"]>>
{
	const existing = (window as TwitterWindow).twttr;
	if (existing !== undefined)
	{
		return Promise.resolve(existing);
	}
	return new Promise((resolve, reject) =>
	{
		const script = document.createElement("script");
		script.src = "https://platform.twitter.com/widgets.js";
		script.async = true;
		script.addEventListener("load", () =>
		{
			const loaded = (window as TwitterWindow).twttr;
			if (loaded === undefined)
			{
				reject(new Error("twitter widgets did not load"));
			}
			else
			{
				resolve(loaded);
			}
		});
		script.addEventListener("error", () =>
		{
			reject(new Error("twitter widgets failed to load"));
		});
		document.head.append(script);
	});
}

function TweetEmbed({tweetId}: {tweetId: string})
{
	const hostRef = useRef<HTMLDivElement>(null);
	useEffect(() =>
	{
		const host = hostRef.current;
		if (host === null)
		{
			return;
		}
		loadTwitterWidgets()
			.then(async (twttr) => twttr.widgets.createTweet(tweetId, host))
			.catch(() => {});
	}, [tweetId]);
	return <div className="twitter-tweet" ref={hostRef} />;
}

/** Upstream's `div.ml-xl` after a row's name, holding the embed: a 16/9 (or 9/16) iframe frame, or a tweet. */
export function EmbedView({embed}: {embed: Embed}): ReactNode
{
	let content: ReactNode;
	if (embed.kind === "twitter")
	{
		content = (
			<div className="w-full">
				<TweetEmbed tweetId={embed.tweetId} />
			</div>
		);
	}
	else if (embed.kind === "yt_short")
	{
		content = (
			<div className="w-full">
				<div
					className={FRAME_CLASS}
					style={
					{
						aspectRatio: embed.aspectRatio,
					}}
				>
					<iframe
						sandbox={EMBED_SANDBOX}
						src={embed.src}
						title="YouTube Short"
						allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope"
						referrerPolicy="origin"
						allowFullScreen
					/>
				</div>
			</div>
		);
	}
	else if (embed.kind === "loom")
	{
		content = (
			<div className="w-full">
				<div className={FRAME_CLASS}>
					<iframe sandbox={EMBED_SANDBOX} src={embed.src} title="Loom video" allowFullScreen />
				</div>
			</div>
		);
	}
	else
	{
		content = (
			<div className="w-full">
				<div className={FRAME_CLASS}>
					<iframe
						sandbox={EMBED_SANDBOX}
						width={560}
						height={315}
						src={embed.src}
						title="YouTube video"
						referrerPolicy="strict-origin-when-cross-origin"
						allowFullScreen
					/>
				</div>
			</div>
		);
	}
	return <div className="ml-xl">{content}</div>;
}
