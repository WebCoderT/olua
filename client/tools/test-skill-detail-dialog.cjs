#!/usr/bin/env node
/**
 * 技能详情弹窗守点（#1711）
 *
 * 只验逻辑，UI 由编辑器保证。
 *
 * B. 接线：Game 注入 SkillDetailBody / import / start；Body setPrefab·getPrefab·isComplete；
 *    详情 prefab 优先、缺件 fail fast；列表持有详情弹窗并在关闭时一并收；
 *    点行内名称开详情、升级后双向刷新；#1718 悬停图标开详情 / 移出只收悬停那一份。
 * C. 数据口径：详情表与玩法表同批重建，但玩法表不含击退/暴击等服务端结算字段；
 *    详情映射覆盖后台 DTO 的全量字段；整表重建；详情表只读不许玩法代码 import。
 *
 * 只守调用关系与数据映射，不锁颜色 / 字号 / 精确像素 / 文案登记 / uuid / 契约节点。
 * 用法：node client/tools/test-skill-detail-dialog.cjs
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 按大括号配对切方法体（注释里的字段名不算） */
const methodBody = (source, signature) => {
  const at = source.indexOf(signature);
  if (at < 0) throw new Error(`源码里找不到方法 ${signature}`);
  const open = source.indexOf("{", at + signature.length - 1);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`方法体没闭合：${signature}`);
};

try {
  const game = read("assets/ui/Game.ts");
  const listDialog = read("assets/ui/components/dialogs/SkillListDialog.ts");
  const row = read("assets/ui/components/dialogs/SkillRow.ts");
  const detailDialog = read("assets/ui/components/dialogs/SkillDetailDialog.ts");
  const detailBody = read("assets/ui/components/dialogs/SkillDetailBody.ts");
  const gameConfig = read("assets/configs/game-config.ts");
  const detailData = read("assets/configs/skill-detail.ts");

  //#region B. 接线
  console.log("— B. 接线 —");
  check("Game 有 @property skillDetailDialogPrefab", /@property\(\{ type: Prefab \}\)\s*\n\s*skillDetailDialogPrefab/.test(game));
  check("Game.start 注入 SkillDetailBody", /SkillDetailBody\.setPrefab\(this\.skillDetailDialogPrefab\)/.test(game));
  check("Game import SkillDetailBody", /import SkillDetailBody from "\.\/components\/dialogs\/SkillDetailBody"/.test(game));
  check("Body 有 setPrefab / getPrefab", /static setPrefab\(prefab: Prefab \| null\): void/.test(detailBody) && /static getPrefab\(\): Prefab \| null/.test(detailBody));
  check("Body 有 isComplete 自检", /public isComplete\(\): boolean/.test(detailBody));
  check("详情弹窗 prefab 优先、缺件 fail fast（#1857 批 2）", /getPrefab\(\)/.test(detailDialog) && /throw new Error\([\s\S]*fail fast/.test(detailDialog) && !/buildLegacy\(/.test(detailDialog));
  check("列表持有详情弹窗，关闭时一并收", /new SkillDetailDialog\(\)/.test(listDialog) && /this\.skillDetailDialog\.close\(\)/.test(listDialog));
  check("点行内名称打开详情，并把列表重建作为升级回调", /this\.skillDetailDialog\.open\(skillId, \(\) => this\.rebuild\(\)\)/.test(listDialog));
  check("列表升级成功后刷新详情", /this\.skillDetailDialog\.refresh\(\)/.test(listDialog));
  const applySig = /public apply\([\s\S]*?onUpgrade: \(\) => void,[\s\S]*?onOpenDetail: \(\) => void,[\s\S]*?\): void/s;
  check("SkillRow.apply 增加 onOpenDetail 回调", applySig.test(row));
  check("名称 / 说明两枚节点都绑详情入口", /\[this\.nameLabelNode, this\.descLabelNode\]/.test(row) && /node\.on\(Node\.EventType\.TOUCH_END, onOpenDetail, this\)/.test(row));
  check("详情入口重绑前先摘旧监听（行实例会复用）", /node\.targetOff\(this\)/.test(row));
  check("详情弹窗关闭清状态", /this\.skillId = null/.test(detailDialog));

  // #1718：悬停图标开详情，移出即关；两条入口的收尾互不串台
  const createRow = methodBody(listDialog, "private createRow(");
  check("图标 MOUSE_ENTER 打开详情并先收轻量 hover 提示", /MOUSE_ENTER[\s\S]{0,200}HoverTipManager\.hide\(\)[\s\S]{0,200}this\.skillDetailDialog\.show\(skillId, \(\) => this\.rebuild\(\)\)/.test(createRow));
  check("图标 MOUSE_LEAVE 只收悬停打开的那一份", /MOUSE_LEAVE, \(\) => this\.skillDetailDialog\.closeIfHovered\(\)/.test(createRow));
  check("行被销毁时也收悬停详情（不留孤儿窗）", /NODE_DESTROYED, \(\) => this\.skillDetailDialog\.closeIfHovered\(\)/.test(createRow));
  check("图标上不再挂轻量 showSkill（避免两份浮层叠加）", !/HoverTipManager\.showSkill/.test(createRow));
  check("悬停入口走独立 show，不复用「再点即关」的 open", /show\(skillId: SkillId, onUpgraded\?: \(\) => void\): void/.test(detailDialog));
  check("closeIfHovered 只认悬停来源", /closeIfHovered\(\): void \{\s*\n\s*if \(!this\.hovered\) return;/.test(detailDialog));
  check("悬停窗开窗后挪到列表右侧落点", /if \(hovered && this\.dialog[\s\S]{0,240}setPosition\(cfg\.hoverPosition\.x, cfg\.hoverPosition\.y, 0\)/.test(detailDialog));
  check("关闭时清 hovered 来源标记", /this\.hovered = false/.test(methodBody(detailDialog, "protected onClose()")));
  //#endregion

  //#region C. 数据口径
  console.log("\n— C. 数据口径 —");
  check("applySkillData 同批重建详情表", /applySkillDetailRows\(rows\)/.test(methodBody(gameConfig, "export function applySkillData(rows: SkillSeedLike[]): void")));
  const toSkill = methodBody(gameConfig, "function toSkillData(row: SkillSeedLike): SkillData & { id: SkillId }");
  const BATTLE_ONLY = ["pushDistance", "pushChance", "critRate", "critDamage", "defIgnore", "secondHitRatio", "pullDistance"];
  for (const field of BATTLE_ONLY) {
    // 注释里提字段名不算（#670 那条守点注释就在函数体里）
    const code = toSkill.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
    check(`玩法表 toSkillData 不带 ${field}（只在详情表展示）`, !new RegExp(`\\b${field}\\b`).test(code));
  }
  for (const field of BATTLE_ONLY) {
    check(`详情映射覆盖后台字段 ${field}`, new RegExp(`${field}: finite\\(row\\.${field}\\)`).test(detailData));
  }
  check("详情表整表重建（后台删行不残留）", /skillDetails\.clear\(\)/.test(detailData));
  check("详情表只读：玩法代码不许 import", !/import .*skill-detail/.test(read("assets/configs/skill.ts")) && !/import .*skill-detail/.test(read("assets/ui/core/SkillManager.ts")));
  //#endregion

  if (failures === 0) {
    console.log("\nPASS：技能详情弹窗（接线 / 数据口径）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
