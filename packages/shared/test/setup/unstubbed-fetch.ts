/**
 * A fetch that no test stubbed would send real HTTP: from a Node test to workflowy.com or another host, so a stalled connection hangs the test to its timeout; from a DOM test, whose page sits at http://localhost:3000/, to whatever listens on the developer's port 3000. Either way the result would depend on something outside the test. Replace the global fetch with one that rejects and names the request instead, and fail the test that sent it even when the code under test catches the rejection. A test's own `vi.stubGlobal("fetch", ...)` replaces this one, and unstubbing puts it back.
 *
 * A request sent after a test's hooks ran, from a timer or a save its cleanup started, fails the next test in the file instead; one sent after the file's last test only rejects.
 */
import {afterEach} from "vite-plus/test";

const unstubbed: string[] = [];

/** A DOM test's same-origin request reads as its path; a Node test has no page, so its request reads as the full URL. */
function describeRequest(input: RequestInfo | URL, init?: RequestInit): string
{
	const method = init?.method ?? (input instanceof Request ? input.method : "GET");
	const page = typeof location === "undefined" ? undefined : location.href;
	const url = new URL(input instanceof Request ? input.url : input, page);
	const target = page !== undefined && url.origin === location.origin ? `${url.pathname}${url.search}` : url.href;
	return `${method.toUpperCase()} ${target}`;
}

globalThis.fetch = async (input, init) =>
{
	const request = describeRequest(input, init);
	unstubbed.push(request);
	return Promise.reject(new Error(`unstubbed fetch in a test: ${request}`));
};

afterEach(() =>
{
	if (unstubbed.length > 0)
	{
		throw new Error(`unstubbed fetch in a test: ${unstubbed.splice(0).join(", ")}`);
	}
});
