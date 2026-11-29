/**
 * plist 布尔值判定（管理端所有读 plist 的地方共用，#1508）
 *
 * ## 为什么不能拿 textContent 比 "true"
 *
 * plist 里布尔是**空元素**，没有文本：
 *
 * ```xml
 * <key>rotated</key><true/>
 * ```
 *
 * 所以 `node.textContent === "true"` 永远不成立（实测 `textContent` 是空串）。
 * #1508 之前 `GameImage.parseFirstFrame` / `FrameAnimation.parseAtlasFrames` 都是这么写的，
 * 结果管理端**从来没识别出 rotated 帧**：把纹理里横躺的旋转帧按 `w × h` 当正排取样，
 * 画面右侧被切掉、底部串进下一帧 —— 表现为 NPC 列表缩略图 / 编辑工作台 / 帧动画预览的鬼影，
 * 而客户端（Cocos 走 SpriteAtlas）一直是对的。
 *
 * 少数手写方言会写成 `<string>true</string>`，文本兜底一起认。
 */
export function plistBoolIn(parent: Element, name: string): boolean {
  for (const child of Array.from(parent.children)) {
    if (child.tagName !== "key" || child.textContent !== name) continue;
    const value = child.nextElementSibling;
    if (!value) return false;
    // 标准写法：空元素 <true/> / <false/>，只能按标签名判
    if (value.tagName === "true") return true;
    if (value.tagName === "false") return false;
    // 方言兜底：<string>true</string> / <string>1</string>
    const text = (value.textContent ?? "").trim().toLowerCase();
    return text === "true" || text === "1";
  }
  return false;
}
