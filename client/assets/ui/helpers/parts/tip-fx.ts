/**
 * Tip 浮层与战斗反馈：错误提示 / 浮动提示 / 伤害飘字 / 技能提示 / 经验（含节流字段）
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 * 受击全屏红闪已删（#1176）：受击反馈只留伤害飘字。
 *
 * #2287：静态 UI 工厂全部收敛到 FloatingText / SkillEffect / StatusIcon 三份 prefab + View，
 * 本文件只留数据逻辑（合并窗口 / 文案渲染 / 错峰序号）、动态文案、摆位 / 计时与动画播放，
 * 不再 createNode / createLabel / createSprite / addComponent / setContentSize / 注入字号配色。
 */

import { Color, isValid, Label, Node, Size, tween, Tween, UIOpacity, Vec3 } from "cc";
import { getText, TextParams } from "../../../configs/texts";
import { StatusBadge } from "../../../types/status";
import { markClickThrough } from "../../utils/input/UiHit";
import LayerManager from "../../core/LayerManager";
import { T } from "../../../configs/hudLayout";
import { uiTheme } from "../../../configs/theme";
import FloatingTextView from "../../components/common/FloatingTextView";
import SkillEffectView from "../../components/common/SkillEffectView";
import StatusIconView from "../../components/common/StatusIconView";

/**
 * 浮动提示样式（#1861 内联，原 configs/layout/hud.tipsLayout）：
 * 飘字的几何 / 字号 / 描边 / 配色已烘进 `FloatingText.prefab`（#2287），这里只导出动效时长与
 * 自动战斗提示点光参数给 Login / RoleSelector / AutoBattleTipView 复用 —— 飘字的动效账只有一份。
 */
export const TIPS = {
  size: new Size(480, 24),
  fontSize: T.fontSize.f16,
  outline: { width: 2, color: T.surface[0] },
  positionY: 396,
  risePositionY: 430,
  messageMoveDuration: 0.5,
  errorMoveDuration: 0.3,
  messageFadeDuration: 3,
  errorFadeDuration: 1.5,
  messageColor: Color.GREEN,
  errorColor: Color.RED,
  autoTipSize: new Size(140, 30),
  autoTipRadius: 15,
  autoTipFontSize: 14,
  autoTipDotGlowSize: new Size(22, 22),
  autoTipDotGlowAlpha: 110,
};

/**
 * 飘字上浮 + 淡出 + 淡出完自毁（#1115 批次 4）：五处飘字共用这一段。
 * `opacity` 由 prefab 烘在根节点（#2287），运行时只改数值、不再 addComponent。
 * @param riseY 上浮的目标 y（局部坐标；调用方按「当前 y + riseDistance」或固定落点算好传入）
 */
function floatUpFade(node: Node, opacity: UIOpacity, riseDuration: number, riseY: number, fadeDuration: number) {
  tween(node)
    .to(riseDuration, { position: new Vec3(node.position.x, riseY, 0) })
    .start();
  tween(opacity)
    .to(fadeDuration, { opacity: 0 })
    .call(() => {
      node.destroy();
    })
    .start();
}

/** 伤害飘字的错峰轮转序号（全局累计，见 showDamageText 与 uiTheme.floatingText.damage.offsetXs） */
let damageTextSeq = 0;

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
/** 合并后超过这个字数就交给 Label 自动缩字号，避免 480 宽的飘字被裁掉 */
const TIP_SHRINK_LENGTH = 28;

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
  color: Color;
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
  Tween.stopAllByTarget(node);
  Tween.stopAllByTarget(opacity);
  node.setPosition(0, TIPS.positionY, 0);
  opacity.opacity = 255;
  tween(node)
    .to(TIPS.messageMoveDuration, { position: new Vec3(0, TIPS.risePositionY, 0) })
    .start();
  tween(opacity)
    .to(TIPS.messageFadeDuration, { opacity: 0 })
    .call(() => {
      if (activeTip === tip) activeTip = null;
      if (isValid(node)) node.destroy();
    })
    .start();
}

/** 普通提示入口：同窗口内的提示合并到同一条；拾取成功不提示 */
function pushNormalTip(name: string, text: string, params?: TextParams) {
  // 防御性拦截：调用方已删 pickup_tip，这里再兜一层，免得以后有人把拾取飘字加回来
  if (name === "pickup_tip") return;
  const now = Date.now();
  if (
    activeTip &&
    isValid(activeTip.view.node) &&
    activeTip.color === TIPS.messageColor &&
    now - activeTip.startedAt <= TIP_MERGE_WINDOW_MS
  ) {
    mergeTipIntoActive(activeTip.groups, name, text, params);
    const merged = renderActiveTip(activeTip.groups);
    activeTip.view.setText(merged, merged.length > TIP_SHRINK_LENGTH ? Label.Overflow.SHRINK : Label.Overflow.CLAMP);
    restartActiveTip(activeTip);
    return;
  }
  const view = FloatingTextView.spawn("tip_message", text);
  view.node.setPosition(0, TIPS.positionY, 0);
  markClickThrough(view.node);
  mountFloatingTip(view.node);
  activeTip = {
    view,
    groups: [{ key: tipGroupKey(name, text), name, text, params: params ? { ...params } : undefined, repeat: 1 }],
    color: TIPS.messageColor,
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
  createFloatingTip(name, getText(name, params), TIPS.errorColor, TIPS.errorMoveDuration, TIPS.errorFadeDuration);
}

/** 错误提示（文案直接给定：服务端返回的提示语属于「数据」，不是界面固定文案） */
export function createErrorTipText(text: string) {
  createFloatingTip("error_tip", text, TIPS.errorColor, TIPS.errorMoveDuration, TIPS.errorFadeDuration);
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
    color: Color,
    moveDuration: number,
    fadeDuration: number,
  ) {
    const view = FloatingTextView.spawn(color === TIPS.errorColor ? "tip_error" : "tip_message", text);
    // 落点：屏幕正上方（目标面板正下方，间隙账见本文件 TIPS 注释，#1370）
    view.node.setPosition(0, TIPS.positionY, 0);
    // 描边烘在 prefab 的两个 tip 槽里（见 TIPS.outline / #457）：运行时不再加描边组件
    // 飘字是临时装饰（屏幕上方上浮 1~3 秒，拾取/提示时高频出现），标为点击穿透：不遮挡世界点击
    markClickThrough(view.node);
    floatUpFade(view.node, view.getOpacity(), moveDuration, TIPS.risePositionY, fadeDuration);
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
   * @param suppressed 是否吃了等级压制（#826 第三批：文案用 label_damage_suppressed；
   *   数值已经被服务端压过，这里**只换说法**，不乘任何系数）
   */
export function showDamageText(target: Node, damage: number, blocked = false, suppressed = false) {
    if (!isValid(target)) return;
    const style = uiTheme.floatingText.damage;
    // 受伤为红色扣血飘字；格挡为格挡槽配色；未命中（伤害 <= 0）为白色 MISS 槽
    // 压制的优先级低于格挡：格挡是「这一下被挡了」，压制是「打不动」，两个都命中时说格挡更准
    const label = blocked ? "label_damage_block" : suppressed ? "label_damage_suppressed" : "label_damage";
    const text = damage > 0 ? getText(label, { value: damage }) : getText("label_damage_miss");
    const view = FloatingTextView.spawn(blocked ? "damage_blocked" : damage > 0 ? "damage" : "damage_miss", text);
    LayerManager.addToEffectLayer(view.node);
    // 位置与受伤物体保持一致；横向按出场次数在 offsetXs 里轮转错峰 ——
    // 连续挨打时数字不会都叠在同一点上糊成一团（轮转序号是全局的：多个目标同时飘也互相错开）
    const offsetXs = style.offsetXs.length ? style.offsetXs : [0];
    const offsetX = offsetXs[damageTextSeq++ % offsetXs.length];
    const targetPosition = target.getWorldPosition();
    view.node.setWorldPosition(targetPosition.x + offsetX, targetPosition.y, targetPosition.z);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration);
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
    const view = FloatingTextView.spawn(up ? "combat_up" : "combat_down", text);
    view.node.setPosition(style.spawnOffsetX, style.spawnOffsetY, 0);
    anchor.addChild(view.node);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration);
  }

  /**
   * 在技能释放者位置显示技能释放提示（挂特效层，上浮淡出后自动销毁）
   * @param caster 技能释放者节点
   * @param skillName 技能名称
   */
export function showSkillTip(caster: Node, skillName: string) {
    if (!isValid(caster)) return;
    const style = uiTheme.floatingText.skill;
    const view = FloatingTextView.spawn("skill", getText("label_skill_release", { skill: skillName }));
    LayerManager.addToEffectLayer(view.node);
    // 位置在释放者头顶（上移角色身高的一半）
    const casterPosition = caster.getWorldPosition();
    view.node.setWorldPosition(casterPosition.x, casterPosition.y + style.spawnOffsetY, casterPosition.z);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration);
  }

  /**
   * 在击杀位置显示经验获取飘字（挂特效层，上浮淡出后自动销毁；经验为 0 时不显示）
   * @param target 被击杀的怪物节点
   * @param exp 获得的经验值
   */
export function showExpGain(target: Node, exp: number) {
    if (exp <= 0 || !isValid(target)) return;
    const style = uiTheme.floatingText.exp;
    const view = FloatingTextView.spawn("exp", getText("label_exp_gain", { exp }));
    LayerManager.addToEffectLayer(view.node);
    // 位置在被击杀怪物头顶
    const targetPosition = target.getWorldPosition();
    view.node.setWorldPosition(targetPosition.x, targetPosition.y + style.spawnOffsetY, targetPosition.z);
    floatUpFade(view.node, view.getOpacity(), style.riseDuration, view.node.position.y + style.riseDistance, style.fadeDuration);
  }
