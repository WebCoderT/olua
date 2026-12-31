import { ACTION, AnimationLength, AnimationSpritesName, DIRECTION } from "../types/animation";

// 方向顺序（outPositions 等按方向配置的数组以下标顺序为准）
export const directions: DIRECTION[] = [DIRECTION.UP, DIRECTION.RIGHT_UP, DIRECTION.RIGHT, DIRECTION.RIGHT_DOWN, DIRECTION.DOWN, DIRECTION.LEFT_DOWN, DIRECTION.LEFT, DIRECTION.LEFT_UP];

/** 获取方向在按方向配置数组（如 Equipment.outPositions）中的下标 */
export function getDirectionIndex(direction: DIRECTION): number {
  return directions.indexOf(direction);
}

/**
 * 特效「按施法方向自动切 8 方向帧」的动作分组标记（与 admin/src/components/effectAction.ts 同值）
 *
 * 多方向特效图集帧名形如 `72016_1/d0/00000.png` … `72016_1/d7/00003.png`（d0..d7 对应 directions 下标），
 * `effects.action` 填这个标记时，客户端按施法方向取 `d<方向下标>` 分组，再叠加记录自带的 8 方向偏移。
 */
export const DIRECTIONAL_EFFECT_ACTION = "directional";

/**
 * 占位空帧的面积上限（像素²，≤ 该值视为「素材未就绪/空槽位」）
 *
 * 素材包的空槽位会以极小图块进图集：2026-10-29 普查 8513 个空帧，尺寸只有 1×1（衣服全部、武器多数）
 * 与 **2×2**（武器 184 个）；判据必须按**面积**——按边长 `> 1` 会放过 2×2（武器片段里夹着它 →
 * 武器每轮消失一半时间），按边长 `> 2` 又会误伤 2×174 这类薄武器帧。
 * 特效里的 3×3 / 4×4 是真实小图（共 42 个，面积 9 / 16），不会被误滤。
 */
export const BLANK_FRAME_MAX_AREA = 4;

/**
 * 装备外观图集的占位空帧上限（像素²，≤ 该值视为空槽位）—— 只给**装备 / 角色外观**用，特效仍用上面那个
 *
 * 装备素材的占位块随批次不同：老的武器 / 衣服是 1×1（002 是 2×2），2026-12-10 入库的这一批（武器 015/016、
 * 衣服 027/028：龙鳞破军、龙鳞帝尊、圣光审判那几套）是 **8×8 = 64px²** —— 越过了 4 的阈值，
 * 于是 `stand` 一轮 8 帧里夹着 4 个 8×8 小点，武器每轮「消失一半时间」（用户 2026-12-10 报的
 * 「龙鳞破军兵刃站立缺帧 / 空帧」）。这 4 套素材每方向只有 4 帧真图，另外 4 帧就是占位。
 *
 * 定 144 的依据（同日普查 `equipment/{weapons,clothes}/out`）：真帧面积最小 1020px²（34×30，weapons/out/013 的 run）、
 * 占位最大 72px²（8×9，weapons/out/008 的 die），阈值落在两者之间、留 7 倍余量；
 * 将来素材补到 8 帧真图（面积都在 1000 以上）也不会被误滤。
 *
 * 为什么不直接把这个值合进 `BLANK_FRAME_MAX_AREA`：`loadLoopFrames`（特效 / 称号 / 战魂 / 详情背景）
 * 也用那个常量，而特效里的 3×3 / 4×4 是**真实小图**（面积 9 / 16），一起放宽会把它们滤掉。
 */
export const EQUIP_BLANK_FRAME_MAX_AREA = 144;

/**
 * 帧面积是否算「占位空帧」——**判据的唯一出口**（外观切片、内观、静态预览都调它）
 *
 * 拆成纯函数是为了能被单测直接跑（`client/tools/test-equip-blank-frame.cjs` 编译本文件断言行为），
 * 而不是靠读源码字符串猜。
 */
export function isBlankFrame(width: number, height: number, maxArea: number): boolean {
  return width * height <= maxArea;
}

// 角色动作顺序
const roleActions: ACTION[] = [ACTION.STAND, ACTION.WALK, ACTION.RUN, ACTION.OTHER, ACTION.ATTACK_CRIT, ACTION.ATTACK_JUMP, ACTION.CROUCH, ACTION.ATTACK_NORMAL, ACTION.INJURED, ACTION.ATTACK_REMOTE, ACTION.DIE];

// 动画长度（动作+方向）
const roleSpriteFrameLength: AnimationLength = {
  [ACTION.STAND]: 8,
  [ACTION.WALK]: 8,
  [ACTION.RUN]: 8,
  [ACTION.ATTACK]: 0, // 怪物专用动作（#1247），角色素材没有这段
  [ACTION.ATTACK_CRIT]: 8,
  [ACTION.ATTACK_JUMP]: 8,
  [ACTION.CROUCH]: 8,
  [ACTION.ATTACK_NORMAL]: 8,
  [ACTION.INJURED]: 2,
  [ACTION.ATTACK_REMOTE]: 8,
  [ACTION.DIE]: 8,
  [ACTION.OTHER]: 1,
};

/**
 * 怪物动作帧规格（resources/monster/out/<id> 素材包实测布局，各包统一）：
 * 帧号公式 = start + 方向下标 × frameStride + 帧内下标（方向内连续、方向之间按 frameStride 跳开）
 * - stand: 每方向 4 帧，方向间隔 10（0-79 段，如 0-3 / 10-13 / ...）
 * - walk / attack: 每方向 6 帧，方向间隔 10（80-155 / 160-235 段）
 *   ⚠️ 攻击段原目录名叫 run（#1244 确认画面是攻击、#1247 起目录/动作名已改 attack）：
 *   怪物没有奔跑 —— 移动只播 walk、攻击走事件驱动（#1249/#1251 起普攻命中与技能施法统一播 attack，
 *   技能配置的 action 字段对怪物不参与演出）
 * - injured: 每方向 2 帧，方向间隔 2（240-255 段连续排布）
 * - die: 每方向 10 帧，方向间隔 10（260-339 段）
 * 素材包没有 attack_crit 等（attack_crit 与 attack 段是两回事：前者角色专用攻击动作，
 * 怪物素材包没有它的帧）与 test/attack_remote 动作的帧，不进映射表——
 * 播放这些动作时引擎侧没有对应片段，MonsterAI.playAction 会回退成待机；
 * 个别包缺段（如怪物 27 没有走路段）时该动作同样自动回退。
 */
export interface MonsterActionSpec {
  action: ACTION;
  /** 该动作段的起始帧号 */
  start: number;
  /** 每方向帧数 */
  frames: number;
  /** 方向之间的帧号步长（frame stride，玩法数据：帧号索引间隔，非 UI 布局间距） */
  frameStride: number;
}

export const monsterActionSpecs: MonsterActionSpec[] = [
  { action: ACTION.STAND, start: 0, frames: 4, frameStride: 10 },
  { action: ACTION.WALK, start: 80, frames: 6, frameStride: 10 },
  // #1247 由 run 改名 attack：怪物没有奔跑，这段帧号（160-235）画面实际是攻击动作
  { action: ACTION.ATTACK, start: 160, frames: 6, frameStride: 10 },
  { action: ACTION.INJURED, start: 240, frames: 2, frameStride: 2 },
  { action: ACTION.DIE, start: 260, frames: 10, frameStride: 10 },
];

/**
 * 攻击/施法动画的兜底解锁余量（秒）
 *
 * 动画 FINISHED 事件没触发时，按「本动作时长（`1 / speedRate`，见下面的口径说明）+ 本余量」
 * 强制解锁，免得角色一直卡在攻击态（见 ui/features/role/RoleDisplay.startAttack）
 *
 * ⚠️ `speedRate` 的语义只有一种：**这段动画每秒循环几次**（不是「每帧几秒」）。
 * 消费方三处同源：`AnimationHelper.createClip`（`sample = 帧数 × rate` → 片段总时长 = `1 / rate`）、
 * `EffectManager.actionDuration`（`1 / rate`）、`RoleDisplay.startAttack` 的兜底锁（`1 / rate`）。
 * 写成「每帧秒数」会让 action 的时长差一个帧数量级（6 帧动作 × 4 = 24 秒）。
 */
export const actionFinishTimeoutMarginSeconds = 1;

/** 获取角色动画名称,实现归一化 */
export function getAnimationName(action: ACTION, direction: DIRECTION): keyof AnimationSpritesName {
  return `${action}_${direction}`;
}

/**
 * 技能一次性演出动作（attack* 与 `attack_remote` 远程攻击 / `other` 其他 / `crouch` 蹲下）
 *
 * 这类动作按「**硬切重播**」播放（见 RoleAppearance.play），并在播放时按技能等级配的
 * `actionSpeeds` 设 `AnimationState.speed`；动作时长由 speedRate 决定，
 * `attack_crit` / `attack_normal` 是 4 轮/秒 = 整段仅 0.25s，0.2s 的 crossFade 会把动作淡入淡出吃掉
 * 大半；而且引擎 CrossFade 对「仍在 managedStates 里的同名状态」不会重新 `play()`（时间不归零），
 * 连续施法共用同一个 action 时看起来只播了一个动作、像动作锁没生效。
 *
 * 以前只认 `startsWith("attack")`，把法师技能用的 `attack_remote`（远程攻击）漏在外面：它走
 * `crossFade(0.2)`（与整段动作同长，几乎看不到动作），且 `applyActionSpeed` 不被调用，
 * 技能表按等级配的动作速度对 `attack_remote` 完全不生效、FINISHED 也不解攻击锁。
 * 现在与 `SKILL_ACTION_OPTIONS` 里所有一次性演出动作同口径，隐藏/移动/状态动作不在其中。
 */
const SKILL_PLAY_ACTIONS: readonly ACTION[] = [
  ACTION.ATTACK, ACTION.ATTACK_CRIT, ACTION.ATTACK_NORMAL, ACTION.ATTACK_JUMP,
  ACTION.ATTACK_REMOTE, ACTION.CROUCH, ACTION.OTHER,
];

export function isAttackAction(action: ACTION): boolean {
  return SKILL_PLAY_ACTIONS.indexOf(action) >= 0;
}

/** 动画片段名是否属于技能演出动作（片段名格式 `${action}_${direction}`） */
export function isAttackActionName(animationName: string): boolean {
  for (const action of SKILL_PLAY_ACTIONS) {
    if (animationName.startsWith(`${action}_`)) return true;
  }
  return false;
}

/**
 * 技能动作速度上限（每秒循环次数，#2389）
 *
 * 与 `server/src/common/constants/skill-action-speed.SKILL_ACTION_SPEED_LIMIT` 同值：
 * 再快就低于一个渲染帧，只看得到闪烁而不是动作。服务端写入已夹取，这里是快照脏值的兜底。
 */
export const MAX_SKILL_ACTION_SPEED = 20;

/**
 * 技能在某一级的动作速度（每秒循环次数；0 = 未配置，继承角色该动作的基础倍率）(#2389)
 *
 * 与 `server/src/common/constants/skill-action-speed.actionSpeedOf` **同一套取档规则**：
 * 下标 + 1 = 技能等级、空数组 / 0 = 继承、等级超出取最后一档、非法等级按 1 级。
 * 技能实现算出来的值原样传给 `playSkillAttack` → `RoleDisplay.startAttack` 与
 * `RoleAppearance.play`，由 `resolveActionRate` / `actionSpeedFactor` 统一决定最终速率。
 */
export function skillActionSpeedOf(skill: { actionSpeeds?: readonly number[] }, level: number): number {
  const tiers = Array.isArray(skill?.actionSpeeds) ? skill.actionSpeeds : [];
  if (tiers.length === 0) return 0;
  const safeLevel = Number.isFinite(level) && level >= 1 ? Math.trunc(level) : 1;
  const value = Number(tiers[Math.min(safeLevel, tiers.length) - 1]);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(value, MAX_SKILL_ACTION_SPEED);
}

/** 本次出手的有效动作速度：技能配了就用技能速度，否则回落角色该动作的基础倍率（兜 1） */
export function resolveActionRate(actionSpeed: number | undefined, baseRate: number | undefined): number {
  if (typeof actionSpeed === "number" && Number.isFinite(actionSpeed) && actionSpeed > 0) return actionSpeed;
  return typeof baseRate === "number" && Number.isFinite(baseRate) && baseRate > 0 ? baseRate : 1;
}

/**
 * 引擎片段倍率（#2389）：角色动画片段是按角色动作基础倍率（`configs/speed.speedSettings.roleSpeedRate`，
 * 即服务端 `speed_settings.roleSpeedRate`）烘焙好的（sample = 帧数 × 基础倍率），
 * 所以「不同技能不同速度」不改片段，只在出手时设 `AnimationState.speed = 技能速度 / 基础倍率`；
 * 1 = 按原片段播（未配置 / 继承默认）。
 */
export function actionSpeedFactor(actionSpeed: number | undefined, baseRate: number | undefined): number {
  const base = typeof baseRate === "number" && Number.isFinite(baseRate) && baseRate > 0 ? baseRate : 1;
  return resolveActionRate(actionSpeed, base) / base;
}

function fillAnimationMap(animationMap: Map<string, number[]>, actions: ACTION[], getFrameLength: (action: ACTION) => number) {
  animationMap.clear();
  let actionStartIndex = 0;

  actions.forEach((action) => {
    const frameLength = getFrameLength(action);
    directions.forEach((direction, directionIndex) => {
      const directionStartIndex = actionStartIndex + directionIndex * frameLength;
      animationMap.set(
        getAnimationName(action, direction),
        Array.from({ length: frameLength }, (_, frameIndex) => directionStartIndex + frameIndex),
      );
    });
    actionStartIndex += directions.length * frameLength;
  });
}

/** 角色拥有动画map */
export const roleAnimationMap = new Map<string, number[]>();
fillAnimationMap(roleAnimationMap, roleActions, (action) => roleSpriteFrameLength[action] ?? 0);

/** 怪物拥有动画映射（按实测帧规格切割，见 monsterActionSpecs） */
export const monsterAnimation = new Map<string, number[]>();
monsterActionSpecs.forEach((spec) => {
  directions.forEach((direction, directionIndex) => {
    const directionStart = spec.start + directionIndex * spec.frameStride;
    monsterAnimation.set(
      getAnimationName(spec.action, direction),
      Array.from({ length: spec.frames }, (_, frameIndex) => directionStart + frameIndex),
    );
  });
});

/**
 * 新整表素材的动作帧规格（一套一目录 + `out.png` / `out.plist`，不再按动作分子目录）
 *
 * 男 / 女裸模（`role/boy`、`role/girl`）与新衣服 / 武器（`equipment/<树>/<套装>/out`）都是这一种布局：
 * 一张 2048×2048 整表只打非空帧，帧名 `00000.png`…；每个动作按 8 方向顺序排，
 * 方向之间按 `frameStride` 跳开（不足 stride 的尾数是被排除的空帧），动作段之间也留空号。
 * 与 `monsterActionSpecs` 同构，0 起计数；`role/girl` 的 +600 全局帧号由 animationFrameBases 减掉。
 *
 * 动作名映射到现有 ACTION 枚举，中文名按 `整理后的所有数据/装备预览.html` 中
 * `atlas.acts` 实际显示的名称定版（去掉帧号区间；管理端 `SKILL_ACTION_LABELS` /
 * `SKILL_ACTION_OPTIONS` / `ROLE_REFERENCES` 同以此为准，按帧号区间逐段核对过）：
 * - `STAND` = 站立（000-059）；`WALK` = 行走（064-125）；`RUN` = 奔跑（128-189）；
 * - `TEST1` = 其他（192-199）；`ATTACK_NEAR` = 暴击（200-261）；
 * - `ATTACK_FAR` = 普通攻击（264-325）；`ATTACK_SKILL_1` = 跳跃攻击（328-391）；
 * - `A1` = 远程攻击（392-453）；`TEST3` = 蹲下（456-471）；
 * - `INJURED` = 受击 / 后仰（472-530）；`DIE` = 倒地（536-595）。
 * 共 11 段 × 8 方向 = 88 个片段，帧号集合恰好覆盖 416 个非空帧（零重叠）。
 */
export interface RoleWholeAtlasSpec {
  action: ACTION;
  /** 该动作段首帧号（相对基准） */
  start: number;
  /** 每方向帧数 */
  frames: number;
  /** 方向之间的帧号步长 */
  frameStride: number;
}

export const roleWholeAtlasSpecs: RoleWholeAtlasSpec[] = [
  { action: ACTION.STAND, start: 0, frames: 4, frameStride: 8 },
  { action: ACTION.WALK, start: 64, frames: 6, frameStride: 8 },
  { action: ACTION.RUN, start: 128, frames: 6, frameStride: 8 },
  { action: ACTION.OTHER, start: 192, frames: 1, frameStride: 1 },
  { action: ACTION.ATTACK_CRIT, start: 200, frames: 6, frameStride: 8 },
  { action: ACTION.ATTACK_NORMAL, start: 264, frames: 6, frameStride: 8 },
  { action: ACTION.ATTACK_JUMP, start: 328, frames: 8, frameStride: 8 },
  { action: ACTION.ATTACK_REMOTE, start: 392, frames: 6, frameStride: 8 },
  { action: ACTION.CROUCH, start: 456, frames: 2, frameStride: 2 },
  { action: ACTION.INJURED, start: 472, frames: 3, frameStride: 8 },
  { action: ACTION.DIE, start: 536, frames: 4, frameStride: 8 },
];

/** 新整表（角色裸模 / 新衣服 / 武器）动作名 → 帧号数组，0 起；切割时先减目录帧号基准 */
export const roleWholeAnimation = new Map<string, number[]>();
roleWholeAtlasSpecs.forEach((spec) => {
  directions.forEach((direction, directionIndex) => {
    const directionStart = spec.start + directionIndex * spec.frameStride;
    roleWholeAnimation.set(
      getAnimationName(spec.action, direction),
      Array.from({ length: spec.frames }, (_, frameIndex) => directionStart + frameIndex),
    );
  });
});

/**
 * 帧号基准（按目录）
 *
 * 素材导出时若与另一套**全局连续编号**（如 role/girl 的帧号整体是 role/boy 的 +600，
 * 且两套的空帧位置一一对称），就在这里声明基准值；切割片段时先把帧号减去基准再匹配动作区间
 * —— roleAnimationMap / roleWholeAnimation / monsterAnimation 恒按 **0 起**划分，
 * 不减基准则该目录一个片段都切不出来（外观整片空白，且是静默失效）。
 *
 * 未登记的目录基准为 0（帧号从 0 起的常规素材无需登记）；取用统一走 getAnimationFrameBase。
 */
export const animationFrameBases = new Map<string, number>();

/** 女款素材相对男款的全局帧号偏移（role/girl 与全部女款衣服整表均从 600 起） */
export const FEMALE_FRAME_OFFSET = 600;

animationFrameBases.set("role/girl", FEMALE_FRAME_OFFSET);

/**
 * 取目录的帧号基准（显式登记优先；未登记时可按整表实际帧号自动推断）
 *
 * 女款衣服与 `role/girl` 共用 +600 的全局连续编号，但目录名成百上千、
 * 且不能按套装编号奇偶猜（`0000381` / `0000471` 编号为奇数、帧号却从 0 起是男款），
 * 所以整表切片段时把实际帧号传进来，用最小帧号向下取 `FEMALE_FRAME_OFFSET` 的整数倍：
 * 0 起 → 0、600 起 → 600；即便 600 首帧在素材里缺失（最小 601）也仍推得 600。
 * 不传帧号时维持原语义（未登记为 0），供已有调用与单测直接使用。
 */
export function getAnimationFrameBase(dirSrc: string, frameNumbers?: Iterable<number>): number {
  const registered = animationFrameBases.get(dirSrc);
  if (registered !== undefined) return registered;
  if (!frameNumbers) return 0;
  let min = Infinity;
  for (const index of frameNumbers) {
    if (Number.isFinite(index) && index < min) min = index;
  }
  if (!Number.isFinite(min)) return 0;
  return Math.floor(min / FEMALE_FRAME_OFFSET) * FEMALE_FRAME_OFFSET;
}

/**
 * 外观图集根目录：按动作分 plist 的图集树（<树>/out/<id>/<动作>/<动作>.plist）。
 * #542 起图集与散帧**同路径**（原 `<树>/atlas/out/<id>` 夹层已移除，图集就住在散帧目录路径上；
 * 散帧本身已全部退出 resources——要么已打包、要么在仓库根 _loose_frames_archive 归档）。
 * 暂存区结构见 client/tools/stage-action-frames.py
 */

/** 图集按动作切片的动作规格（动作名 + 每方向帧数；打包与加载共用同一张表） */
export interface ActionAtlasSpec {
  action: ACTION;
  /** 每方向帧数 */
  frames: number;
}

/** 怪物：帧号表切出动作（帧号 = start + 方向下标 × frameStride + 帧内下标，帧号表在 monsterActionSpecs） */
export const monsterActionAtlas: ActionAtlasSpec[] = monsterActionSpecs.map((spec) => ({ action: spec.action, frames: spec.frames }));

/**
 * 角色（衣服/武器外观）：顺序布局的动作段（fillAnimationMap：动作段首尾相接，段长 = 8 方向 × 每方向帧数），
 * 与 client/tools/stage-action-frames.py 的 ROLE_ACTION_SPECS 同源（测试盯住两侧一致）
 */
export const roleActionAtlas: ActionAtlasSpec[] = roleActions
  .map((action) => ({ action, frames: roleSpriteFrameLength[action] ?? 0 }))
  .filter((spec) => spec.frames > 0);
