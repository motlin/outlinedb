/**
 * DOM files share a worker in which @tanstack/react-query stays loaded while our modules are re-evaluated. A file that never imports app.js would otherwise arm query timers through TanStack's default provider, and the next file that does would switch providers after those calls, which TanStack logs as an error. Installing the page's provider before every file means TanStack only ever sees the one instance kept on globalThis, as a real page does.
 */
import {installCoalescingTimeoutProvider} from "../../src/client/coalescing-timers.js";

installCoalescingTimeoutProvider();
