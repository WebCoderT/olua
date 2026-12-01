/**
 * 技能特效（#1656）：技能五类特效的类别 / 播放形态 / 8 方向偏移
 *
 * ## 为什么要有这一层
 *
 * #1652 之前，一个技能只有一条 `skills.effect` + `effect_on_self`：运营既配不出
 * 「武器上火 + 命中爆点 + 地面焦痕」这种多层演出，也没法说清「这条特效是贴人还是贴地、
 * 跟攻击动作还是施法动作」。这里把特效做成独立记录（`skill_effects`），技能行按
 * **五个槽位**引用它 —— 类别既是「贴哪」的语义，也决定管理端预览用哪个参考物对齐。
 *
 * ## 类别与宿主
 *
 * - `status`：施法瞬间挂在**施法者**身上（配合「停在尾帧」就是护体神盾那类驻场形态）
 * - `attack`：挂在施法者，偏移按**8 方向普通攻击**动作对齐
 * - `skill`：挂在施法者，偏移按**8 方向施法**动作对齐
 * - `target`：挂在**目标**身上（没有有效目标时退回施法者）
 * - `area`：落在**地面点**（PLACE / dash 用技能给的落点，其余用目标位置），默认人物下方
 *
 * ## 8 方向偏移
 *
 * 攻击 / 技能动作在八个方向上重心不同（同一套特效朝上出手与朝下出手差几十像素），
 * 所以每条记录存 8 组偏移，下标顺序与客户端 `configs/animation.directions` **逐项一致**：
 * 上 / 右上 / 右 / 右下 / 下 / 左下 / 左 / 左上。缩放八方向共用。
 *
 * 落库是 JSON 数组（`[{x,y} × 8]`）；全 0 存空数组 `[]`，读侧统一补齐定长 —— 既让
 * 存量行只占一个 `[]`，也不会让「只配了三个方向」的中间状态把其余方向读成 NaN。
 *
 * 本文件**自包含**（不 import 任何东西）：`admin` 直引这里的枚举与序列化做表单，
 * `tools/test-*.ts` 用 node 直跑引用它。加字段时别在这里 import 别的常量文件。
 */

/** 特效类别（= 技能页的五个槽位，顺序与表单一致） */
export const SKILL_EFFECT_CATEGORY_VALUES = ["status", "attack", "skill", "target", "area"] as const;

export type SkillEffectCategory = (typeof SKILL_EFFECT_CATEGORY_VALUES)[number];

/** 类别中文名 */
export const SKILL_EFFECT_CATEGORY_LABELS: Record<SkillEffectCategory, string> = {
  status: "状态",
  attack: "攻击",
  skill: "技能",
  target: "目标",
  area: "区域",
};

/** 类别说明（管理端表单提示与接口文档共用） */
export const SKILL_EFFECT_CATEGORY_HINTS: Record<SkillEffectCategory, string> = {
  status: "施法瞬间挂在施法者身上；配「停在尾帧 + 持续时长」就是护盾那类驻场形态",
  attack: "挂在施法者身上，偏移按 8 方向普通攻击动作对齐",
  skill: "挂在施法者身上，偏移按 8 方向施法动作对齐",
  target: "挂在目标身上；没有有效目标时退回施法者",
  area: "落在地面点（突进 / 区域技能用技能给的落点，其余用目标位置）",
};

/** 播放形态：播一次 / 循环 / 播一遍停在尾帧 */
export const SKILL_EFFECT_PLAY_MODE_VALUES = ["once", "loop", "hold_last"] as const;

export type SkillEffectPlayMode = (typeof SKILL_EFFECT_PLAY_MODE_VALUES)[number];

export const SKILL_EFFECT_PLAY_MODE_LABELS: Record<SkillEffectPlayMode, string> = {
  once: "播一次",
  loop: "循环",
  hold_last: "播一遍停在尾帧",
};

/** 层级：人物上方 / 人物下方（地面圈必须在下，否则盖住脚） */
export const SKILL_EFFECT_LAYER_VALUES = ["over", "under"] as const;

export type SkillEffectLayer = (typeof SKILL_EFFECT_LAYER_VALUES)[number];

export const SKILL_EFFECT_LAYER_LABELS: Record<SkillEffectLayer, string> = {
  over: "人物上方",
  under: "人物下方",
};

/** 方向数（与 `client/assets/configs/animation.directions` 同序） */
export const SKILL_EFFECT_DIRECTION_COUNT = 8;

/** 方向名（下标 + 1 = 素材帧名前缀的 dN） */
export const SKILL_EFFECT_DIRECTION_LABELS = ["上", "右上", "右", "右下", "下", "左下", "左", "左上"] as const;

/** 某个方向的中文名（越界按「上」兜底；管理端按钮与摘要共用） */
export function skillEffectDirectionName(index: number): string {
  return SKILL_EFFECT_DIRECTION_LABELS[index] ?? SKILL_EFFECT_DIRECTION_LABELS[0];
}

/** 资源目录前缀（管理端选择器只列这一个目录） */
export const SKILL_EFFECT_RESOURCE_PREFIX = "effect/skill/";

/** 持续时长上限（秒；0 = 跟施法动作）—— 状态类驻场最多一小时，再长请用状态表那层 */
export const SKILL_EFFECT_DURATION_MAX = 3600;

/** 一条记录的方向偏移 */
export interface SkillEffectOffset {
  /** 水平偏移（像素，右为正） */
  x: number;
  /** 垂直偏移（像素，上为正） */
  y: number;
}

/** 技能表的五个槽位列（顺序与 `SKILL_EFFECT_CATEGORY_VALUES` 一致） */
export const SKILL_EFFECT_SLOTS: ReadonlyArray<{ category: SkillEffectCategory; column: string }> = [
  { category: "status", column: "effect_status_id" },
  { category: "attack", column: "effect_attack_id" },
  { category: "skill", column: "effect_skill_id" },
  { category: "target", column: "effect_target_id" },
  { category: "area", column: "effect_area_id" },
];

/** 全 0 的一组偏移（8 方向） */
export function emptySkillEffectOffsets(): SkillEffectOffset[] {
  return Array.from({ length: SKILL_EFFECT_DIRECTION_COUNT }, () => ({ x: 0, y: 0 }));
}

/** 两位小数（防浮点尾巴进库；顺手把 `-0` 归成 `0`，否则断言 / 快照里全是「0 与 -0」的噪音） */
function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/** 一个方向下标是否合法 */
export function isValidSkillEffectDirection(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < SKILL_EFFECT_DIRECTION_COUNT;
}

/**
 * 解析落库的 offsets JSON → **定长 8 项**
 *
 * 脏数据一律按 0 兜底（不是抛错）：这一列是纯表现配置，读侧炸掉会让整条技能配置
 * 变成「读不出来」，比特效位置歪了严重得多。缺项 / 多项 / 非数字都归 0。
 */
export function parseSkillEffectOffsets(raw: string | null | undefined): SkillEffectOffset[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "[]");
  } catch {
    return emptySkillEffectOffsets();
  }
  const list = Array.isArray(parsed) ? parsed : [];
  return Array.from({ length: SKILL_EFFECT_DIRECTION_COUNT }, (_, index) => {
    const entry = list[index];
    if (!entry || typeof entry !== "object") return { x: 0, y: 0 };
    const x = Number((entry as Record<string, unknown>).x);
    const y = Number((entry as Record<string, unknown>).y);
    return { x: Number.isFinite(x) ? round2(x) : 0, y: Number.isFinite(y) ? round2(y) : 0 };
  });
}

/**
 * 把任意形态的偏移数组归一成定长 8 项（管理端表单 / DTO 返回值都可能缺项）
 *
 * 与 `parseSkillEffectOffsets` 的分工：那个读**落库 JSON 字符串**，这个读**已经解析过的数组**
 * （接口返回、表单状态）。两者都归一到定长，避免调用方各写一遍补零逻辑。
 */
export function normalizeSkillEffectOffsets(
  offsets: ReadonlyArray<{ x?: number; y?: number }> | null | undefined,
): SkillEffectOffset[] {
  return Array.from({ length: SKILL_EFFECT_DIRECTION_COUNT }, (_, index) => {
    const entry = offsets?.[index];
    const x = Number(entry?.x);
    const y = Number(entry?.y);
    return { x: Number.isFinite(x) ? round2(x) : 0, y: Number.isFinite(y) ? round2(y) : 0 };
  });
}

/**
 * 序列化一组偏移 → 落库 JSON
 *
 * **全 0 存 `[]`**：绝大多数特效八个方向都是 0，存 8 个 `{"x":0,"y":0}` 只会让
 * 配置快照多出一片噪音；读侧反正会补齐定长。
 */
export function serializeSkillEffectOffsets(
  offsets: ReadonlyArray<{ x?: number; y?: number }> | null | undefined,
): string {
  const normalized = normalizeSkillEffectOffsets(offsets);
  if (normalized.every((entry) => entry.x === 0 && entry.y === 0)) return "[]";
  return JSON.stringify(normalized);
}

/** 取某一方向的偏移（越界 / 缺项按 0） */
export function skillEffectOffsetAt(
  offsets: ReadonlyArray<{ x?: number; y?: number }> | null | undefined,
  direction: number,
): SkillEffectOffset {
  if (!isValidSkillEffectDirection(direction)) return { x: 0, y: 0 };
  const entry = offsets?.[direction];
  const x = Number(entry?.x);
  const y = Number(entry?.y);
  return {
    x: Number.isFinite(x) ? round2(x) : 0,
    y: Number.isFinite(y) ? round2(y) : 0,
  };
}

/** 某一方向是否仍是默认（x = y = 0）。管理端方向按钮上的小圆点用它 */
export function isDefaultSkillEffectOffsets(
  offsets: ReadonlyArray<{ x?: number; y?: number }> | null | undefined,
  direction: number,
): boolean {
  const offset = skillEffectOffsetAt(offsets, direction);
  return offset.x === 0 && offset.y === 0;
}

/** 八个方向里有几个改过（列表摘要用：「已配 3/8 个方向」） */
export function countConfiguredSkillEffectDirections(
  offsets: ReadonlyArray<{ x?: number; y?: number }> | null | undefined,
): number {
  let count = 0;
  for (let index = 0; index < SKILL_EFFECT_DIRECTION_COUNT; index += 1) {
    if (!isDefaultSkillEffectOffsets(offsets, index)) count += 1;
  }
  return count;
}

/** 把「一组偏移」铺到八个方向（#1656 迁移存量用：旧行只有一组值） */
export function repeatSkillEffectOffsets(x: number, y: number): SkillEffectOffset[] {
  const offset = { x: round2(Number(x) || 0), y: round2(Number(y) || 0) };
  return Array.from({ length: SKILL_EFFECT_DIRECTION_COUNT }, () => ({ ...offset }));
}

/**
 * 资源路径校验：必须落在 `effect/` 下
 *
 * **管理端选择器只列 `effect/skill/`**（用户口径：技能特效固定这一个目录）；服务端这里
 * 放宽一层到 `effect/`，是因为 #1656 之前有技能把 `effect/status/...` 填进了 `skills.effect`
 * （9002 狂怒就是），迁移成记录后若按 `effect/skill/` 卡死，运营一编辑就存不回去 ——
 * 表现为「这条记录怎么改都红」。新记录在 UI 上仍然只能从 effect/skill 选。
 *
 * 只校验格式不校验素材存在（与 `skills.effect` / `statuses.effect` 同一纪律）：
 * 素材可能还没导出，存了路径客户端会静默跳过，而拒绝保存会让运营「配一半走人」。
 */
export function skillEffectResourceProblem(resource: string): string | null {
  if (!resource) return "特效资源不能为空";
  if (!resource.startsWith("effect/")) {
    return `特效资源必须是 effect/ 下的图集（管理端只列 ${SKILL_EFFECT_RESOURCE_PREFIX}，拿到「${resource}」）`;
  }
  const rest = resource.slice("effect/".length);
  if (!rest) return "特效资源缺少文件名（应为 effect/<目录>/<名字>）";
  if (rest.includes("..") || rest.startsWith("/")) return "特效资源不能包含 .. 或以 / 开头";
  if (resource.length > 200) return "特效资源路径不能超过 200 字";
  return null;
}

/** 类别决定「贴谁」：自己 / 目标 / 地面 */
export function skillEffectHostOf(category: SkillEffectCategory): "self" | "target" | "ground" {
  if (category === "target") return "target";
  if (category === "area") return "ground";
  return "self";
}

/** 类别默认层级：区域类压人物下方，其余在上方 */
export function skillEffectDefaultLayer(category: SkillEffectCategory): SkillEffectLayer {
  return category === "area" ? "under" : "over";
}

/** 类别是否合法（表单 / 接口共用） */
export function isSkillEffectCategory(value: unknown): value is SkillEffectCategory {
  return typeof value === "string" && (SKILL_EFFECT_CATEGORY_VALUES as readonly string[]).includes(value);
}

/** 播放形态是否合法 */
export function isSkillEffectPlayMode(value: unknown): value is SkillEffectPlayMode {
  return typeof value === "string" && (SKILL_EFFECT_PLAY_MODE_VALUES as readonly string[]).includes(value);
}

/** 层级是否合法 */
export function isSkillEffectLayer(value: unknown): value is SkillEffectLayer {
  return typeof value === "string" && (SKILL_EFFECT_LAYER_VALUES as readonly string[]).includes(value);
}
