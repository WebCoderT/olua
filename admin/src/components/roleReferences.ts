/**
 * 特效工作台的「参考物」表（#1739）
 *
 * ## 为什么单独一份
 *
 * 参考物 = 摆 8 方向偏移时垫在特效后面的人物动作。它必须**就是游戏里会播的那一段**，
 * 否则运营对着一个动作拖出来的偏移，进游戏是另一个动作的落点。
 *
 * 这张表原来写在 `EffectWorkbench` 里，且把「施法」指到了 `attack_skill_1` —— 那是
 * 角色素材的**「攻击 1」**段（重击类近战），画面与普攻几乎一样、只是节奏慢 4 倍；
 * 客户端真正播的施法动作是技能表 `action` 里的 `attack_far`（`ACTION.ATTACK_FAR`，
 * 「释放技能，法师攻击，道士攻击使用这个动作」）。两段长得像，肉眼很难分辨，
 * 于是表现为「选施法播的是攻击、选攻击只是变快了」（#1739）。
 *
 * 所以这里把「客户端有哪些 8 方向角色动作段」逐个列出来，键名与客户端 `ACTION` 逐字一致，
 * 图集 = `role/boy/<键>`；运营按技能表的 `action` 挑同名的那个即可。
 *
 * ## cycle 的口径
 *
 * `cycle` = 这段动作在客户端一轮多少秒 = `1 / speed_settings.role_speed_rate[action]`
 * （管理端「动作速度」页的角色动作倍率，每秒循环数，#2391 前在客户端
 * `configs/role.defaultRoleSpeedRate`）。表里写的是**出厂默认**：运营在「动作速度」页把
 * 角色倍率改了之后，实际节奏以那一页为准（此处预览仍按默认倍率）。**不要**随手调一个
 * 「看得清的帧率」—— 运营判断「特效会不会比动作先结束」靠的就是这个节奏，
 * 对不上就会把 0.25 秒的动作当 1 秒来配。
 *
 * **自包含、零 import**：node 可直跑它（校验四段图集在盘上、帧数按 8 方向均分）。
 */

/** 工作台可当参考物的 8 方向角色动作段（键名 = 客户端 `ACTION` 值） */
export const ROLE_REFERENCE_ACTIONS = ["stand", "attack_near", "attack_skill_1", "attack_far"] as const;

export type RoleReferenceAction = (typeof ROLE_REFERENCE_ACTIONS)[number];

/** 参考物：中文名（下拉文案）+ 一轮时长（秒）+ 图集路径 */
export const ROLE_REFERENCES: Record<
  RoleReferenceAction,
  { label: string; cycle: number; atlas: string }
> = {
  stand: { label: "站立（stand）", cycle: 1, atlas: "role/boy/stand" },
  attack_near: { label: "近战攻击（attack_near）", cycle: 0.25, atlas: "role/boy/attack_near" },
  attack_skill_1: { label: "技能攻击（attack_skill_1）", cycle: 1, atlas: "role/boy/attack_skill_1" },
  attack_far: { label: "施法（attack_far）", cycle: 0.25, atlas: "role/boy/attack_far" },
};

/** 默认参考物（朝下站立的裸模，多数特效都是贴人身配的） */
export const DEFAULT_ROLE_REFERENCE: RoleReferenceAction = "stand";

/** 是不是可用的角色动作段（值来自下拉 / 外部数据时先过这一层） */
export function isRoleReferenceAction(value: unknown): value is RoleReferenceAction {
  return typeof value === "string" && (ROLE_REFERENCE_ACTIONS as readonly string[]).includes(value);
}
