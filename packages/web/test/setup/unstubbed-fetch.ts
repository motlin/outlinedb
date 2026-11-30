/**
 * A DOM test's page sits at http://localhost:3000/, so a fetch the test forgot to stub would send real HTTP to whatever listens on the developer's port 3000, and the result would depend on that. Replace the window's fetch with one that rejects and names the request instead, and fail the test that sent it even when the app catches the rejection. A test's own `vi.stubGlobal("fetch", ...)` replaces this one, and unstubbing puts it back.
 *
 * A request sent after a test's hooks ran, from a timer or a save its cleanup started, fails the next test in the file instead; one sent after the file's last test only rejects.
 */
import {afterEach} from "vite-plus/test";

const unstubbed: string[] = [];

function describeRequest(input: RequestInfo | URL, init?: RequestInit): string
{
	const method = init?.method ?? (input instanceof Request ? input.method : "GET");
	const url = new URL(input instanceof Request ? input.url : input, location.href);
	const target = url.origin === location.origin ? `${url.pathname}${url.search}` : url.href;
	return `${method.toUpperCase()} ${target}`;
}

globalThis.fetch = async (input, init) =>
{
	const request = describeRequest(input, init);
	unstubbed.push(request);
	return Promise.reject(new Error(`unstubbed fetch in a DOM test: ${request}`));
};

afterEach(() =>
{
	if (unstubbed.length > 0)
	{
		throw new Error(`unstubbed fetch in a DOM test: ${unstubbed.splice(0).join(", ")}`);
	}
});
