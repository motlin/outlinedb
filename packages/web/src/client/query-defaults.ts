import {redirectToLogin} from "./auth/login-redirect.js";
import {RequestStatusError} from "./request-error.js";
import {shareById} from "./structural-sharing.js";

/** The query and mutation caches' `onError`: a 401 means the session ended, so the user goes to login. */
export function redirectOnAuthError(error: Error): void
{
	if (error instanceof RequestStatusError && error.status === 401)
	{
		redirectToLogin();
	}
}

/**
 * Nothing retries on its own. A failed read reaches its screen's error state on the first error, and the user retries
 * from there; create and move POSTs are not idempotent, so a mutation retry could also duplicate the write. Cached
 * lists share their unchanged rows by id (`shareById`), so a row a write did not touch keeps its object.
 */
export const queryClientDefaults =
{
	queries:
	{
		structuralSharing: shareById,
		staleTime: 1000 * 60,
		refetchOnWindowFocus: false,
		retry: false,
	},
	mutations:
	{
		retry: false,
	},
};
