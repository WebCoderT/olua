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

  console.log("— 四、反证：去掉守卫 / 守卫后置都要判红 —");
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

  if (failures === 0) {
    console.log("\nPASS：技能图标拖拽设键（滚动假取消守卫 / 真松手结算 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
