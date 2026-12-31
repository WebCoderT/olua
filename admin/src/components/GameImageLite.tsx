/**
 * 精简包（VITE_FULL_PACK=false）的游戏素材显示组件：
 * 不发 /game-resources 请求、不解析 plist，统一显示「无图」占位，保持列表布局不跳动。
 * 与 GameImage.tsx 导出同签名。
 */
import type { ReactNode } from "react";

export const GAME_RES_ROOT = "/game-resources";

export function gameResUrl(path: string, ext: "png" | "jpg" = "png"): string {
  return `${GAME_RES_ROOT.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}.${ext}`;
}

function NoImage({ size }: { size: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded border border-line bg-surface-2/60 text-[10px] text-ink-6"
      style={{ width: size, height: size }}
    >
      无图
    </span>
  );
}

export function Lightbox({ children }: { alt?: string; onClose: () => void; children: ReactNode }) {
  return <>{children}</>;
}

export function Zoomable({ children }: { alt?: string; onZoom: () => void; children: ReactNode }) {
  return <>{children}</>;
}

export function GameIcon({
  size = 40,
}: {
  path: string;
  alt?: string;
  size?: number;
  zoomable?: boolean;
  ext?: "png" | "jpg";
}) {
  return <NoImage size={size} />;
}

export type FirstFrame = { image: HTMLImageElement; x: number; y: number; w: number; h: number; rotated: boolean };

export function loadImage(url: string): Promise<HTMLImageElement> {
  return Promise.reject(new Error(`精简包不读取素材：${url}`));
}

export function loadFirstFrame(_atlasPath: string): Promise<FirstFrame | null> {
  return Promise.resolve(null);
}

export function GameFrame({ size = 40 }: { atlas: string; alt?: string; size?: number; zoomable?: boolean }) {
  return <NoImage size={size} />;
}
