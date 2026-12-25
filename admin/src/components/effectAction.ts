/**
 * 特效图集的「动作分组」（#1726 配 / #1731 预览）
 *
 * 帧名形如 `2004/casting/00000.png` → 分组 `casting`；没有分组层（`1002/00000.png`）
 * 不算动作。**倒数第二段等于图集基名时也不算**：素材习惯把图集名也放一层目录
 * （`1002/00000`），那不是动作 —— 列进下拉会让运营选到一个「看起来像动作」的目录名，
 * 播出来还是整包。
 *
 * **自包含、不 import 任何东西**：`tools/test-effect-action.ts` 用 node 直跑
 * （ESM 不容忍无扩展名相对 import），管理端 `effectAtlas.ts`（下拉选项）与
 * `FrameAnimation.tsx`（按组取帧）共用这一份。
 *
 * 「列出」与「过滤」必须是同一个判据：下拉里能选的组，选中后一定筛得出帧；
 * 反过来筛不出的组不会出现在下拉里。两处各写一份的症状就是「选了 loop，
 * 预览还是整包串帧」。
 */

/** 最小形状：只要帧名（`PlacedFrame` / 客户端帧对象都满足） */
export type KeyedFrame = { key: string };

/**
 * 「按施法方向自动切 8 方向帧」的特殊分组（与客户端 `configs/animation.DIRECTIONAL_EFFECT_ACTION` 同值）
 *
 * 帧名形如 `72016_1/d0/00000.png` … `72016_1/d7/00003.png`（d0..d7 对应客户端 directions），
 * 记录选它时客户端按施法方向取对应分组；管理端工作台按当前选中的方向取 `d<direction>`，
 * 没有方向上下文的列表卡片 / 区域预览则默认取 `d0`（上）。
 */
export const DIRECTIONAL_EFFECT_ACTION = "directional";

/**
 * 一帧属于哪个动作分组（不属于任何分组返回空串）
 *
 * `base` 是图集基名（`effect/status/2004@0` → `2004`），用来排除「图集名那一层」。
 */
export function actionOfFrame(key: string, base: string): string {
  const segments = key.split("/");
  if (segments.length < 3) return "";
  const action = segments[segments.length - 2];
  if (!action || action === base) return "";
  return action;
}

/** 图集里出现过的动作分组（升序；与 `FrameAnimation` 实际过滤用同一判据 `actionOfFrame`） */
export function atlasActionsOf<T extends KeyedFrame>(frames: readonly T[], atlasPath: string): string[] {
  const base = (atlasPath.split("/").pop() ?? "").split("@")[0];
  const actions = new Set<string>();
  for (const frame of frames) {
    const action = actionOfFrame(frame.key, base);
    if (action) actions.add(action);
  }
  const list = [...actions].sort();
  // 8 方向帧组齐备时额外给出「按朝向自动切」选项（不是真实分组，是客户端的模式开关）
  const hasEightDirections = Array.from({ length: 8 }, (_, i) => `d${i}`).every((d) => actions.has(d));
  return hasEightDirections ? [DIRECTIONAL_EFFECT_ACTION, ...list] : list;
}

/**
 * 只保留指定动作分组的帧（`action` 空串 = 整包，原样返回）
 *
 * 判据是帧名含 `/<action>/` —— 与客户端 `AnimationHelper.loadFramesFromAtlasByAction`、
 * 管理端工作台同一个写法；常量拼成 `casting2` 这种前缀不会被误命中。
 *
 * **扫不到时回落整包**：配置写坏（手改库 / 素材换了分组名）不该变成「没特效」，
 * 与客户端 `loadFramesForEffect` 的回落口径一致。
 *
 * `action` 收 `undefined`：props 里是可选的，没传 = 整包。
 * `direction` 仅对 `directional` 生效（0..7，与客户端 `directions` 同序），缺省取 0（上）。
 */
export function framesOfAction<T extends KeyedFrame>(
  frames: readonly T[],
  action?: string,
  direction = 0,
): T[] {
  const name = (action ?? "").trim();
  if (!name) return [...frames];
  // 8 方向模式：工作台按选中方向取 d<direction>，游戏里按施法方向切；没有方向上下文时默认 d0
  const dir = Number.isFinite(direction) ? Math.min(7, Math.max(0, Math.trunc(direction))) : 0;
  const key = name === DIRECTIONAL_EFFECT_ACTION ? `d${dir}` : name;
  const picked = frames.filter((frame) => frame.key.includes(`/${key}/`));
  return picked.length ? picked : [...frames];
}
