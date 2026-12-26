type FakeFetch = (url: string, init?: RequestInit) => Promise<Response>;

interface BatchedWrite
{
	op: string;
	input: Record<string, unknown>;
}

function post(url: string, body: object): [url: string, init: RequestInit]
{
	return [
		url,
		{
			method: "POST",
			body: JSON.stringify(body),
		},
	];
}

/** The REST request that does what one write of a batch does. */
function requestFor({op, input}: BatchedWrite): [url: string, init: RequestInit]
{
	const {id, ...rest} = input;
	const row = `/api/v1/nodes/${String(id)}`;
	switch (op)
	{
		case "nodes.create":
			return post("/api/v1/nodes", input);
		case "nodes.update":
			return post(row, rest);
		case "nodes.moveOne":
			return post(`${row}/move`, rest);
		case "nodes.move":
			return post("/api/v1/nodes/move", input);
		case "nodes.delete":
			return [
				row,
				{
					method: "DELETE",
				},
			];
		default:
			return post(`${row}/${op.replace("nodes.", "")}`, rest);
	}
}

/** Lets a fake server that knows only the single-write routes answer `POST /api/v1/nodes/batch`, one write at a time. */
export function answeringBatches(fetchOne: FakeFetch): FakeFetch
{
	return async (url, init) =>
	{
		if (url !== "/api/v1/nodes/batch")
		{
			return fetchOne(url, init);
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the client under test wrote this body
		const {writes} = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as
		{
			writes: BatchedWrite[];
		};
		const results: object[] = [];
		for (const write of writes)
		{
			// oxlint-disable-next-line no-await-in-loop -- the server runs a batch's writes in order
			const response = await fetchOne(...requestFor(write));
			// oxlint-disable-next-line no-await-in-loop -- as above
			const body: unknown = await response.json();
			results.push(
				response.ok
					?
						{
							ok: true,
							value: body,
						}
					:
						{
							ok: false,
							status: response.status,
							body,
						},
			);
		}
		return Response.json(
			{
				results,
			},
		);
	};
}
