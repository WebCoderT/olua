# Prefab 里加行 / 克隆嵌套实例：完整做法与四个必踩坑

> 触发：需要在已有 prefab 的列表/表格容器里**新增一种同款行**（属性行、列表项、入口行），
> 且现有行是**嵌套 prefab 实例**（节点 `_prefab` 指向 `cc.PrefabInfo`，子节点靠
> `CCPropertyOverrideInfo` 改名字和文字）。典型场景：角色属性弹窗加"暴击伤害/破甲/回血"行。

## 第一原则：节点在 prefab 里做好，TS 只填值

**不要用 TS 在运行时 `instantiate(template)` 克隆行来补 UI。** 用户明确口径：
TS 文件只允许写逻辑和数据，**不允许参与 UI 样式更改绘制**；一切常驻 UI 必须是
场景/prefab 里的静态节点。运行时克隆的节点在 Cocos 编辑器里看不到，用户没法调样式，
且违反 `audit-ui-prefab-only.cjs` 守点。

正确分工：

- **prefab**：行节点（名字 = 数据键，如 `critDamage`）、内部 `name` / `value` 子 Label 全部静态摆好；
- **TS**：`list.getChildByName(key)` 找到行 → `row.getChildByName("name"/"value")?.getComponent(Label)` → 写动态文字。
  TS 只做"按节点名读节点、填文字"，不 `new Node` / `addComponent` / `instantiate` / `setSiblingIndex`。

## 一次性脚本克隆行的四步

写 `client/tools/patch-*.cjs`，直接改 prefab 的 JSON 数组（每个对象带 `__id__` 索引）。

### 坑 1：闭包遍历必须跳过反向/全局引用，否则整棵树被卷进来

从模板行节点出发收集"只属于这一行"的对象闭包。遍历所有 `__id__` 引用时，
**必须跳过 `_parent` / `root` / `asset` / `prefabRootNode`** 这四个字段：

- `_parent`：指回父容器，父容器的 `_children` 会带出所有兄弟行；
- `root`（PrefabInfo）：指回节点自身；
- `asset`（PrefabInfo）：指向 `cc.Prefab[0]`，而 cc.Prefab 引用**整棵 prefab 树**——
  这是最大的坑，不跳它闭包会从 48 个对象暴涨到 1035 个（全树）。
- `prefabRootNode`（PrefabInstance）：同样指回根。

正确写法：

```js
const SKIP = new Set(["_parent", "root", "asset", "prefabRootNode"]);
const seen = new Set(); const stack = [TEMPLATE_IDX];
while (stack.length) {
  const idx = stack.pop();
  if (idx === undefined || seen.has(idx) || idx < 0 || idx >= j.length) continue;
  seen.add(idx);
  const o = j[idx];
  if (!o || typeof o !== "object") continue;
  for (const k of Object.keys(o)) {
    if (SKIP.has(k)) continue;
    const v = o[k];
    if (!v || typeof v !== "object") continue;
    if (typeof v.__id__ === "number") stack.push(v.__id__);
    else if (Array.isArray(v)) for (const x of v) if (x && typeof x.__id__ === "number") stack.push(x.__id__);
  }
}
```

先跑一遍看闭包大小是否合理（一行通常几十个对象；如果是几百上千，说明没跳对）。
再做共享检查：闭包对象里除了行节点自身和它的直接子节点被父引用，不应被行外共享。

### 坑 2：重映射 map 必须 `base + idx` 递增，不能全指向同一索引

```js
// ❌ 错：所有对象 __id__ 都指向同一个，克隆出来的行所有引用都指自己、子节点 PrefabInfo 全相同、文字全丢
const clones = old.map(o => { map.set(oldIdx, j.length); return o; });

// ✅ 对：每行独立 base，每个对象一个独立新索引
const base = j.length;
const clones = old.map((o, idx) => { map.set(CLOSE_FROM + idx, base + idx); return o; });
```

**必须校验**：克隆行的两个子节点 `_prefab.__id__` 不相等、且不等于行节点索引。
曾因这个 bug 导致编辑器显示 "New Node" 且无文字，走了一轮返工。

### 坑 3：嵌套实例必须登记到根 `nestedPrefabInstanceRoots`，否则显示 "New Node" 无文字

这是最隐蔽的一个。行的 `name` / `value` 子节点是嵌套 prefab 实例，靠
`CCPropertyOverrideInfo` 改 `_name="name"` / `_string="暴击率"`。Cocos **靠根
`PrefabInfo.nestedPrefabInstanceRoots` 这份登记来识别实例并应用 override**。
克隆出的新子节点没登记进去 → 编辑器不认实例 → 显示源 prefab 默认的 "New Node"，
运行时 `getChildByName("name")` 也找不到，文字填不上。

数据层 override 全对但界面不对时，第一件事就是查这个登记：

```js
const rootsInfo = j.find(o => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);
for (const childId of newChildIds) rootsInfo.nestedPrefabInstanceRoots.push({ __id__: childId });
```

登记前后对比：原行子节点 id 在列表里、克隆行子节点 id 不在 → 就是这个问题。

### 坑 4：文案 override 要逐份改，别跨份 find

模板里 `CCPropertyOverrideInfo.value === "暴击率"` 那条要改成新行文案。
**在每一份自己的 clones 数组里 find 并改**，不要 `clones.flat().find(...)` 跨份找，
否则多份之间互相串味。同时改行节点 `_name`、文案 override、`_lpos.y`（行间距按容器 Layout 的 spacingY，
项目里属性行是 22）。

## 校验清单（写完脚本必做）

1. `--dry-run` 先看待补行，再真跑；脚本幂等（已有同名行跳过）。
2. 全数组 `__id__` 越界扫描：0 个越界。
3. 容器 `_children` 顺序：新行紧跟模板行、在原末行之前。
4. 每行 `_children.length === 2`；两个子节点 `_prefab.__id__` 互不相等。
5. 每个子节点的 `propertyOverrides` 里有 `_name`（name/value）和 `_string`（正确文案）。
6. 每个子节点 id 都在根 `nestedPrefabInstanceRoots` 里。
7. 守点文件读 prefab JSON 断言 3~6 条（防以后回退），TS 侧断言 `doesNotMatch(instantiate|setSiblingIndex)`。

## 与编辑器回写的关系

改完 `client/assets` 后编辑器可能周期性回写覆盖。改完 Read 磁盘实际内容，延时几秒再复检一次
（见本技能 SKILL.md 跨篇硬纪律第 3 条）。脚本本身作为可重放记录提交进仓库，数据改动不入库。
