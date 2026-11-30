import {friendlyPrefix} from "@outlinedb/shared";
import type {FriendlyDayName} from "@outlinedb/shared";

/** The local date a `YYYYMMDD` (day or week) / `YYYYMM00` / `YYYY0000` calendar dateId starts on. */
export function calendarPageDate(pageDateId: number): Date
{
	const month = Math.floor(pageDateId / 100) % 100;
	return new Date(Math.floor(pageDateId / 10_000), Math.max(month, 1) - 1, Math.max(pageDateId % 100, 1));
}

/** Upstream's `Yesterday` / `Today` / `Tomorrow` for a day page's `YYYYMMDD` dateId, or null on any other day. */
export function friendlyDayPrefix(dayDateId: number, now: Date): FriendlyDayName | null
{
	return friendlyPrefix(calendarPageDate(dayDateId), now);
}
