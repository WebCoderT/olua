# 客户端细节全量（索引版 MEMORY.md 压缩前原文）


## 客户端：配置落库 / 全局输入 / 空帧 / 等级显示 / prefab 拼装（原文，from MEMORY.md 索引版）
- 装备外观空帧两档阈值（#2095）：`configs/animation` 的 `isBlankFrame(w,h,maxArea)` 是唯一判据；装备/角色外观用 `EQUIP_BLANK_FRAME_MAX_AREA = 144`（占位块有 1×1/2×2/**8×8**），特效/称号/战魂仍用 `BLANK_FRAME_MAX_AREA = 4`（3×3、4×4 是真实小图）。内观 `playLoopAtlasWithDuration`、`item-parts.spriteContentBox`、管理端 `FrameAnimation`（按 `atlasPath.includes("equipment/")` 分档）必须同口径。守点 `test-equip-blank-frame`（含素材普查，素材未入库时跳过）。
- 全局输入监听的 `this` 只认箭头属性（#2093）：`input.on(type, cb, target)` 第三参是 **this 绑定**（传哨兵 `{}` 只为 `off` 精确摘除），普通方法进去 `this` 就变成哨兵 → `this.destroy is not a function`；且全局 `TOUCH_START` 是**先 `_emitEvent`、后派发节点**，`event.target` 恒为空 → 判「点在哪」只能 `notePointerWindowId` + `event.getLocation()` + `hitTest(point, getHitWindowId())`。守点 `test-context-menu`。
- 客户端配置落库顺序 = **快照 → 几何**（#2091）：`rebuildItemIndex()` 会整表重建装备对象，几何（`equip_aligns` / `equip_in_aligns` / `equipmentAppearance`）若先覆写会随旧对象被丢 → 「工作台调好、游戏里纹丝不动」且日志干净。四路仍并行取数，apply 统一在 `await Promise.all` 之后；内观弹窗走 `refreshInAlign` 当场覆写。守点 `test-config-apply-order`。
- 分层/域登记 `prefab-catalog.cjs`（base/part/feature + 9 域）；新 prefab 不登记 `audit-prefab-composition` 红。判据：除根与纯布局容器每个节点必须是实例或 `mountedChildren`；运行期自绘进 `DRAWN` 白名单。基线只降不升。
- 引用只走 `lib-parts.cjs`（`addScrim`/`addPanel`/`addDivider`/`addGlassPanel`/`addScrollArea`/`addRoundPlate`/`addCircle`/`addSpriteSlot`/`addSpriteButton`/`addInputField`/`mountInScrollArea`），19 枚被 `audit-ui-library` 守引用。
- **挂进实例内部（`into`）的 `TargetInfo.localID` 一段**（内部节点 fileId）；两段挂载静默跳过。守点 `test-social-guild-prefabs`。只有「实例套实例」才多段。
- `b.layout({type:"horizontal"})` 的 `_horizontalDirection` 必须 0；网格 `GRID=3`。实例 `_name` 由 `appendPrefabInstance` 自动补 override。
- 跨 prefab 组件引用：`@property({type:Node}) xxxNode` + `get xxx()`，不能用组件类型直指实例内部；嵌套 override 两段 localID = `[实例 fileId, 嵌套 compPrefab fileId]`，文字在 `cc.Label` 上；改守点必反证序列化字段 ↔ TS `@property` 一一对应。
- 单测读实例 `expandInstances(flattenText(...))`；`b.text` 是 TextLabel 实例，文字断言认 `PrefabInfo.asset`。`gen-role-info-prefab.cjs` 跑不通 → 改运行时挂载。`Node` 子类 `on(TOUCH_*)` 先 `addComponent(UITransform)` 再 `blockClickThrough`。
- HUD 样板 = BottomBar：子件烘进 prefab，根 `@property(Node)` 集中引用，控制器只调 View 数据接口；hud 文案断言读 `propertyOverrides`。编辑器回写清 `_name`：DFS 树形对位（结构指纹全等才拷名）+ orphan 补。换按钮文案 `ToneButton.setText`。编辑器改嵌套实例内部节点会**物化同 fileId 孤儿副本** + 把挂载节点 `_parent` 改指副本 → 删副本、`_parent` 指回宿主、按旧版 DFS 补 `_name`；判据 `audit-prefab-nesting` + `test-lottery-dialog-prefabs`。
