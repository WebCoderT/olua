/**
 * 角色与 HUD 的非 UI 零件（#2276 运行时 UI 收敛后）
 *
 * 静态 UI 工厂已全部下线：角色预览 / 升级角标 / 矢量条 / 头顶信息 / 圆点 / 服装武器节点
 * 都由 prefab 持有，运行时只允许 instantiate + View 数据接口。这里只保留动画播放、状态
 * 文案、常量与类型 —— 它们不是静态几何，按 #2213 P1 第二批要求原样保留。
 */

import { Animation, isValid, Node, Size, Vec2 } from "cc";
import AnimationHelper from ".././AnimationHelper";
import { getText } from "../../../configs/texts";
import { BottomNavItem } from "../../../configs/bottomNav";
import { SpeedRate } from "../../../types/animation";
import { getRankLevel } from "../../../configs/game-config";
import { T } from "../../../configs/hudLayout";
import { roleBody } from "../../../configs/role";

/** 角色名称样式（历史数据常量；静态标签已烘进 BasicRole.prefab） */
export const ROLE_NAME_STYLE = {
  position: new Vec2(0, roleBody.size.height / 2),
  size: new Size(100, 12),
  fontSize: T.fontSize.f10,
  color: T.text[1],
};

/** 底部功能按钮（数据见 configs/bottomNav.bottomNavItems，这里补上点击回调——回调是代码不是配置） */
export interface BottomNavButtonConfig extends BottomNavItem {
  /** 点击回调 */
  onClick: () => void;
}

/**
 * 重播一个循环动画：**装过就直接 play**，没装过才走 AnimationHelper 装载
 *
 * 反复点选会让 `playLoopAtlas` 每次都 `addClip` 一遍 —— 同一别名会不断 new 出新的
 * AnimationState（片段是缓存共享的，状态不是），点几十次就攒几十份。所以这里先看节点上
 * 有没有这个片段：有就只重新 `play`（从头播），没有才装载。
 */
export function replayRoleLoop(node: Node, alias: string, atlasSrc: string, frameRate: number) {
  const animate = node.getComponent(Animation);
  if (animate?.getState(alias)) {
    animate.play(alias);
    return;
  }
  AnimationHelper.playLoopAtlas(alias, node, atlasSrc, frameRate);
}

/**
 * 头顶军衔红字的文案（未授衔返回空串；授衔后按 configs/texts 的 label_rank_head 模板套上军衔名）
 */
export function getRankHeadText(rank: number): string {
  const config = getRankLevel(rank);
  return config ? getText("label_rank_head", { rank: config.label }) : "";
}

/**
 * 使用角色动画（按游戏配置 roleAnimationMap 切割帧动画）
 * @param name 首次播放动画名称
 * @param node 播放动画的节点
 * @param dirSrc 动画帧存放的文件夹
 * @param speedRate 速度倍率
 * @param onReady 片段装上并起播后的回调（同步就绪立即回调、异步装载完成回调）
 * @param isStale 异步装载完成后的作废判断（见 AnimationHelper.useManyNameAnimation）
 */
export function useRoleAnimation(name: string, node: Node, dirSrc: string, speedRate: SpeedRate, onReady?: () => void, isStale?: () => boolean) {
  return AnimationHelper.useRoleAnimation(name, node, dirSrc, speedRate, onReady, isStale);
}

/**
 * 使用怪物动画（按游戏配置 monsterAnimation 切割帧动画）
 * @param name 首次播放动画名称
 * @param node 播放动画的节点
 * @param dirSrc 动画帧存放的文件夹
 * @param speedRate 速度倍率
 */
export function useMonsterAnimation(name: string, node: Node, dirSrc: string, speedRate: SpeedRate) {
  return AnimationHelper.useMonsterAnimation(name, node, dirSrc, speedRate);
}

/** 预览节点是否仍在场景里（异步帧装载完成后的作废判断） */
export function isRolePreviewValid(node: Node): boolean {
  return isValid(node, true);
}
