#!/usr/bin/env node
/**
 * 快捷栏「技能放进去取不出来」守点（#快捷栏移除/换位）
 *
 * 现场：技能列表图标能拖进快捷栏设键，但快捷栏里的技能**再也拿不出来** ——
 * 从快捷栏往外拖没有任何反应。根因是 ShortcutKeySlot 只绑了 TOUCH_END（点击释放），
 * 没有任何拖出 / 落点 / 数据层移除路径：服务端契约其实早已支持 skillId=null（空槽），
 * 缺的只是客户端这两条出口。
 *
 * 守四件事（只守逻辑结构，不锁几何 / 数值）：
 * 1. 数据层：changeShortcutKey 接受 null 并在成功路径刷新槽位；moveShortcutKey 一次请求
 *    交换两格 skillId（不是两次 changeShortcutKey —— 两次会撞 revision 乐观锁）；
 * 2. 手势层：槽位绑 TOUCH_START/MOVE/END/CANCEL，越过阈值才拖，未拖仍走原点击；
 * 3. 结算分流：落回自己 / 栏外 = 移除（changeShortcutKey(index, null)），落到别的槽 = 换位；
 * 4. 视觉与接线：拖拽视觉独立成类（幽灵 + 高亮、松手即收），落点解析由 bar 注入避免 import 成环；
 * 5. 换位 / 移除后源槽图标遗留：updateIcon 空槽分支必须走 updateNodeIcon 清帧，
 *    updateNodeIcon 收到空 src 清帧，且异步回调带换图序号防在途旧帧盖回；
 * 6. 反证：删任一条关键路径都必须判红，否则本守点是空壳。
 *
 * 用法：node client/tools/test-shortcut-drag-out.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const FILES = {
  storage: "assets/ui/core/StorageManager.ts",
  slot: "assets/ui/components/hud/ShortcutKeySlot.ts",
  bar: "assets/ui/components/hud/ShortcutKeyBar.ts",
  visual: "assets/ui/utils/input/ShortcutSlotDragVisual.ts",
  parts: "assets/ui/components/common/NodeVisualOps.ts",
};

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 去注释（避免注释里的同名字样造成假绿） */
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

/** 按大括号配对切方法体 */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return "";
}

/** 判据集（反证时对替换后的文本重跑同一份） */
function audit(src) {
  const p = [];
  const storage = stripComments(src.storage);
  const slot = stripComments(src.slot);
  const bar = stripComments(src.bar);

  // ① 数据层移除：签名接受 null，成功路径带槽位刷新
  const change = methodBody(storage, "static async changeShortcutKey(");
  if (!/skillId:\s*SkillId\s*\|\s*null/.test(storage)) p.push("changeShortcutKey 不接受 null（无法移除）");
  if (!/slot\.skillId\s*=\s*skillId/.test(change)) p.push("changeShortcutKey 没把 skillId 写进提交的 keys");
  if (!/RoleUIManager\.updateShortcutIcon\(/.test(change)) p.push("移除后没刷新槽位图标");

  // ② 换位：单次请求交换两格，不是两次 changeShortcutKey
  const move = methodBody(storage, "static async moveShortcutKey(");
  if (!move) p.push("没有 moveShortcutKey（拖到别的槽无法换位）");
  else {
    if (!/const moved\s*=\s*from\.skillId/.test(move) || !/from\.skillId\s*=\s*to\.skillId/.test(move) || !/to\.skillId\s*=\s*moved/.test(move)) {
      p.push("moveShortcutKey 没有真正交换两格 skillId");
    }
    if (!/RoleApi\.setShortcutKey\(/.test(move)) p.push("换位没走服务端权威接口");
    if (/changeShortcutKey\(/.test(move)) p.push("换位拆成了两次 changeShortcutKey（会撞 revision 乐观锁）");
    if (!/withRevision\(/.test(move)) p.push("换位没带 revision 乐观锁");
    // 两格图标都要刷
    if (!/updateShortcutIcon\(from\.key/.test(move) || !/updateShortcutIcon\(to\.key/.test(move)) {
      p.push("换位后只刷了一格图标");
    }
  }

  // ③ 手势：四件套 + 阈值分流 + 未拖走点击
  for (const evt of ["TOUCH_START", "TOUCH_MOVE", "TOUCH_END", "TOUCH_CANCEL"]) {
    if (!new RegExp(`Node\\.EventType\\.${evt}`).test(slot)) p.push(`槽位没绑 ${evt}`);
  }
  const start = methodBody(slot, "private onSlotTouchStart(");
  if (!/this\.dragStart\s*=/.test(start)) p.push("TOUCH_START 没记起点");
  const touchMove = methodBody(slot, "private onSlotTouchMove(");
  if (!/DRAG_THRESHOLD/.test(touchMove)) p.push("TOUCH_MOVE 没用阈值区分点击与拖拽");
  if (!/this\.dragVisual\.begin\(/.test(touchMove) || !/this\.dragVisual\.move\(/.test(touchMove)) {
    p.push("越过阈值后没起拖拽视觉");
  }
  // 幽灵 / 高亮必须挂到 ShortcutBar 的父节点（无 Layout 的 BottomBar 根），
  // 不能挂进带 Layout + 自适应尺寸的 ShortcutBar（否则多挂节点会撑变父组件尺寸）
  if (!/this\.node\.parent\?\.parent/.test(touchMove)) {
    p.push("拖拽视觉没挂到 ShortcutBar 父节点（挂进 Layout 会撑变尺寸）");
  }
  const end = methodBody(slot, "private onSlotTouchEnd(");
  if (!/this\.dragVisual\.end\(\)/.test(end)) p.push("松手没收拖拽视觉");
  if (!/if \(!wasDragging\)[\s\S]*this\.onSlotClick\(\)/.test(end)) p.push("未越阈值没走原点击释放");
  // ④ 结算分流：栏外/自己 = 移除，别的槽 = 换位
  if (!/changeShortcutKey\(this\.index,\s*null\)/.test(end)) p.push("栏外/落回自己没走移除（skillId=null）");
  if (!/moveShortcutKey\(this\.index,\s*drop\.index\)/.test(end)) p.push("落到别的槽没走换位");

  // ⑤ 视觉独立 + 注入落点（避免 ShortcutKeySlot ↔ ShortcutKeyBar 循环 import）
  if (!/import ShortcutSlotDragVisual/.test(slot)) p.push("槽位没用独立拖拽视觉类");
  if (!/from "\.\.\/\.\.\/utils\/input\/ShortcutSlotDragVisual"/.test(slot)) p.push("视觉类路径不对");
  if (/import ShortcutKeyBar/.test(slot)) p.push("槽位 import 了 bar（循环依赖）");
  if (!/resolveDrop/.test(bar) || !/new ShortcutKeySlot\(/.test(bar)) p.push("bar 没给槽位注入落点解析");
  const visual = stripComments(src.visual);
  if (!/ItemFxView\.spawnDragGhost\(/.test(visual) || !/ItemFxView\.spawnDragHighlight\(/.test(visual)) p.push("视觉类没走 ItemFxView prefab 幽灵/高亮");
  const visualEnd = methodBody(visual, "public end()");
  if (!/this\.ghost\.destroy\(\)/.test(visualEnd) || !/this\.highlight\.destroy\(\)/.test(visualEnd)) {
    p.push("视觉类松手没销毁幽灵与高亮两个临时节点");
  }

  // ⑥ 图标 / 空槽都走 GoodSlot：填图 / 清槽必须在空槽 return 之前（否则换位 / 移除后旧图遗留）
  const updateIcon = methodBody(slot, "public updateIcon(");
  // 详情已通过 `...detail` 挂进 GoodSlot（不再用第二个 onHover 参数），
  // 判据只看首参确实是 good 对象，不锁后续透传字段。
  if (!/this\.goodSlot\.apply\(\{\s*good\b/.test(updateIcon)) {
    p.push("updateIcon 没走 GoodSlot 填图 / 清槽");
  }
  const applyAt = updateIcon.indexOf("this.goodSlot.apply(");
  // 行首锚定：注释里也提到过这句 return，不能用裸 indexOf 定位
  const guardHit = /^\s*if \(!this\.spriteSrc\) return;/m.exec(updateIcon);
  const guardAt = guardHit ? guardHit.index : -1;
  if (applyAt < 0 || (guardAt >= 0 && applyAt > guardAt)) {
    p.push("GoodSlot 填图 / 清槽被空槽 return 挡在后面");
  }
  const parts = stripComments(src.parts);
  const nodeIcon = methodBody(parts, "export function updateNodeIcon(");
  if (!/if \(!src\)/.test(nodeIcon) || !/sprite\.spriteFrame\s*=\s*null/.test(nodeIcon)) {
    p.push("updateNodeIcon 空 src 没清帧（旧 SpriteFrame 遗留）");
  }
  if (!/iconLoadSeq/.test(nodeIcon) || !/iconLoadSeq\.get\(node\)\s*===\s*seq/.test(nodeIcon)) {
    p.push("换图回调没带序号闸（在途旧帧会盖回已清空的槽）");
  }

  return p;
}

function main() {
  const src = Object.fromEntries(Object.entries(FILES).map(([k, rel]) => [k, read(rel)]));
  console.log("— 一、数据层：移除 + 单次换位 —");
  const problems = audit(src);
  for (const item of problems) check(item, false);
  if (problems.length === 0) check("", true);

  console.log("— 二、反证：关键路径删掉必须判红 —");

  // 反证 A：换位改回两次 changeShortcutKey（revision 冲突）
  {
    const bad = { ...src, storage: src.storage.replace("const moved = from.skillId;", "void changeShortcutKey(fromIndex, to.skillId);\n    const moved = from.skillId;") };
    check("反证 A：换位里出现 changeShortcutKey → 判红", audit(bad).some((x) => x.includes("拆成了两次")));
  }
  // 反证 B：移除分支改成 refresh（不写 null）
  {
    const bad = { ...src, slot: src.slot.replace("changeShortcutKey(this.index, null)", "StorageManager.refresh()") };
    check("反证 B：栏外不写 skillId=null → 判红", audit(bad).some((x) => x.includes("没走移除")));
  }
  // 反证 C：删掉换位结算
  {
    const bad = { ...src, slot: src.slot.replace("moveShortcutKey(this.index, drop.index)", "void 0") };
    check("反证 C：删掉换位结算 → 判红", audit(bad).some((x) => x.includes("没走换位")));
  }
  // 反证 D：手势去掉阈值
  {
    const bad = { ...src, slot: src.slot.replace("<= ShortcutKeySlot.DRAG_THRESHOLD", "<= 0") };
    check("反证 D：去掉阈值判定 → 判红", audit(bad).some((x) => x.includes("没用阈值")));
  }
  // 反证 E：视觉类不再销毁幽灵
  {
    const bad = { ...src, visual: src.visual.replace(/if \(this\.ghost && isValid\(this\.ghost\)\) this\.ghost\.destroy\(\);/, "") };
    check("反证 E：松手不销毁幽灵 → 判红", audit(bad).some((x) => x.includes("松手没销毁")));
  }
  // 反证 F：GoodSlot 填图 / 清槽挪到 return 之后（回到换位后旧图遗留的写法）
  // 当前实现已彻底删掉空槽早退，这里先还原那条早退并把它插回 apply 前面，
  // 再跑同一份判据 —— 若判据抓不到，说明⑥只是空壳。
  {
    const slot = src.slot.replace(
      /this\.goodSlot\.apply\(\{\s*good\b[^\n]*\);/,
      "if (!this.spriteSrc) return;\n    this.goodSlot.apply({ good, ...detail });",
    );
    check("反证 F：GoodSlot 清槽被 return 挡住 → 判红", audit({ ...src, slot }).some((x) => x.includes("被空槽 return 挡")));
  }
  // 反证 I：幽灵挂进带 Layout 的 ShortcutBar（this.node.parent）→ 撑变尺寸 → 判红
  {
    const slot = src.slot.replace("this.node.parent?.parent", "this.node.parent");
    check("反证 I：幽灵挂回 Layout 层 → 判红", audit({ ...src, slot }).some((x) => x.includes("撑变尺寸")));
  }
  // 反证 G：updateNodeIcon 空 src 不清帧（恢复成直接 return）
  {
    const parts = src.parts.replace(/if \(!src\) \{[\s\S]*?sprite\.spriteFrame = null;\s*return;\s*\}/, "if (!src) return;");
    check("反证 G：空 src 不清帧 → 判红", audit({ ...src, parts }).some((x) => x.includes("没清帧")));
  }
  // 反证 H：换图回调用旧帧盖回（去掉序号闸）
  {
    const parts = src.parts.replace(/iconLoadSeq\.get\(node\) === seq && /, "");
    check("反证 H：去掉序号闸 → 判红", audit({ ...src, parts }).some((x) => x.includes("没带序号闸")));
  }

  if (failures === 0) console.log("\nPASS：快捷栏拖出移除 / 拖入换位（单次请求 + 手势分流 + 视觉收尾 + GoodSlot 填图清槽 + 反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
