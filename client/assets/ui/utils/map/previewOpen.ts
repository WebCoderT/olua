/**
 * 小地图弹窗「带目标图打开」的决策（#2053 回归守点）
 *
 * 世界地图总览多半是从小地图弹窗里的「世界地图」按钮进来的 —— 那枚弹窗还开着。
 * 点节点带 mapId 回来时，若沿用「已打开就跳过」，目标图会被吞掉，看到的还是
 * 角色所在当前图的预览。这里把决策抽成纯函数：带 mapId 且窗口已开 → 必须先关再建。
 *
 * 只判断「该不该重开」，不碰 Cocos 节点；运行时与单测共用同一份口径。
 */
export type PreviewOpenDecision = "reopen" | "reuse" | "open";

/**
 * @param isOpen 弹窗当前是否开着（严格 isValid 判据，由调用方给）
 * @param mapId  目标图 id；空串 / 缺省 = 没有指定目标图
 * @returns `reopen` = 先 close 再走完整 open；`reuse` = 已开且无目标图，跳过；`open` = 正常新建
 */
export function previewOpenDecision(isOpen: boolean, mapId?: string): PreviewOpenDecision {
  if (isOpen && mapId) return "reopen";
  if (isOpen) return "reuse";
  return "open";
}
