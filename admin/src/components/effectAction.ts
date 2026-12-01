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
  return [...actions].sort();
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
 */
export function framesOfAction<T extends KeyedFrame>(frames: readonly T[], action?: string): T[] {
  const name = (action ?? "").trim();
  if (!name) return [...frames];
  const picked = frames.filter((frame) => frame.key.includes(`/${name}/`));
  return picked.length ? picked : [...frames];
}
