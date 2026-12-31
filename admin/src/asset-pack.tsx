/**
 * 「完整素材功能」模块包（VITE_FULL_PACK=true 时参与构建）
 *
 * 这里集中收拢**纯素材工作台与预览页**的路由和菜单：
 * - 对齐工作台（装备 / 内观 / 怪物）与组件试衣间
 * - 装备边框 / 背景、界面特效、音效配置
 *
 * VITE_FULL_PACK=false 时，vite.config.ts 会把本文件整体替换为 asset-pack-lite.ts
 * （空路由 + 空菜单），这些页面及其依赖的图集/对齐代码不会进入 admin/dist，
 * 安装包也随之不附 `client/assets/resources`。数值配置页（装备 / 物品 / 技能等）
 * 照常保留，图标列显示「无图」、图标字段退化成手填路径。
 */
import type { ReactNode } from "react";
import { PERMISSION } from "./api";
import type { NavBranch, NavLeaf } from "./nav-types";
import { AudioSettingsPage } from "./pages/AudioSettingsPage";
import { EquipmentBordersPage, EquipmentBackgroundPage } from "./pages/EquipmentAppearanceKindPage";
import { EquipAlignPage } from "./pages/EquipAlignPage";
import { EquipInAlignPage } from "./pages/EquipInAlignPage";
import { LegendPreviewPage } from "./pages/LegendPreviewPage";
import { MonsterAlignPage } from "./pages/MonsterAlignPage";
import { UiEffectsPage } from "./pages/UiEffectsPage";

/** 免登录的顶层路由（试衣间） */
export const assetTopRoutes: Array<{ path: string; element: ReactNode }> = [
  { path: "/legend-preview", element: <LegendPreviewPage /> },
];

/** 需登录的子路由（权限统一由 App.tsx 的 RequirePermission 判定） */
export const assetRoutes: Array<{ path: string; element: ReactNode }> = [
  { path: "equipment-borders", element: <EquipmentBordersPage /> },
  { path: "equipment-backgrounds", element: <EquipmentBackgroundPage /> },
  { path: "equip-align", element: <EquipAlignPage /> },
  { path: "equip-in-align", element: <EquipInAlignPage /> },
  { path: "monster-align", element: <MonsterAlignPage /> },
  { path: "ui-effects", element: <UiEffectsPage /> },
  { path: "audio", element: <AudioSettingsPage /> },
];

/** 插入「装备与物品」组的子小节 */
export const assetNavSections: NavBranch[] = [
  {
    label: "对齐工作台",
    children: [
      { to: "/equip-align", label: "装备对齐", permission: PERMISSION.GAME_CONFIG_READ },
      { to: "/equip-in-align", label: "内观对齐", permission: PERMISSION.GAME_CONFIG_READ },
      { to: "/monster-align", label: "怪物对齐", permission: PERMISSION.GAME_CONFIG_READ },
    ],
  },
];

/** 插入「表现与特效 / 特效」小节的叶子 */
export const assetNavEffectItems: NavLeaf[] = [
  { to: "/ui-effects", label: "界面特效（升级与掉落）", permission: PERMISSION.GAME_CONFIG_READ },
  { to: "/equipment-borders", label: "装备边框特效", permission: PERMISSION.GAME_CONFIG_READ },
  { to: "/equipment-backgrounds", label: "装备详情背景特效", permission: PERMISSION.GAME_CONFIG_READ },
];

/** 插入「表现与特效」组的子小节（音效） */
export const assetNavAudioSections: NavBranch[] = [
  { label: "音效", children: [{ to: "/audio", label: "音效配置", permission: PERMISSION.GAME_CONFIG_READ }] },
];
