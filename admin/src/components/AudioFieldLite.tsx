/**
 * 精简包（VITE_FULL_PACK=false）的音效字段：
 * 不读音频清单、不试听，退化成手填 `audio/xxx.wav` 路径。
 */
import { Field, Input } from "./ui";

export function AudioField({
  label,
  hint,
  value,
  onChange,
  disabled = false,
  placeholder = "audio/skill-1000.wav",
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (path: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <Field label={label} hint={hint ?? "音频路径手填（精简包不带素材预览）"}>
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        disabled={disabled}
      />
    </Field>
  );
}
