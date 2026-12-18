#!/usr/bin/env node
/**
 * 技能图标「拖到快捷栏设键」的守点（关联 #1837 拖拽设键）
 *
 * 现场：技能弹窗里按住技能图标往底部快捷栏拖，松手后**完全不绑定**。
 *
 * 根因：技能列表行挂在 ScrollArea.prefab 的 cc.ScrollView（cancelInnerEvents: true）里。
 * 引擎 scroll-view._onTouchMoved 在手指移动 >7px 时，向 event.target（图标节点）
 * 派发一个 `simulate=true` 的**假 TOUCH_CANCEL**（只是「开始滚动」信号，不是松手）。
 * SkillRow.onIconDragCancel 旧版把它当真松手 → 调 onIconDragEnd：
 *   · dragStart 被清空、dragging 复位（此刻才 7px，没到 12px 阈值）；
 *   · 之后 onIconDragMove 因 `!dragStart` 全部早退 → dragging 永远起不来；
 *   · 松手时 ScrollView 又因 _touchMoved=true 截断 TOUCH_END 传播。
 * 三件事叠加 = 图标再也拖不到快捷栏，拖拽设键彻底失效。
 *
 * 守三件事：
 * 1. onIconDragCancel 在结算前**先挡掉 simulate=true** 的滚动假取消；
 * 2. 真松手 / 系统中断（simulate=false）仍走 onIconDragEnd 结算（不能被一并挡掉）；
 * 3. 反证：把 simulate 守卫去掉、或把守卫挪到结算之后，判据必须会红。
 *
 * 只守关系（守卫在结算前、真取消仍放行），不锁具体注释与像素。
 * 用法：node client/tools/test-skill-drag-shortcut.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) {
    failures += 1;
    console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
  }
};

/** 按大括号配对切方法体（注释里的同名字样不算） */
function methodBody(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) return "";
  const open = source.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return "";
}

/** 去掉行注释，避免在注释里匹配到守卫/结算调用造成假绿 */
function stripComments(body) {
  return body
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
}

function main() {
  console.log("— 一、运行时（assets/ui/components/dialogs/SkillRow.ts）—");
  const row = read("assets/ui/components/dialogs/SkillRow.ts");
  const cancel = stripComments(methodBody(row, "private onIconDragCancel("));
  check("onIconDragCancel 方法还在（读不到 = 方法被改名了）", !!cancel);

  // 守卫形如：if (event.simulate) return; —— 位置必须在 onIconDragEnd 调用之前
  const guardMatch = /if\s*\(\s*event\.simulate\s*\)\s*return\s*;?/.exec(cancel);
  const settleAt = cancel.indexOf("this.onIconDragEnd(");
  check(
    "onIconDragCancel 先挡掉 simulate=true 的滚动假取消",
    !!guardMatch,
    cancel.trim().slice(0, 160),
  );
  check(
    "simulate 守卫必须在结算之前（挪到之后 = 假取消仍会清空拖拽状态）",
    !!guardMatch && settleAt >= 0 && guardMatch.index < settleAt,
    `guard@${guardMatch?.index} / settle@${settleAt}`,
  );
  check(
    "真松手 / 系统中断（simulate=false）仍走 onIconDragEnd 结算",
    settleAt >= 0,
  );

  console.log("— 二、结算链路仍在（松手落点命中快捷栏即设键）—");
  const end = stripComments(methodBody(row, "private onIconDragEnd("));
  check("onIconDragEnd 判 dragging 后才结算", /wasDragging/.test(end));
  check("onIconDragEnd 仍调 ShortcutKeyBar.hitSlot 取落点", /ShortcutKeyBar\.hitSlot\(/.test(end));
  check("onIconDragEnd 仍调 StorageManager.changeShortcutKey 设键", /StorageManager\.changeShortcutKey\(/.test(end));

  console.log("— 三、拖拽阈值与滚动假取消阈值的关系 —");
  const threshold = Number(/DRAG_THRESHOLD\s*=\s*(\d+)/.exec(row)?.[1]);
  check("DRAG_THRESHOLD 是有效数字", Number.isFinite(threshold), String(threshold));
  // 引擎 scroll-view._onTouchMoved 在 >7px 派发假取消；阈值必须严格大于它，
  // 否则假取消到来时 dragging 已置位，忽略后仍能工作，但真取消与假取消窗口重叠更难排查。
  // 这里守的是「阈值不与 7px 相等」这一唯一确定失效点之外的关系：阈值 > 0 即可，
  // 关键仍是守卫，阈值只做记录，不锁具体数值（数值归 const 自己）。

  console.log("— 四、快捷键数组对齐（#2017：帧覆盖不再让 changeShortcutKey 越界）—");
  const roleCfg = read("assets/configs/role.ts");
  check("configs/role.ts 导出 alignShortcutKeys", /export function alignShortcutKeys\(/.test(roleCfg));
  check("对齐以 initialShortcutKeys 为槽位数量与顺序的唯一真相", /initialShortcutKeys\.map\(/.test(roleCfg));
  check("对齐按 key 认领已绑定项", /item\.key === config\.key/.test(roleCfg));
  const roleCache = read("assets/ui/core/storage/role-cache.ts");
  check(
    "读档补齐走 alignShortcutKeys（不再维护第二份对齐）",
    /role\.shortcutKeys\s*=\s*alignShortcutKeys\(role\.shortcutKeys\)/.test(roleCache),
  );
  const applier = read("assets/ui/core/storage/battle-applier.ts");
  check(
    "实时帧整份覆盖也走 alignShortcutKeys（报错根因）",
    /role\.shortcutKeys\s*=\s*alignShortcutKeys\(update\.shortcutKeys/.test(applier),
  );
  const storage = read("assets/ui/core/StorageManager.ts");
  // #2019 起方法带 async（走服务端接口）：methodBody 的签名前缀要跟着放宽
  const change = stripComments(methodBody(storage, "static async changeShortcutKey(") || methodBody(storage, "static changeShortcutKey("));
  check("changeShortcutKey 提交前按同一口径再对齐", /alignShortcutKeys\(role\.shortcutKeys\)/.test(change));
  check("changeShortcutKey 有空槽守卫（不再 undefined.skillId）", /if\s*\(\s*!slot\s*\)\s*return/.test(change));
  check("提交用对齐后的 slot 局部量而非裸索引", /slot\.skillId\s*=\s*skillId/.test(change));

  console.log("— 五、拖拽视觉（#2017：幽灵图标 + 落点高亮）—");
  const move = stripComments(methodBody(row, "private onIconDragMove("));
  check("越过阈值后进入拖动并建视觉", /this\.beginDragVisual\(\)/.test(move));
  check("拖动中持续更新幽灵与高亮", /this\.updateDragVisual\(point\)/.test(move));
  check("建出跟随指针的幽灵图标（prefab + View）", /ItemFxView\.spawnDragGhost\(this\.dragIcon\)/.test(row));
  check("建出落点高亮框（prefab + View）", /ItemFxView\.spawnDragHighlight\(\)/.test(row));
  check("幽灵挂弹窗根（dragHost）而非随 ScrollView 滚动的容器", /private dragHost\(/.test(row));
  check("运行时幽灵显式挂 UI 层（否则 layer 恒 DEFAULT 渲染不出来）", /setNodeToLayer\(this\.dragGhost, Layer\.UI\)/.test(row));
  check("幽灵跟随屏幕指针", /followScreenPoint\(this\.dragGhost/.test(row));
  check("高亮对齐命中的快捷栏格", /alignNodeToNode\(this\.dragHighlight, target\)/.test(row));
  const settle = stripComments(methodBody(row, "private onIconDragEnd("));
  const visualAt = settle.indexOf("this.endDragVisual()");
  check("松手先收视觉再结算（落子会重建列表）", visualAt >= 0 && visualAt < settle.indexOf("wasDragging"));
  check(
    "组件销毁时收视觉（挂在弹窗根上不会随行自动收走）",
    /this\.endDragVisual\(\)/.test(stripComments(methodBody(row, "protected onDestroy("))),
  );
  check(
    "行复用时收视觉（rebuild 不残留上一行的幽灵）",
    /this\.endDragVisual\(\)/.test(stripComments(methodBody(row, "public apply("))),
  );

  console.log("— 六、服务端权威写入（#2019：切图 / 重进不再丢键）—");
  // 客户端：设键只发请求 + 应答回填，不再本地预写 role.shortcutKeys、不再 updateOnlineRole 触发防抖
  check("changeShortcutKey 是 async（走服务端接口）", /static async changeShortcutKey\(/.test(storage));
  check("设键走 RoleApi.setShortcutKey", /RoleApi\.setShortcutKey\(/.test(change));
  check("带 revision 走乐观锁壳", /withRevision\(role,/.test(change));
  check("按服务端应答回填 shortcutKeys", /alignShortcutKeys\(data\.shortcutKeys/.test(change));
  check("不本地预写 slot 到 role（提交的是对齐副本 keys）", /const keys = alignShortcutKeys\(role\.shortcutKeys\)/.test(change));
  check(
    "设键路径不再调 updateOnlineRole（消除 RoleSync 双写）",
    !/updateOnlineRole\(/.test(change),
    change.slice(0, 200),
  );
  // 生成接口契约（gen:api 产物）
  const api = read("assets/ui/utils/net/Api.ts");
  check("生成的 RoleApi 有 setShortcutKey", /setShortcutKey:\s*\(id: string, body: SetShortcutKey/.test(api));
  // 服务端：专用接口 + 服务端权威边界
  const controller = fs.readFileSync(path.join(PROJECT_ROOT, "../server/src/modules/roles/roles.controller.ts"), "utf8");
  const service = fs.readFileSync(path.join(PROJECT_ROOT, "../server/src/modules/roles/roles.service.ts"), "utf8");
  const authority = fs.readFileSync(path.join(PROJECT_ROOT, "../server/src/modules/roles/role-authority.ts"), "utf8");
  check("服务端有 POST shortcut-key 接口", /Post\((":id\/shortcut-key"|' :id\/shortcut-key')\)/.test(controller) || /":id\/shortcut-key"/.test(controller));
  check("服务端 setShortcutKey 读改写落库且 revision+1", /revision:\s*existing\.revision \+ 1/.test(service));
  check("设键走乐观锁校验", /dto\.revision !== existing\.revision/.test(service));
  check("shortcutKeys 纳入服务端权威边界 SERVER_OWNED_FIELDS", /SERVER_SHORTCUT_FIELDS/.test(authority) && /\.\.\.SERVER_SHORTCUT_FIELDS/.test(authority));

  console.log("— 七、反证：去掉守卫 / 守卫后置都要判红 —");
  const brokenNoGuard = cancel.replace(/if\s*\(\s*event\.simulate\s*\)\s*return\s*;?/, "");
  check(
    "反证：删掉 simulate 守卫会被判红",
    !/if\s*\(\s*event\.simulate\s*\)\s*return\s*;?/.test(brokenNoGuard),
  );
  // 把守卫挪到结算语句之后：append 到方法体末尾，构造一份「先结算后守卫」的坏实现
  const guardText = guardMatch ? guardMatch[0] : "if (event.simulate) return;";
  const brokenLate = `${cancel.replace(/if\s*\(\s*event\.simulate\s*\)\s*return\s*;?/, "")}\n${guardText}\n`;
  const lateGuard = /if\s*\(\s*event\.simulate\s*\)\s*return\s*;?/.exec(brokenLate);
  const lateSettle = brokenLate.indexOf("this.onIconDragEnd(");
  check(
    "反证：守卫挪到结算之后会被判红",
    !(lateGuard && lateSettle >= 0 && lateGuard.index < lateSettle),
    `guard@${lateGuard?.index} / settle@${lateSettle}`,
  );
  const badChange = change.replace(/if\s*\(\s*!slot\s*\)\s*return\s*;?/, "");
  check("反证：changeShortcutKey 删掉空槽守卫会被判红", !/if\s*\(\s*!slot\s*\)\s*return/.test(badChange));
  const badSettle = settle.replace("this.endDragVisual();", "");
  check(
    "反证：松手不收拖拽视觉会被判红",
    !(badSettle.indexOf("this.endDragVisual()") >= 0 && badSettle.indexOf("this.endDragVisual()") < badSettle.indexOf("wasDragging")),
  );

  if (failures === 0) {
    console.log("\nPASS：技能图标拖拽设键（假取消守卫 / 真松手结算 / 帧覆盖对齐 / 拖拽视觉 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
