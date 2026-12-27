#!/usr/bin/env node
/**
 * 状态详情迁移到统一详情弹窗（GoodDetailDialog.prefab）守点
 *
 * 只校验逻辑接线，不锁具体外观数值：
 * 1. GoodDetailBody 提供按 key 改行值的 updateRowValue（不重建行节点）；
 * 2. dialog-builder 导出 updateHoverDetailRow 与 hideDelayMs 选项（0 = 移出立即收起）；
 * 3. HoverTipManager.bindStatusHover 走 bindGoodHoverDetail + buildEntityDetail，
 *    tick 每帧只改 remaining 行 value，归零 / hide 时收起并解绑；
 * 4. 批量绑定状态图标时不在绑定期 hide() 解绑其它图标，只在真正悬停（onShow）登记当前图标，
 *    避免全量重建后只剩最后一个图标能弹窗；每个图标销毁时解绑自己的监听；
 * 5. 文案拆列：value 不带前缀（keyLabel 已显示「剩余时间」）；永久状态（Infinity）显示「永久」而不是「Infinity 秒」；
 *    贵族特权卡已烘进 NobleDialog，NoblePrivilegeCard 脚本已下线。
 *
 * 用法：node client/tools/test-status-hover-detail.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8").replace(/\r\n/g, "\n");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

try {
  console.log("— 一、GoodDetailBody 动态行只改值不重建 —");
  const body = read("client/assets/ui/components/dialogs/GoodDetailBody.ts");
  check(/public updateRowValue\(key: string, value: string\): void/.test(body), "GoodDetailBody 暴露 updateRowValue");
  check(
    /goodDetailRowLabel\(key\)[\s\S]*?getComponent\(GoodDetailRowView\)[\s\S]*?row\.keyLabel!\.string === label[\s\S]*?row\.valueLabel!\.string = value/.test(body),
    "按 key 文案定位属性行并只改 valueLabel.string",
  );
  const updateBody = body.slice(body.indexOf("public updateRowValue"));
  check(!/instantiate|destroy\(|removeFromParent/.test(updateBody), "updateRowValue 不重建行节点");

  console.log("— 二、dialog-builder 悬停复用入口 —");
  const builder = read("client/assets/ui/helpers/parts/dialog-builder.ts");
  check(
    /export function updateHoverDetailRow/.test(builder) && /hoverView\.body\.updateRowValue\(key, value\)/.test(builder),
    "导出 updateHoverDetailRow 并转发到复用实例",
  );
  check(/hideDelayMs\?: number/.test(builder) && /const hideDelayMs = options\?\.hideDelayMs \?\? HOVER_DETAIL_HIDE_DELAY_MS/.test(builder), "bindGoodHoverDetail 支持自定义收起延迟");
  check(/if \(hideDelayMs <= 0\) \{\s*hideNow\(\);\s*return;\s*\}/.test(builder), "hideDelayMs=0 时 MOUSE_LEAVE 立即收起");
  check(/onShow\?: \(\) => void/.test(builder) && /onHide\?: \(\) => void/.test(builder), "支持 onShow / onHide 回调");
  check(
    /hoverOwner = anchor;\s*options\?\.onShow\?\.\(\);/.test(builder) && /hoverView\.node\.active = false;\s*options\?\.onHide\?\.\(\);/.test(builder),
    "展示 / 收起时触发回调",
  );

  console.log("— 三、HoverTipManager 状态详情接线 —");
  const manager = read("client/assets/ui/core/HoverTipManager.ts");
  check(/static bindStatusHover\(badge: StatusBadge, anchor: Node\): \(\) => void/.test(manager), "提供 bindStatusHover 给状态图标绑定一次并返回解绑函数");
  check(
    /bindGoodHoverDetail\(anchor, detail\.good, \{[\s\S]*?detail,[\s\S]*?detailKey: `status:\$\{badge\.id\}`[\s\S]*?hideDelayMs: 0/.test(manager),
    "状态详情走统一悬停窗、按状态 id 去重、移出立即收起",
  );
  const bindStatusBody = manager.slice(manager.indexOf("static bindStatusHover"), manager.indexOf("static hide"));
  check(!/this\.hide\(\)/.test(bindStatusBody), "绑定阶段不 hide()，避免批量重建时互相解绑图标监听");
  check(/onShow: \(\) => \{[\s\S]*?this\.detachStatus = detach;[\s\S]*?this\.statusRemainingProvider = provider;/.test(bindStatusBody), "真正悬停展示时才登记当前图标");
  check(/buildEntityDetail\(\s*\{ icon: status\.icon \}/.test(manager), "状态详情复用 buildEntityDetail 组装头部与属性行");
  check(/\{ key: "remaining", value: this\.remainingValue\(seconds\) \}/.test(manager), "状态详情只显示 remaining 行");
  check(/static tick\(\)[\s\S]*?updateHoverDetailRow\("remaining", this\.remainingValue\(seconds\)\)/.test(manager), "每帧只刷新 remaining 行 value");
  check(/if \(seconds <= 0\) \{\s*this\.hide\(\);/.test(manager), "状态到期立即收起");
  check(/static hide\(\)[\s\S]*?if \(this\.detachStatus\) \{\s*this\.detachStatus\(\);/.test(manager), "hide 解绑状态详情监听");
  check(/static remainingValue\(seconds: number\)[\s\S]*?hover_row_seconds_value[\s\S]*?hover_row_ready_value/.test(manager), "remaining 行文案走 value-only key");
  check(/if \(!Number\.isFinite\(seconds\)\) return getText\("hover_row_permanent_value"\)/.test(manager), "永久状态（Infinity）显示「永久」而不是「Infinity 秒」");

  console.log("— 四、StatusIconBar 事件不重复绑定 —");
  const statusBar = read("client/assets/ui/components/hud/StatusIconBar.ts");
  check(/HoverTipManager\.bindStatusHover\(badge, icon\)/.test(statusBar), "图标创建时调 bindStatusHover");
  check(!/MOUSE_ENTER/.test(statusBar) && !/MOUSE_LEAVE/.test(statusBar), "不再自己绑 MOUSE_ENTER / MOUSE_LEAVE");
  check(/const detachHover = HoverTipManager\.bindStatusHover\(badge, icon\)/.test(statusBar), "逐图标保存解绑函数");
  check(/NODE_DESTROYED[\s\S]*?detachHover\(\);[\s\S]*?HoverTipManager\.hide\(\)/.test(statusBar), "图标销毁解绑自身监听并清管理器刷新状态");

  console.log("— 五、文案与保留范围 —");
  const texts = read("client/assets/configs/texts.ts");
  check(/hover_row_seconds_value: "\{seconds\} 秒"/.test(texts) && /hover_row_ready_value: "就绪"/.test(texts), "属性行 value 文案不带前缀");
  check(/hover_row_permanent_value: "永久"/.test(texts), "永久状态文案为「永久」");
  const nobleDialog = read("client/assets/ui/components/dialogs/NobleDialog.ts");
  check(/renderPrivileges\(/.test(nobleDialog) && /fillPrivilegeRow\(/.test(nobleDialog), "贵族特权行已烘进 NobleDialog 静态填充");
  check(!fs.existsSync(path.join(REPO_ROOT, "client/assets/ui/components/dialogs/NoblePrivilegeCard.ts")), "孤儿脚本 NoblePrivilegeCard.ts 已删除");

  if (failures === 0) {
    console.log("\nPASS：状态详情已迁入 GoodDetailDialog，动态行刷新与收起链路完整。");
  } else {
    console.error(`\nFAIL：${failures} 项守点失败`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error("守点执行异常：", error);
  process.exitCode = 1;
}
