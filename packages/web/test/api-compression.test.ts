import {describe, expect, it} from "vite-plus/test";
import {gunzipSync} from "node:zlib";
import {createHttpApp} from "../src/server/http/app.js";

const app = createHttpApp(
	{
		resolveStore: () =>
		{
			throw new Error("unreachable: the OpenAPI document needs no store");
		},
	},
);

async function get(acceptEncoding?: string): Promise<
{
	encoding: string | null;
	title: unknown;
}>
{
	const res = await app.fetch(
		new Request(
			"http://x/api/openapi.json",
			{
				headers:
					acceptEncoding === undefined
						? {}
						:
							{
								"accept-encoding": acceptEncoding,
							},
			},
		),
	);
	const bytes = Buffer.from(await res.arrayBuffer());
	const encoding = res.headers.get("content-encoding");
	const body = JSON.parse((encoding === "gzip" ? gunzipSync(bytes) : bytes).toString("utf8")) as
	{
		info:
		{
			title: unknown;
		};
	};
	return {
		encoding,
		title: body.info.title,
	};
}

describe("API compression", () =>
{
	it("gzips a JSON API response when the client accepts gzip, and sends it as-is otherwise", async () =>
	{
		const title = (await get()).title;
		await expect(Promise.all([get("gzip, deflate, br"), get()])).resolves.toStrictEqual([
			{
				encoding: "gzip",
				title,
			},
			{
				encoding: null,
				title,
			},
		]);
	});
});
