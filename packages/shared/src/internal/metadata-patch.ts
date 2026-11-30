import {z} from "zod";

/** One Immer patch, the format upstream uses for `metadataPatches` on `edit` ops. */
export type MetadataPatch =
	|
	  {
			op: "add" | "replace";
			path: string[];
			value: unknown;
	  }
	|
	  {
			op: "remove";
			path: string[];
	  };

const PatchPathSchema = z.array(z.union([z.string(), z.number()]).transform(String));

/** One logged `metadataPatches` entry, read leniently (numeric path keys become strings) into a {@link MetadataPatch}. */
export const MetadataPatchSchema = z.union([
	z
		.object(
			{
				op: z.literal("remove"),
				path: PatchPathSchema,
			},
		)
		.transform((patch): MetadataPatch => (
		{
			op: patch.op,
			path: patch.path,
		})),
	z
		.object(
			{
				op: z.enum(["add", "replace"]),
				path: PatchPathSchema,
				value: z.unknown(),
			},
		)
		.transform((patch): MetadataPatch => (
		{
			op: patch.op,
			path: patch.path,
			value: patch.value,
		})),
]);

export interface MetadataPatchSet
{
	patches: MetadataPatch[];
	inverse: MetadataPatch[];
}

type MetadataObject = Record<string, unknown>;

function isObject(value: unknown): value is MetadataObject
{
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nest(path: string[], value: unknown): unknown
{
	return path.reduceRight<unknown>(
		(inner, key) => (
		{
			[key]: inner,
		}),
		value,
	);
}

/**
 * Build the Immer patches that set `path` to `value` in `metadata` (or delete it when `value` is undefined),
 * the way upstream's `setWith(metadata, path, value, Object)` inside `produce` would.
 *
 * A missing or non-object intermediate yields ONE patch of the full nested object at that level.
 * Array values throw, because upstream silently drops patch batches holding arrays.
 */
export function buildMetadataPatches(metadata: MetadataObject, path: string[], value: unknown): MetadataPatchSet
{
	if (path.length === 0)
	{
		throw new TypeError("metadata path must not be empty");
	}
	if (Array.isArray(value))
	{
		throw new TypeError("array metadata is not supported");
	}

	let current: MetadataObject = metadata;
	for (const [depth, key] of path.entries())
	{
		const prefix = path.slice(0, depth + 1);
		const isLeaf = depth === path.length - 1;
		const exists = Object.hasOwn(current, key);
		const existing = current[key];

		if (isLeaf || !isObject(existing))
		{
			if (value === undefined)
			{
				if (!isLeaf || !exists)
				{
					return {
						patches: [],
						inverse: [],
					};
				}
				return {
					patches: [
						{
							op: "remove",
							path: prefix,
						},
					],
					inverse: [
						{
							op: "add",
							path: prefix,
							value: existing,
						},
					],
				};
			}
			const next = nest(path.slice(depth + 1), value);
			if (!exists)
			{
				return {
					patches: [
						{
							op: "add",
							path: prefix,
							value: next,
						},
					],
					inverse: [
						{
							op: "remove",
							path: prefix,
						},
					],
				};
			}
			if (isLeaf && Object.is(existing, value))
			{
				return {
					patches: [],
					inverse: [],
				};
			}
			return {
				patches: [
					{
						op: "replace",
						path: prefix,
						value: next,
					},
				],
				inverse: [
					{
						op: "replace",
						path: prefix,
						value: existing,
					},
				],
			};
		}
		current = existing;
	}
	throw new Error("unreachable");
}

/** One metadata value to set at `path`, or to remove when `value` is undefined. */
export interface MetadataChange
{
	path: string[];
	value: unknown;
}

/**
 * Build the patches for several changes applied in order, as one `produce`
 * would: each change is built against the result of the ones before it, and
 * the inverse patches undo them in reverse order.
 *
 * Like Immer, a value that an earlier change added or replaced whole goes out
 * as that one patch carrying its final value: workflowy.com does not apply a
 * later patch inside an object an earlier patch of the same edit created.
 */
export function buildMetadataChanges(metadata: MetadataObject, changes: MetadataChange[]): MetadataPatchSet
{
	const entries: MetadataPatchSet[] = [];
	let current = metadata;
	for (const change of changes)
	{
		const set = buildMetadataPatches(current, change.path, change.value);
		current = applyMetadataPatches(current, set.patches);
		const [patch] = set.patches;
		if (patch === undefined)
		{
			continue;
		}
		const holder = entries.find(
			({patches: [earlier]}) =>
				earlier !== undefined && earlier.op !== "remove" && isPrefix(earlier.path, patch.path),
		);
		if (holder === undefined)
		{
			entries.push(set);
			continue;
		}
		const [earlier] = holder.patches;
		if (earlier === undefined || earlier.op === "remove")
		{
			throw new Error("unreachable");
		}
		const exists = valueAt(current, earlier.path);
		if (!exists.found)
		{
			// The change removed the very value an earlier one wrote: an add leaves nothing, a replace becomes a remove.
			const [undo] = holder.inverse;
			const replaced = earlier.op === "replace" && undo !== undefined && undo.op !== "remove";
			holder.patches = replaced
				? [
						{
							op: "remove",
							path: earlier.path,
						},
					]
				: [];
			holder.inverse = replaced
				? [
						{
							op: "add",
							path: earlier.path,
							value: undo.value,
						},
					]
				: [];
			continue;
		}
		holder.patches = [
			{
				op: earlier.op,
				path: earlier.path,
				value: structuredClone(exists.value),
			},
		];
	}
	return {
		patches: entries.flatMap(({patches}) => patches),
		inverse: entries.toReversed().flatMap(({inverse}) => inverse),
	};
}

function isPrefix(prefix: string[], path: string[]): boolean
{
	return prefix.length <= path.length && prefix.every((key, index) => path[index] === key);
}

function valueAt(
	metadata: MetadataObject,
	path: string[],
):
	|
	  {
			found: true;
			value: unknown;
	  }
	|
	  {
			found: false;
	  }
{
	let current: unknown = metadata;
	for (const key of path)
	{
		if (!isObject(current) || !Object.hasOwn(current, key))
		{
			return {
				found: false,
			};
		}
		current = current[key];
	}
	return {
		found: true,
		value: current,
	};
}

/** Apply Immer patches to a copy of `metadata`; the input is never mutated. */
export function applyMetadataPatches(metadata: MetadataObject, patches: MetadataPatch[]): MetadataObject
{
	const result = structuredClone(metadata);
	for (const patch of patches)
	{
		const parentPath = patch.path.slice(0, -1);
		const [leaf] = patch.path.slice(-1);
		if (leaf === undefined)
		{
			throw new TypeError("metadata patch path must not be empty");
		}
		let parent: MetadataObject = result;
		for (const key of parentPath)
		{
			const child = parent[key];
			if (!isObject(child))
			{
				throw new Error(`metadata patch path ${JSON.stringify(patch.path)} has no parent object`);
			}
			parent = child;
		}
		if (patch.op === "remove")
		{
			Reflect.deleteProperty(parent, leaf);
		}
		else
		{
			parent[leaf] = structuredClone(patch.value);
		}
	}
	return result;
}
