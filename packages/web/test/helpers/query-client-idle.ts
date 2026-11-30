import type {QueryClient} from "@tanstack/react-query";

/**
 * Resolves once no mutation is pending and no query is fetching. It rechecks on every query and mutation cache event, the moments that count can change, rather than polling against a deadline, so a loaded machine only makes it slower, never fails it.
 */
export async function queryClientIdle(queryClient: QueryClient): Promise<void>
{
	const idle = (): boolean => queryClient.isMutating() + queryClient.isFetching() === 0;
	if (idle())
	{
		return;
	}
	await new Promise<void>((resolve) =>
	{
		const check = (): void =>
		{
			if (idle())
			{
				stopQueries();
				stopMutations();
				resolve();
			}
		};
		const stopQueries = queryClient.getQueryCache().subscribe(check);
		const stopMutations = queryClient.getMutationCache().subscribe(check);
	});
}
