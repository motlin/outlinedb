import type {OAuthStore} from "./oauth-store";
import type {UserStore} from "./user-store";

declare global
{
	/** The classes behind the Durable Object bindings, which the generated worker-configuration.d.ts can't infer: cloudflare.config.ts names the Worker by path. */
	interface Env
	{
		USER_STORE: DurableObjectNamespace<UserStore>;
		OAUTH_STORE: DurableObjectNamespace<OAuthStore>;
	}
}
