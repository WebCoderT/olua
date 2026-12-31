/** 精简包（VITE_FULL_PACK=false）的图集清单占位：不请求服务端扫盘接口 */
export type AtlasKind = "title" | "soul";

export function atlasCatalogVersion(): number {
  return 0;
}

export function subscribeAtlasCatalog(_listener: () => void): () => void {
  return () => { /* 精简包无清单 */ };
}

export function atlasKeys(_kind: AtlasKind): string[] | null {
  return null;
}

export function atlasError(_kind: AtlasKind): string {
  return "";
}

export function ensureAtlasCatalog(): Promise<void> {
  return Promise.resolve();
}

export function refreshAtlasCatalog(): Promise<void> {
  return Promise.resolve();
}
