/**
 * 成长线共享逻辑（数据格式化 / 状态切换 / 外显动画数据）
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 *
 * #2275 静态件收敛：卡片 / 徽记 / 属性列表 / 动画槽位 / 总览卡 / 空态文字
 * 全部烘进各自 prefab（Card / WardrobeCard / *UpgradeDialog / BasicRole），
 * 本文件只留数据驱动逻辑；缺 prefab 节点一律 fail-fast，不再手拼兜底。
 */

import { isValid, Layout, Node, Size, type Color } from "cc";
import AnimationHelper from ".././AnimationHelper";
import { getTitleLevel } from "../../../configs/game-config";
import type { SoulLevelConfig } from "../../../types/soul";

  /** 属性值文案：数值直接显示，区间属性显示为「min ~ max」 */
export function formatSoulAttributeValue(value: number | [number, number]) {
    return typeof value === "number" ? `${value}` : `${value[0]} ~ ${value[1]}`;
  }

  /** 下一级增量文案：数值「+N」，区间「+min~+max」（数值/区间混用时按区间补齐两侧） */
export function formatSoulAttributeDiff(current: number | [number, number], next: number | [number, number]) {
    if (typeof current === "number" && typeof next === "number") return `+${next - current}`;
    const c = typeof current === "number" ? [current, current] : current;
    const n = typeof next === "number" ? [next, next] : next;
    return `+${n[0] - c[0]}~+${n[1] - c[1]}`;
  }

  /**
   * 在**已摆好的战魂节点**上更新动画数据（#2179）
   *
   * 战魂节点 soul_show 由 BasicRole.prefab 摆好（位置/尺寸/缩放/锚点全是用户调好的 UI），
   * 这里只按佩戴档加载并循环播放帧数据 —— 不 setScale / setPosition / setContentSize，
   * 一个 UI 属性都不碰。换档时 addClip 同名覆盖（见 AnimationHelper.play），可重复调用。
   *
   * @param node prefab 里摆好的 soul_show 节点
   * @param config 当前佩戴档配置（含动画路径与帧率）
   */
  export function applySoulShow(node: Node, config: SoulLevelConfig): void {
    if (!isValid(node, true)) return;
    AnimationHelper.loadLoopFrames(config.animation).then((frames) => {
      if (!isValid(node, true) || !frames.length) return;
      AnimationHelper.playLoopWithFrames("soul_stand", node, frames, config.animationFrameRate);
    });
  }

  /** 名牌外显槽位契约：siblingIndex / 占位尺寸只作记录，摆位与尺寸唯一来源仍是 BasicRole.prefab */
  export const TITLE_SHOW = { siblingIndex: 0, size: new Size(260, 140) };

  /**
   * 挂载/更新称号名牌（#2178 复用节点、只更新数据；#2275 缺件 fail-fast）
   *
   * 用户手改 BasicRole.prefab 后，title_show 节点的位置/尺寸/锚点/默认帧都是摆好的 UI，
   * 代码绝不能摘下来重建。这里只在该节点上重播对应档位的动画帧
   * （addClip 同名覆盖，见 AnimationHelper.play），tier<=0 时只切 active=false 隐藏。
   * 宿主下没有 title_show（老结构 / prefab 改坏）直接抛错，不再回退新建。
   */
  export function mountTitleShow(head: Node, tier: number): Node | null {
    const existing = head.getChildByName("title_show");
    if (!existing || !isValid(existing, true)) {
      throw new Error("[title-show] BasicRole prefab missing title_show (fail fast)");
    }
    const hidden = !Number.isFinite(tier) || tier <= 0;
    const config = hidden ? null : getTitleLevel(tier);

    existing.active = !hidden && !!config;
    if (config) {
      AnimationHelper.loadLoopFrames(config.animation).then((frames) => {
        if (!isValid(existing, true) || !frames.length) return;
        AnimationHelper.playLoopWithFrames("title_loop", existing, frames, config.animationFrameRate);
      });
    }
    return existing.active ? existing : null;
  }

  /**
   * 头顶栏内容变更后强制重排（#2175）
   *
   * Cocos Layout 的排布结果默认下一帧才更新（引擎注释：除非手动 updateLayout）。
   * prefab 化后 head 的 Layout 在反序列化时已按初始子件排好，运行时切称号/血条
   * 若不手动重排，新子件会堆在旧位置 —— 只做数据驱动的重排，不新建 / 不改几何。
   */
  export function reflowHead(head: Node): void {
    head.getComponent(Layout)?.updateLayout(true);
  }

  /**
   * 切「烘进 prefab 的三态按钮」：每态是一枚完整的静态按钮节点（文案 / 灰底 / 几何全在 prefab），
   * 运行时只切 active —— 不再对同一节点 setText 覆盖静态词。
   *
   * 缺任一态引用直接 fail-fast（不留手拼兜底）；key 集合必须与 prefab 烘的态一一对应。
   */
export function activateGrowthButtonState(states: Record<string, Node | null>, active: string, tag: string): void {
    if (!(active in states)) {
      throw new Error(`[${tag}] unknown three-state button state: ${active} (fail fast)`);
    }
    for (const key of Object.keys(states)) {
      const node = states[key];
      if (!node || !isValid(node)) {
        throw new Error(`[${tag}] prefab missing three-state button ${key} (fail fast)`);
      }
      node.active = key === active;
    }
  }

  //#region 总览弹窗零件（#1406 双槽位：称号总览 / 元神总览）

  /** 总览卡片右缘徽标形态：佩戴 pill / 生效 pill / 已获得圆点 / 无（未获得与空卡） */
export type WardrobeBadge = "wear" | "effective" | "dot" | null;

  /**
   * 总览左列表卡片样式契约（configs growth.ts 的 wardrobeCardList 同形状，两窗共用一份）
   *
   * #2275 起样式唯一来源是 WardrobeCard.prefab，本接口只作历史数据形状记录，
   * 运行时不再按它建节点 / 绘制；新增字段请先改 prefab。
   */
export interface WardrobeCardSpec {
    cardSize: Size;
    radius: number;
    stepSize: number;
    stepFontSize: number;
    cardFontSize: number;
    pillFontSize: number;
    pillSize: Size;
    dotSize: number;
    fill: Color;
    fillSelected: Color;
    borderColor: Color;
    borderSelected: Color;
    selectedColor: Color;
    lockedColor: Color;
    noneColor: Color;
    stepRing: Color;
    stepFill: Color;
    stepText: Color;
    stepFillSelected: Color;
    stepTextSelected: Color;
    wearPillFill: Color;
    wearPillText: Color;
    effPillBorder: Color;
    effPillText: Color;
    dotColor: Color;
  }

  /** 差值方向：升（jade）/ 降（朱红）/ 持平（text-4）—— 总览属性对比按方向三色（稿 .diff.up/.down/.flat） */
export type WardrobeDiffTone = "up" | "down" | "flat";

  /**
   * 属性对比差值（所选档 − 生效档）：数值「+N / −N / ±0」、区间「+a~b / −a~b」
   * 区间两侧同号时合并符号（稿 `+3~4`），异号时逐个带号（如 `+1~-1`，回看跨界档才会出现）。
   */
export function wardrobeDiff(current: number | [number, number], baseline: number | [number, number]): { text: string; tone: WardrobeDiffTone } {
    if (typeof current === "number" && typeof baseline === "number") {
      const d = current - baseline;
      return { text: d === 0 ? "±0" : d > 0 ? `+${d}` : `-${-d}`, tone: d > 0 ? "up" : d < 0 ? "down" : "flat" };
    }
    const c = typeof current === "number" ? [current, current] : current;
    const b = typeof baseline === "number" ? [baseline, baseline] : baseline;
    const d0 = c[0] - b[0];
    const d1 = c[1] - b[1];
    const tone: WardrobeDiffTone = d0 + d1 > 0 ? "up" : d0 + d1 < 0 ? "down" : "flat";
    if (d0 === 0 && d1 === 0) return { text: "±0", tone };
    if (d0 >= 0 && d1 >= 0) return { text: `+${d0}~${d1}`, tone };
    if (d0 <= 0 && d1 <= 0) return { text: `-${-d0}~${-d1}`, tone };
    return { text: `${d0 > 0 ? "+" : "-"}${Math.abs(d0)}~${d1 > 0 ? "+" : "-"}${Math.abs(d1)}`, tone };
  }

  //#endregion
