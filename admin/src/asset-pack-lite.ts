/**
 * 精简包（VITE_FULL_PACK=false）的素材模块占位：
 * 空路由 + 空菜单，让 App.tsx / Layout.tsx 零分支地剔除全部素材工作台与预览页。
 */
import type { ReactNode } from "react";
import type { NavBranch, NavLeaf } from "./nav-types";

export const assetTopRoutes: Array<{ path: string; element: ReactNode }> = [];
export const assetRoutes: Array<{ path: string; element: ReactNode }> = [];
export const assetNavSections: NavBranch[] = [];
export const assetNavEffectItems: NavLeaf[] = [];
export const assetNavAudioSections: NavBranch[] = [];
