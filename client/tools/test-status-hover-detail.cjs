#!/usr/bin/env node
/**
 * 状态详情迁移到统一详情弹窗（GoodDetailDialog.prefab）守点
 *
 * 只校验逻辑接线，不锁具体外观数值：
 * 1. AttrRow.prefab 的 key / value 两枚 TextLabel 已接回：GoodDetailBody 按 rows 生成并可单独刷新属性行；
 * 2. dialog-builder 不再导出 updateHoverDetailRow，但保留 hideDelayMs 选项（0 = 移出立即收起）；
 * 3. HoverTipManager.bindStatusHover 走 bindGoodHoverDetail + buildEntityDetail，
 *    tick 每帧只判到期收起，归零 / hide 时收起并解绑；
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
const texts = read("client/assets/configs/texts.ts");
const textsHas = (key, value) => new RegExp(`^\\s*${key}: "${value}",`, "m").test(texts);

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

try {
  console.log("— 一、GoodDetailBody 属性行已接回 —");
  const body = read("client/assets/ui/features/item/GoodDetailBody.ts");
  const rowView = read("client/assets/ui/features/item/GoodDetailRowView.ts");
  check(/public updateRowValue\(/.test(body), "GoodDetailBody 暴露 updateRowValue 供逐行刷新");
  check(/GoodDetailRowView\.instantiate\(\)/.test(body) && /\.apply\(goodDetailRowLabel\(row\.key\), row\.value, row\.color\)/.test(body), "按 rows 动态生成属性行并填 key / value");
  check(/contentBody\.active = visibleRows\.length > 0/.test(body), "有可见属性行时显示容器，无行隐藏");
  const rowLabels = read("client/assets/configs/good-detail-rows.ts");
  check(
    /GOOD_DETAIL_ATTRIBUTE_KEYS = new Set\(\[[\s\S]*?"physicalAttack"[\s\S]*?"combat"/.test(rowLabels) &&
      /export function isZeroAttributeValue\(value: string\): boolean[\s\S]*?\^0%\?\$[\s\S]*?\^0%\?\\s\*-\\s\*0%\?\$/.test(rowLabels),
    "定义了战斗属性 key 集合与 0 值判定（单值 / 区间）",
  );
  check(
    /const visibleRows = \(data\.rows \?\? \[\]\)\.filter\([\s\S]*?GOOD_DETAIL_ATTRIBUTE_KEYS\.has\(row\.key\) && isZeroAttributeValue\(row\.value\)[\s\S]*?for \(const row of visibleRows\)/.test(body),
    "数值全为 0 的战斗属性词条不生成行，等级 / 回收价 / 剩余时间等非属性行不受影响",
  );
  check(/GoodDetailRowView\.setPrefab\(this\.goodDetailRowPrefab\)/.test(read("client/assets/ui/Game.ts")), "Game 场景注入属性行 prefab");
  check(
    /\{ key: "occupation", label: "职业" \}[\s\S]*?\{ key: "sex", label: "性别" \}/.test(rowLabels),
    "属性行表含穿戴要求职业 / 性别两行",
  );
  const builder = read("client/assets/ui/helpers/parts/dialog-builder.ts");
  check(
    /EQUIPMENT_OCCUPATION_TEXT_KEYS\[good\.occupation\]/.test(builder) &&
      /rows\.push\(\{ key: "occupation", value: occupationKey \? getText\(occupationKey\) : good\.occupation \}\)/.test(builder) &&
      /EQUIPMENT_SEX_TEXT_KEYS\[good\.sex\]/.test(builder) &&
      /rows\.push\(\{ key: "sex", value: sexKey \? getText\(sexKey\) : good\.sex \}\)/.test(builder),
    "装备详情按 equipment.occupation / equipment.sex 显示穿戴要求",
  );
  // 穿戴要求文案与服务端 game-enums 的 OCCUPATION_LABELS / SEX_LABELS 逐值一致
  const enums = read("server/src/common/constants/game-enums.ts");
  const occupationBlock = /export const OCCUPATION_LABELS[\s\S]*?\};/.exec(enums)?.[0] ?? "";
  const sexBlock = /export const SEX_LABELS[\s\S]*?\};/.exec(enums)?.[0] ?? "";
  for (const matched of occupationBlock.matchAll(/"(\d)"\s*:\s*"([^"]+)"/g)) {
    check(textsHas(`label_equip_occupation_${matched[1]}`, matched[2]), `职业 ${matched[1]} 文案与服务端一致（${matched[2]}）`);
  }
  for (const matched of sexBlock.matchAll(/"(\d)"\s*:\s*"([^"]+)"/g)) {
    check(textsHas(`label_equip_sex_${matched[1]}`, matched[2]), `性别 ${matched[1]} 文案与服务端一致（${matched[2]}）`);
  }
  check(
    /static instantiate\(\): Node/.test(rowView) &&
      /@property\(\{ type: Label \}\)\s+public keyLabel[\s\S]*?@property\(\{ type: Label \}\)\s+public valueLabel[\s\S]*?key\.string = keyText;[\s\S]*?value\.string = valueText/.test(rowView),
    "属性行组件以可序列化 @property 绑定并填 prefab 中烘好的两枚 TextLabel",
  );

  console.log("— 二、dialog-builder 悬停复用入口 —");
  check(!/export function updateHoverDetailRow/.test(builder), "不再导出 updateHoverDetailRow");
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
  check(/static tick\(\)[\s\S]*?\}[\s\S]*?static remainingValue/.test(manager) && !/updateHoverDetailRow/.test(manager), "tick 只判到期收起，不逐帧重建属性行");
  check(/if \(this\.statusRemainingProvider\(\) <= 0\) this\.hide\(\);/.test(manager), "状态到期立即收起");
  check(/static hide\(\)[\s\S]*?if \(this\.detachStatus\) \{\s*this\.detachStatus\(\);/.test(manager), "hide 解绑状态详情监听");
  check(/static remainingValue\(seconds: number\)[\s\S]*?hover_row_seconds_value[\s\S]*?hover_row_ready_value/.test(manager), "remaining 行文案走 value-only key");
  check(/if \(!Number\.isFinite\(seconds\)\) return getText\("hover_row_permanent_value"\)/.test(manager), "永久状态（Infinity）显示「永久」而不是「Infinity 秒」");

  console.log("— 四、StatusIconBar 事件不重复绑定 —");
  const statusBar = read("client/assets/ui/features/hud/StatusIconBar.ts");
  check(/HoverTipManager\.bindStatusHover\(badge, icon\)/.test(statusBar), "图标创建时调 bindStatusHover");
  check(!/MOUSE_ENTER/.test(statusBar) && !/MOUSE_LEAVE/.test(statusBar), "不再自己绑 MOUSE_ENTER / MOUSE_LEAVE");
  check(/const detachHover = HoverTipManager\.bindStatusHover\(badge, icon\)/.test(statusBar), "逐图标保存解绑函数");
  check(/NODE_DESTROYED[\s\S]*?detachHover\(\);[\s\S]*?HoverTipManager\.hide\(\)/.test(statusBar), "图标销毁解绑自身监听并清管理器刷新状态");

  console.log("— 五、文案与保留范围 —");
  check(/hover_row_seconds_value: "\{seconds\} 秒"/.test(texts) && /hover_row_ready_value: "就绪"/.test(texts), "属性行 value 文案不带前缀");
  check(/hover_row_permanent_value: "永久"/.test(texts), "永久状态文案为「永久」");
  const nobleDialog = read("client/assets/ui/features/growth-noble/NobleDialog.ts");
  check(/renderPrivileges\(/.test(nobleDialog) && /fillPrivilegeRow\(/.test(nobleDialog), "贵族特权行已烘进 NobleDialog 静态填充");
  check(!fs.existsSync(path.join(REPO_ROOT, "client/assets/ui/features/dialogs/NoblePrivilegeCard.ts")), "孤儿脚本 NoblePrivilegeCard.ts 已删除");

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
