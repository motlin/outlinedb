/** A field of a parsed JSON value, which must be an object, as `Reflect.get` requires. */
export function field(value: unknown, key: string): unknown
{
	if (typeof value !== "object" || value === null)
	{
		throw new TypeError(`expected an object to read ${key} from, got ${JSON.stringify(value)}`);
	}
	return Reflect.get(value, key);
}
