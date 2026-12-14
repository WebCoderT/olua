#!/usr/bin/env node
/**
 * 弹窗再次打开置顶守点
 *
 * 缓存复用型弹窗（背包 / 角色 / 商城 / 称号等 retainDialogOnClose）关闭时只隐藏、不销毁。
 * Cocos 的 addChild 对「已在同父节点下」的节点是 no-op（setParent 早退），所以再次打开时
 * 兄弟顺序没变，窗口会一直留在先打开的 A 后面。这里钉住统一入口：登记弹窗后显式
 * 走一次弹窗间置顶，快捷键 / 底部按钮两条路径都覆盖，同时不越过临时浮层。
 *
 * 用法：node client/tools/test-dialog-reopen-front.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const layer = read("assets/ui/core/LayerManager.ts");
const kit = read("assets/ui/components/dialogs/dialog-kit.ts");
const bottomBar = read("assets/ui/components/hud/BottomBar.ts");

let passed = 0;
const failures = [];
function check(ok, label) {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}`);
  } else {
    failures.push(label);
    console.log(`  [!!] ${label}`);
  }
}

console.log("— 统一登记入口：登记后显式置顶 —");
const addBlock = layer.match(/static addDialogToUILayer\(node: Node\) \{[\s\S]*?\n  \}/)?.[0] ?? "";
check(/this\.dialogNodes\.push\(node\)/.test(addBlock), "addDialogToUILayer 先完成弹窗登记");
check(/this\.dialogNodes\.push\(node\);[\s\S]*?^[ \t]*this\.raiseDialog\(node\);/m.test(addBlock), "登记之后调用 raiseDialog 把再次打开的弹窗提到上方（非注释）");
check(/no-op|setParent/.test(addBlock), "注释钉住根因：同父节点 addChild 是 no-op，不能靠它重排");
check(!/bringOverlayToFront/.test(addBlock), "弹窗置顶只走 raiseDialog，不无条件越过临时浮层");
check(/this\.addToUILayer\(node\)/.test(addBlock), "首次打开仍走原图层挂载路径，行为不变");

console.log("— 缓存复用路径确实经过该入口 —");
const reuseBlock = kit.match(/if \(this\.dialog && isValid\(this\.dialog\)\) \{[\s\S]*?\/\/ 弹窗已在场景切换中被销毁时/)?.[0] ?? "";
check(/this\.dialog\.active = true/.test(reuseBlock), "BaseDialog 复用缓存时先恢复 active");
check(/LayerManager\.addDialogToUILayer\(this\.dialog\)/.test(reuseBlock), "复用缓存后重新登记（置顶随登记一起发生）");
check(/protected retainDialogOnClose = false/.test(kit), "BaseDialog 保留 retainDialogOnClose 开关（关闭可只隐藏）");

console.log("— 置顶范围：只在弹窗之间，不越过临时浮层 —");
const raiseBlock = layer.match(/static raiseDialog\(node: Node\) \{[\s\S]*?\n  \}/)?.[0] ?? "";
check(/for \(const item of this\.dialogNodes\)/.test(raiseBlock), "置顶目标只在已登记弹窗里计算");
check(/topIndex = Math\.max\(topIndex, item\.getSiblingIndex\(\)\)/.test(raiseBlock), "取已登记弹窗中最大的兄弟序号作为目标位置");
check(/!item\.active \|\| item\.parent !== parent\) continue/.test(raiseBlock), "已关闭 / 换父节点的弹窗不参与排序");
check(/if \(topIndex <= index\) return/.test(raiseBlock), "已经在最上层时不重复改动兄弟序号（幂等）");

console.log("— 快捷键 / 底部按钮共用同一条 open 路径 —");
const handlers = bottomBar.match(/private get bottomNavBarButtons\(\)[\s\S]*?return bottomNavItems\.map/)?.[0] ?? "";
check(/bag: \(\) => this\.bagDialog\.open\(\)/.test(handlers), "底栏背包入口走统一的 open()");
check(/role: \(\) => this\.roleInfoDialog\.open\(\)/.test(handlers), "底栏角色入口走统一的 open()");
check(/skill: \(\) => this\.skillListDialog\.open\(\)/.test(handlers), "底栏技能入口走统一的 open()");
check(/SettingsDialog|openSettings/.test(bottomBar) || /settings: \(\) => this\.settingsDialog\.open\(\)/.test(handlers), "设置入口同样走 open()");

console.log("");
if (failures.length === 0) {
  console.log(`PASS：弹窗再次打开置顶守点（共 ${passed} 条断言）`);
  process.exit(0);
}
console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
process.exit(1);
