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

  // 2026-12-16：详情入口从「悬停图标」改为行尾「详情」按钮；图标只剩拖拽设键
  const createRow = methodBody(listDialog, "private createRow(");
  check("createRow 不再绑 MOUSE_ENTER / MOUSE_LEAVE / NODE_DESTROYED", !/MOUSE_ENTER|MOUSE_LEAVE|NODE_DESTROYED/.test(createRow));
  check("列表不再 import HoverTipManager", !/HoverTipManager/.test(listDialog));
  check("详情弹窗无悬停 show / closeIfHovered / hovered", !/closeIfHovered\(\)|hoverPosition|private hovered|\bshow\(skillId: SkillId, onUpgraded\?:/.test(detailDialog.replace(/^\s*\*[\s\S]*?$/gm, "")));
  check("SkillRow 有 infoButton 引用", /infoButtonNode: Node \| null = null/.test(row) && /get infoButton\(\): ToneButton/.test(row));
  check("SkillRow.apply 绑详情按钮事件（只绑事件不改样式）", /this\.infoButton\.onTap\(onOpenDetail, this\)/.test(row));
  check("prefab 生成器含 skill_info 按钮", /skill_info/.test(require("fs").readFileSync(require("path").join(__dirname, "lib/skill-row-parts.cjs"), "utf8")));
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

  //#region D. 静态字段框架（2026-12-16：固定框架 + 字段名烘进 prefab，运行时只填值）
  console.log("\n— D. 静态字段框架 —");
  const detailPrefab = read("assets/ui/prefabs/dialogs/SkillDetailDialog.prefab");
  const prefabFields = [...detailPrefab.matchAll(/"_name": "sd_f_(\w+)"/g)].map((m) => m[1]);
  const codeFields = [...detailDialog.matchAll(/setField\(\s*"skill_detail_field_(\w+)"/g)].map((m) => m[1]);
  check("四段标题烘进 prefab", ["basic", "growth", "combat", "effects"].every((k) => detailPrefab.includes(`sd_sec_${k}`)));
  check("三个动态档数容器在 prefab", ["cooldown", "mp", "damage"].every((k) => detailPrefab.includes(`sd_dyn_${k}`)));
  check("代码用到的字段行全部在 prefab", [...new Set(codeFields)].every((k) => prefabFields.includes(k)), [...new Set(codeFields)].filter((k) => !prefabFields.includes(k)).join(","));
  check("字段行的 value 节点有 sd_v_ 命名", prefabFields.every((k) => detailPrefab.includes(`sd_v_${k}`)));
  check("render 不再 removeAllChildren 全动态建行", !/view\.content\.removeAllChildren\(\)/.test(detailDialog));
  check("运行时只切 active / 填 string，不 setPosition 摆静态行", /resetStatic\(\)/.test(detailDialog) && /row\.active = true/.test(detailDialog));
  check("静态框架生成器登记", require("fs").existsSync(require("path").join(__dirname, "gen-skill-detail-static.cjs")));

  // 2026-12-17 #2155：字段值位烘占位符 + 动态行复用 prefab 模板（编辑器改模板即生效）
  const addFieldTo = methodBody(detailDialog, "private addFieldTo(");
  const resetStatic = methodBody(detailDialog, "private resetStatic()");
  check("值位烘了可视化占位符（编辑器可见，运行时会被快照重写）", (detailPrefab.match(/"value": "示例值"/g) ?? []).length >= 20);
  check("三个动态容器各有 sd_tpl 模板行", ["cooldown", "mp", "damage"].every((k) => detailPrefab.includes(`sd_dyn_${k}`)) && (detailPrefab.match(/"_name": "sd_tpl"/g) ?? []).length === 3);
  check("模板行有 field_label / field_value 两个文本子件", detailPrefab.includes('"field_label"') && detailPrefab.includes('"field_value"'));
  check("addFieldTo 走 instantiate(sd_tpl) 复用模板，不再 createNode 拼行", /instantiate\(tpl\)/.test(addFieldTo) && /getChildByName\("sd_tpl"\)/.test(addFieldTo) && !/createNode\(/.test(addFieldTo));
  check("addFieldTo 只换两个 Label 的 string，不摆位", /getChildByName\("field_label"\)\?\.getComponent\(Label\)/.test(addFieldTo) && /getChildByName\("field_value"\)\?\.getComponent\(Label\)/.test(addFieldTo) && /\.string = value/.test(addFieldTo) && !/setPosition\(/.test(addFieldTo));
  check("resetStatic 保留 sd_tpl、只回收 detail_field_* 克隆行", /row\.name === "sd_tpl"/.test(resetStatic) && /row\.destroy\(\)/.test(resetStatic) && !/removeAllChildren\(\)/.test(resetStatic));
  check("可视化样例补丁脚本登记", require("fs").existsSync(require("path").join(__dirname, "patch-skill-detail-samples.cjs")));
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
