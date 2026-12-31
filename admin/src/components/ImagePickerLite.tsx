/**
 * 精简包（VITE_FULL_PACK=false）的图标字段：
 * 没有图片清单、没有选择器弹窗、没有帧动画预览，退化成手填资源路径的输入框。
 * 与 ImagePicker.tsx 导出同签名，供数值配置页继续填写 `icon` / `animation` 字段。
 */
import { Field, Input } from "./ui";

export type ImagePickMode = "image" | "atlas";

export function loadImageCatalog(): Promise<{ images: string[]; source: "list" | "manifest" }> {
  return Promise.resolve({ images: [], source: "manifest" });
}

export function invalidateImageCatalog(): void { /* 精简包无清单 */ }

export function ImagePicker(): null {
  return null;
}

export function IconField({
  label,
  hint,
  value,
  onChange,
  placeholder,
  disabled = false,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (path: string) => void;
  rootDir?: string;
  mode?: ImagePickMode;
  placeholder?: string;
  pickerTitle?: string;
  pickLabel?: string;
  atlasKeys?: string[];
  leafName?: string;
  tileSize?: number;
  ext?: "png" | "jpg";
  disabled?: boolean;
}) {
  return (
    <Field label={label} hint={hint ?? "资源路径手填（精简包不带素材预览）"}>
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        disabled={disabled}
      />
    </Field>
  );
}
