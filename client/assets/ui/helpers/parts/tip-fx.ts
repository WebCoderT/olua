/**
 * Tip 浮层与战斗反馈：错误提示 / 浮动提示 / 伤害飘字 / 技能提示 / 经验（含节流字段）
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 * 受击全屏红闪已删（#1176）：受击反馈只留伤害飘字。
 *
 * #2287：静态 UI 工厂全部收敛到 FloatingText / SkillEffect / StatusIcon 三份 prefab + View，
 * 本文件只留数据逻辑（合并窗口 / 文案渲染）、动态文案、摆位 / 计时与动画播放，
 * 不再 createNode / createLabel / createSprite / addComponent / setContentSize / 注入字号配色。
 */

import { isValid, Node, UIOpacity } from "cc";
import { getText, TextParams } from "../../../configs/texts";
import { StatusBadge } from "../../../types/status";
import { markClickThrough } from "../../utils/input/UiHit";
import LayerManager from "../../core/LayerManager";
import { uiTheme } from "../../../configs/theme";
import FloatingTextView from "../../components/common/FloatingTextView";
import SkillEffectView from "../../components/common/SkillEffectView";
import StatusIconView from "../../components/common/StatusIconView";
import { FloatScale, floatUpFade as opsFloatUpFade, restartTipVisual, placeNode } from "../../components/common/TipFxViewOps";

/**
 * 浮动提示样式（#1861 内联，原 configs/layout/hud.tipsLayout）：
 * 飘字的几何 / 字号 / 描边 / 配色已烘进 `FloatingText.prefab`（#2287），这里只导出动效时长与
 * 自动战斗提示点光参数给 Login / RoleSelector / AutoBattleTipView 复用 —— 飘字的动效账只有一份。
 */
export const TIPS = {
  messageMoveDuration: 0.5,
  errorMoveDuration: 0.3,
  messageFadeDuration: 3,
  errorFadeDuration: 1.5,
  autoTipDotGlowAlpha: 110,
};

/** 飘字落点 / 上浮目标（数据常量，供 View 层数据接口使用） */
const TIP_START_Y = 396;
const TIP_RISE_Y = 430;

/**
 * 飘字上浮 + 淡出 + 淡出完自毁（#1115 批次 4）：五处飘字共用这一段。
 * `opacity` 由 prefab 烘在根节点（#2287），运行时只改数值、不再 addComponent。
 * @param riseY 上浮的目标 y（局部坐标；调用方按「当前 y + riseDistance」或固定落点算好传入）
 */
function floatUpFade(node: Node, opacity: UIOpacity, riseDuration: number, riseY: number, fadeDuration: number, scale?: FloatScale) {
  opsFloatUpFade(node, opacity, riseDuration, riseY, fadeDuration, scale);
}
/** 字号缩放配置：单个飘字块（skill 等）写了 fontScale 就用它，否则用全局 uiTheme.floatingText.fontScale */
function fontScaleOf(style?: { riseDuration?: number; fontScale?: FloatScale }): FloatScale {
  return style?.fontScale ?? uiTheme.floatingText.fontScale;
}
/**
 * 飘字出生位置的随机抖动（像素）：在基准落点上下 / 左右随机偏一点，
 * 避免同一落点反复飘字完全重叠。幅度来自 `uiTheme.floatingText.spawnJitter`（左右 ±x、上下 ±y）。
 */
export function spawnJitterOffset(): { x: number; y: number } {
  const { x, y } = uiTheme.floatingText.spawnJitter;
  return {
    x: Math.round((Math.random() * 2 - 1) * x),
    y: Math.round((Math.random() * 2 - 1) * y),
  };
}

/**
 * 顶部普通飘字的合并窗口（毫秒）
 *
 * 自动拾取 → 自动使用 → 自动回收/元宝入账会在一秒内连着发好几条提示，
 * 每条各挂一份 prefab 实例、同一个落点排队飘，玩家看到的是一列「自动使用 5 件物品 /
 * 获得 100 元宝 / 获得 200 元宝」。窗口内到达的普通提示合并进当前那一条，
 * 重复内容累加成一句（见 mergeTipIntoActive），错误提示不走这条路（红的必须单独看见）。
 */
const TIP_MERGE_WINDOW_MS = 1500;
/** 一条合并飘字最多并列几组（再多就丢最早的，宁可少说一句也不让字缩到看不清） */
const TIP_MERGE_MAX_GROUPS = 3;
/** 同文案重复时允许累加的数值参数（等级 / 余额这类不能加） */
const TIP_SUM_PARAMS = ["count", "amount", "granted", "price", "used"];
/** 入账类提示合并后不再带道具名与余额，统一说合计（见 renderActiveTip） */
const TIP_BIND_GOLD_NAMES = new Set(["money_use_success_tip", "red_packet_use_success_tip"]);

interface TipGroup {
  /** 合并判据：固定文案用 key，直接给的文案用文本本身 */
  key: string;
  name: string;
  text: string;
  params?: TextParams;
  /** 同组到达次数 */
  repeat: number;
}

interface ActiveTip {
  view: FloatingTextView;
  groups: TipGroup[];
  tone: "message" | "error";
  startedAt: number;
}

/** 当前那一条普通飘字（错误飘字与伤害飘字不占这个槽） */
let activeTip: ActiveTip | null = null;

/** 同组判据：createTipText 共用 name=message_tip，只能按文本本身去重 */
function tipGroupKey(name: string, text: string): string {
  return name === "message_tip" ? `text:${text}` : `key:${name}`;
}

/** 把一条新提示并进当前飘字：同 key 累加数值参数，不同 key 追加一组 */
function mergeTipIntoActive(groups: TipGroup[], name: string, text: string, params?: TextParams) {
  const key = tipGroupKey(name, text);
  const found = groups.find((group) => group.key === key);
  if (found) {
    found.repeat += 1;
    if (found.params && params) {
      const left = found.params as Record<string, unknown>;
      const right = params as Record<string, unknown>;
      TIP_SUM_PARAMS.forEach((param) => {
        const a = Number(left[param]);
        const b = Number(right[param]);
        if (Number.isFinite(a) && Number.isFinite(b)) left[param] = a + b;
      });
    }
    return;
  }
  groups.push({ key, name, text, params: params ? { ...params } : undefined, repeat: 1 });
  if (groups.length > TIP_MERGE_MAX_GROUPS) groups.shift();
}

/** 合并后的最终文案：入账类重复时说合计，其余同 key 重复用「×N」 */
function renderActiveTip(groups: TipGroup[]): string {
  const parts = groups.map((group) => {
    if (TIP_BIND_GOLD_NAMES.has(group.name) && group.repeat > 1 && group.params) {
      const params = group.params as Record<string, unknown>;
      const value = Number(params.amount ?? params.granted ?? 0);
      return getText("tip_merged_bind_gold", { value });
    }
    if (group.repeat > 1 && group.name !== "message_tip" && group.params) {
      const hasSum = TIP_SUM_PARAMS.some((param) => Number.isFinite(Number((group.params as Record<string, unknown>)[param])));
      if (hasSum) return getText(group.name, group.params);
    }
    return group.repeat > 1 ? `${group.text} ×${group.repeat}` : group.text;
  });
  return parts.join(getText("tip_batch_separator"));
}

/** 重置一条飘字的动画：合并进新内容时上浮与淡出都从头算，玩家能读完再消失 */
function restartActiveTip(tip: ActiveTip) {
  const node = tip.view.node;
  const opacity = tip.view.getOpacity();
  restartTipVisual(
    node,
    opacity,
    TIP_START_Y,
    TIP_RISE_Y,
    TIPS.messageMoveDuration,
    TIPS.messageFadeDuration,
    fontScaleOf(),
    () => {
      if (activeTip === tip) activeTip = null;
    },
  );
}
/** 普通提示入口：同窗口内的提示合并到同一条；拾取成功不提示 */
function pushNormalTip(name: string, text: string, params?: TextParams) {
  // 防御性拦截：调用方已删 pickup_tip，这里再兜一层，免得以后有人把拾取飘字加回来
  if (name === "pickup_tip") return;
  const now = Date.now();
  if (
    activeTip &&
    isValid(activeTip.view.node) &&
    activeTip.tone === "message" &&
    now - activeTip.startedAt <= TIP_MERGE_WINDOW_MS
  ) {
    mergeTipIntoActive(activeTip.groups, name, text, params);
    const merged = renderActiveTip(activeTip.groups);
    activeTip.view.setText(merged);
    restartActiveTip(activeTip);
    return;
  }
  const jitter = spawnJitterOffset();
  const view = FloatingTextView.spawn("tip_message", text);
  placeNode(view.node, jitter.x, TIP_START_Y + jitter.y);
  markClickThrough(view.node);
  mountFloatingTip(view.node);
  activeTip = {
    view,
    groups: [{ key: tipGroupKey(name, text), name, text, params: params ? { ...params } : undefined, repeat: 1 }],
    tone: "message" as const,
    startedAt: now,
  };
  restartActiveTip(activeTip);
}

/**
 * 创建错误提示（红色飘字）
 * @param name 文案 key（configs/texts 的 uiTexts）
 * @param params 模板参数（文案里写 {key}，这里给值）
 */
export function createErrorTip(name: string, params?: TextParams) {
  createFloatingTip(name, getText(name, params), "error", TIPS.errorMoveDuration, TIPS.errorFadeDuration);
}

/** 错误提示（文案直接给定：服务端返回的提示语属于「数据」，不是界面固定文案） */
export function createErrorTipText(text: string) {
  createFloatingTip("error_tip", text, "error", TIPS.errorMoveDuration, TIPS.errorFadeDuration);
}

/**
 * 创建提示（普通飘字）
 * @param name 文案 key（configs/texts 的 uiTexts）
 * @param params 模板参数（文案里写 {key}，这里给值）
 *
 * 普通提示只飘字。第三参数保留位置仅为兼容历史调用方（以前传消息分类 / null），现已忽略。
 */
export function createTip(name: string, params?: TextParams, _category?: unknown) {
  pushNormalTip(name, getText(name, params), params);
}

/** 普通提示（文案直接给定：同上，用于服务端返回的提示语） */
export function createTipText(text: string, _category?: unknown) {
  pushNormalTip("message_tip", text);
}

/**
 * 错误飘字公共实现（红色，逐条独立，不与普通提示合并）
 *
 * 文案由调用方传入：登记在 configs/texts 的固定文案走 createTip / createErrorTip（内部 getText 取），
 * 服务端返回的动态文案走 createTipText / createErrorTipText —— 核心代码里仍然没有面向玩家的中文。
 * #2287：节点来自 FloatingText.prefab，`color` 只用来选红色 / 普通槽，字号配色不在这里注入。
 */
export function createFloatingTip(
    name: string,
    text: string,
    tone: "message" | "error",
    moveDuration: number,
    fadeDuration: number,
  ) {
    const view = FloatingTextView.spawn(tone === "error" ? "tip_error" : "tip_message", text);
    // 落点：屏幕正上方（目标面板正下方，间隙账见本文件 TIPS 注释，#1370）+ 出生随机抖动
    const jitter = spawnJitterOffset();
    placeNode(view.node, jitter.x, TIP_START_Y + jitter.y);
    // 描边烘在 prefab 的两个 tip 槽里（见 TIPS.outline / #457）：运行时不再加描边组件
    // 飘字是临时装饰（屏幕上方上浮 1~3 秒，拾取/提示时高频出现），标为点击穿透：不遮挡世界点击
    markClickThrough(view.node);
    floatUpFade(view.node, view.getOpacity(), moveDuration, TIP_RISE_Y, fadeDuration, fontScaleOf());
    mountFloatingTip(view.node);
  }

  /**
   * 挂载飘字（**跨场景**，#2287 实际逻辑在 FloatingTextView.mount）：
   * 游戏内挂 UI 图层，登录 / 选角 / 加载这类没有图层容器的场景挂场景里的 Canvas。
   * 本函数保留为兼容薄转发，内部全部走 prefab 实例 + View。
   */
export function mountFloatingTip(tip: Node) {
    FloatingTextView.mount(tip);
  }

  /**
   * 创建技能特效节点（图集帧动画，挂在特效层由 core/EffectManager 播放，播完自动销毁）
   * 与角色外观同一套口径：原始尺寸（RAW）+ 不裁剪，因此特效与角色美术天然对齐、逐帧不抖动
   * （特效图集各帧源画布尺寸一致，如 800×700/800×800，内容位置由帧自带的 offset 决定）
   * #2287：Sprite 的 RAW / 不裁剪烘在 SkillEffect.prefab，帧装载仍由 AnimationHelper 负责。
   */
export function createSkillEffect(name: string): Node {
    return SkillEffectView.spawn(name);
  }

  /**
   * 创建状态图标零件（头像下方状态图标条的一项，见 ui/components/hud/StatusIconBar）
   * 图标来源为状态配置（configs/status 的 icon，resources 下精灵路径）；
   * 26×26 底板（深褐 + 1px line-3 金线框 + r1 圆角）与 20×20 图标槽烘在 StatusIcon.prefab（#2287）。
   */
export function createStatusIcon(badge: StatusBadge): Node {
    return StatusIconView.spawn(badge);
  }

  /**
   * 在受伤物体位置显示受伤飘字（挂特效层，上浮淡出后自动销毁）
   * @param target 受伤物体节点
   * @param damage 受到的伤害数值
   * @param blocked 是否触发了格挡（#14 状态数值：格挡时文案用 label_damage_block、颜色烘在格挡槽）
   */
export function showDamageText(target: Node, damage: number, blocked = false) {
    if (!isValid(target)) return;
    const style = uiTheme.floatingText.damage;
    // 受伤为红色扣血飘字；格挡为格挡槽配色；未命中（伤害 <= 0）为白色 MISS 槽
    const label = blocked ? "label_damage_block" : "label_damage";
    const text = damage > 0 ? getText(label, { value: damage }) : getText("label_damage_miss");
    const view = FloatingTextView.spawn(blocked ? "damage_blocked" : damage > 0 ? "damage" : "damage_miss", text);
    LayerManager.addToEffectLayer(view.node);
    // 位置与受伤物体保持一致 + 出生位置的随机抖动（spawnJitter，连续挨打不会完全叠在一起）
    const jitter = spawnJitterOffset();
    const targetPosition = target.getWorldPosition();
    view.node.setWorldPosition(targetPosition.x + jitter.x, targetPosition.y + jitter.y, targetPosition.z);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration, fontScaleOf(style));
  }

  /**
   * 在受伤/受疗目标位置显示生命回复飘字（主角头顶，挂特效层，上浮淡出后自动销毁）
   * @param target 回血的角色节点
   * @param amount 本次回复的生命值（<= 0 不飘）
   */
export function showHpGain(target: Node, amount: number) {
    if (amount <= 0 || !isValid(target)) return;
    const style = uiTheme.floatingText.heal;
    const view = FloatingTextView.spawn("heal", getText("label_hp_gain", { value: amount }));
    LayerManager.addToEffectLayer(view.node);
    const jitter = spawnJitterOffset();
    const targetPosition = target.getWorldPosition();
    view.node.setWorldPosition(targetPosition.x + jitter.x, targetPosition.y + style.spawnOffsetY + jitter.y, targetPosition.z);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration, fontScaleOf(style));
  }

  /**
   * 战斗力变化飘字（#732：挂在锚点节点下，上浮淡出后自动销毁）
   *
   * 锚点是信息栏的战斗力零件节点（RoleInfoBar 传入）——飘字作为它的子节点，
   * 用局部坐标即可，不必换算世界坐标。上升绿 / 下降红走 prefab 两个槽（configs/theme floatingText.combat），
   * 文案 ±delta 在这里拼；`delta = 0` 不显示。调用方只在**战斗力真的变了**时调用
   * （见 RoleInfoBar.updateCombat）
   */
export function showCombatDelta(anchor: Node, delta: number) {
    if (!delta || !isValid(anchor)) return;
    const style = uiTheme.floatingText.combat;
    const up = delta > 0;
    const text = `${up ? "+" : "-"}${Math.abs(delta)}`;
    const jitter = spawnJitterOffset();
    const view = FloatingTextView.spawn(up ? "combat_up" : "combat_down", text);
    placeNode(view.node, style.spawnOffsetX + jitter.x, style.spawnOffsetY + jitter.y);
    anchor.addChild(view.node);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration, fontScaleOf(style));
  }

  /**
   * 在技能释放者位置显示技能释放提示（挂特效层，上浮淡出后自动销毁）
   * @param caster 技能释放者节点
   * @param skillName 技能名称
   */
export function showSkillTip(caster: Node, skillName: string) {
    if (!isValid(caster)) return;
    const style = uiTheme.floatingText.skill;
    const view = FloatingTextView.spawn("skill", skillName);
    LayerManager.addToEffectLayer(view.node);
    // 位置在释放者头顶（上移角色身高的一半）+ 出生随机抖动
    const jitter = spawnJitterOffset();
    const casterPosition = caster.getWorldPosition();
    view.node.setWorldPosition(casterPosition.x + jitter.x, casterPosition.y + style.spawnOffsetY + jitter.y, casterPosition.z);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration, fontScaleOf(style));
  }

  /**
   * 在获得经验的角色头顶显示经验获取飘字（挂特效层，上浮淡出后自动销毁；经验为 0 时不显示）
   * @param role 获得经验的角色节点（经验是玩家获得的，飘在玩家身上而不是被击杀的怪物身上）
   * @param exp 获得的经验值
   */
export function showExpGain(role: Node, exp: number) {
    if (exp <= 0 || !isValid(role)) return;
    const style = uiTheme.floatingText.exp;
    const view = FloatingTextView.spawn("exp", getText("label_exp_gain", { exp }));
    LayerManager.addToEffectLayer(view.node);
    // 位置在获得经验的角色头顶 + 出生随机抖动
    const jitter = spawnJitterOffset();
    const rolePosition = role.getWorldPosition();
    view.node.setWorldPosition(rolePosition.x + jitter.x, rolePosition.y + style.spawnOffsetY + jitter.y, rolePosition.z);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration, fontScaleOf(style));
  }
