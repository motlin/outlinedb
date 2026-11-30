import {useRemoveTagColor, useSetTagColor, useTagColors} from "../hooks/use-tag-colors.js";
import {TagColorPicker} from "./tag-color-picker.js";
import type {TagColorName} from "./tag-color-picker.js";

interface RestingTagColorPickerProps
{
	tag: string;
	top: number;
	left: number;
	onClose: () => void;
}

/** The tag color picker with its color mutations, mounted only while open so a resting row holds none of them. */
export function RestingTagColorPicker({tag, top, left, onClose}: RestingTagColorPickerProps)
{
	const tagColors = useTagColors();
	const setTagColorMutation = useSetTagColor();
	const removeTagColorMutation = useRemoveTagColor();
	return (
		<TagColorPicker
			currentColor={tagColors[tag.toLowerCase()]}
			left={left}
			onClose={onClose}
			onRemove={() =>
			{
				removeTagColorMutation.mutate(tag);
				onClose();
			}}
			onSelect={(color: TagColorName) =>
			{
				setTagColorMutation.mutate(
					{
						name: tag,
						color,
					},
				);
				onClose();
			}}
			top={top}
		/>
	);
}
