#!/usr/bin/env node
/**
 * 技能行名称列的守点（#1771）
 *
 * 现场：技能列表里**已绑快捷键**的行，技能名比说明文字整体右移 45px，长名字压到快捷键上。
 *
 * 根因：`SkillRow.apply()` 先用整列宽 198 算名称中心（-112 + 99 = -13），
 * 随后为让出右侧快捷键列，只把宽度缩到 108，**没有重设 x** ——
 * 左缘因此从 -112 变成 -67，正好右移半个快捷键宽（90/2 = 45）。
 * prefab 里作者摆的是 -58.051（左缘 -112.051，正确），运行时每次 apply 都覆盖回 -13。
 *
 * 守四件事：
 * 1. 运行时名称宽度扣掉快捷键列，**中心点按可用宽度算**；
 * 2. 不再「只缩宽度不改位置」（`setContentSize(nameWidth)` 单改宽度就是旧 bug）；
 * 3. prefab 与生成器的中心口径和运行时一致（否则编辑器里看到的又是一份错位）；
 * 4. 反证：把中心改回整列宽 / 把 prefab 改回 -13，判据必须会红。
 *
 * 只守关系（名字中心相对说明列中心左移半个快捷键宽），不锁具体像素。
 * 用法：node client/tools/test-skill-row-name-layout.cjs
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

/** 名称摆放用「可用宽度」算中心（抽出来是为了反证能造一份坏方法体喂进来） */
const namePlacedByAvailableWidth = (body) => /descLeft \+ nameWidth \/ 2/.test(body);
/** 旧 bug：宽度缩了、位置没动 */
const widthOnlyResize = (body) => /setContentSize\(nameWidth/.test(body);

/**
 * 取嵌套实例的 `_lpos`：override 按实例分组连续排列
 * （`_name` → `_lpos` → `_contentSize` …），同一个 TextLabel.prefab 的多个实例
 * **localID 全相同**，只能靠「下一个 `_name` 之前」这条边界分组。
 */
function instancePosition(objs, name) {
  const pathOf = (o) => (o.__type__ === "CCPropertyOverrideInfo" ? (o.propertyPath || []).join(".") : "");
  let inside = false;
  for (const o of objs) {
    const property = pathOf(o);
    if (property === "_name") {
      if (inside) return null;
      inside = o.value === name;
    } else if (inside && property === "_lpos") {
      return o.value;
    }
  }
  return null;
}

function main() {
  //#region 一、运行时：SkillRow.apply()
  console.log("— 一、运行时（assets/ui/components/dialogs/SkillRow.ts）—");
  const row = read("assets/ui/components/dialogs/SkillRow.ts");
  const apply = methodBody(row, "public apply(");
  check("apply 方法还在（读不到 = 方法被改名了）", !!apply);

  check(
    "名称可用宽度扣掉右侧快捷键列",
    /const nameWidth = shortcutText \? descCfg\.width - shortcutCfg\.width : descCfg\.width;/.test(apply),
    apply.split("\n").find((line) => line.includes("nameWidth =")),
  );
  check(
    "名称中心按可用宽度算（不是整列宽）",
    namePlacedByAvailableWidth(apply),
    apply.split("\n").find((line) => line.includes("placeLabel(this.nameLabel")),
  );
  check(
    "名称文本框宽度也是可用宽度（位置与宽度同一口径）",
    /nameCenterY,\s*nameWidth,\s*descCfg\.nameHeight/.test(apply),
  );
  check("不再只缩宽度不改位置（setContentSize(nameWidth) 是旧 bug）", !widthOnlyResize(apply));
  //#endregion

  //#region 二、prefab 与生成器：同一口径
  console.log("— 二、prefab / 生成器 —");
  const objs = JSON.parse(read("assets/ui/prefabs/dialogs/SkillRow.prefab"));
  const namePos = instancePosition(objs, "skill_name");
  const descPos = instancePosition(objs, "skill_desc");
  check("prefab 里能定位 skill_name / skill_desc 实例", !!namePos && !!descPos);
  const nameX = namePos?.x;
  const descX = descPos?.x;

  const characterConfig = read("assets/configs/layout/dialogs/character.ts");
  const shortcutWidth = Number(/shortcut: \{ width: (\d+(?:\.\d+)?)/.exec(characterConfig)?.[1]);
  check("configs 里读得到快捷键列宽", Number.isFinite(shortcutWidth), String(shortcutWidth));

  // 说明列中心与名称中心相差半个快捷键宽 —— 这是「左缘对齐」在 0.5 锚点下的等价写法
  const nameOffset = Math.abs(descX - nameX);
  const expectedOffset = shortcutWidth / 2;
  check(
    "prefab：名字中心比说明列中心左移半个快捷键宽（左缘对齐）",
    Number.isFinite(nameOffset) && Math.abs(nameOffset - expectedOffset) <= 0.2,
    `实测 ${nameOffset} / 期望 ${expectedOffset}（nameX=${nameX} descX=${descX}）`,
  );

  const parts = read("tools/lib/skill-row-parts.cjs");
  const nameStart = parts.indexOf('const name = b.text("skill_name"');
  const nameBlock = parts.slice(nameStart, parts.indexOf('const desc = b.text(', nameStart));
  check("生成器里找得到 skill_name 的构造块", nameStart >= 0 && nameBlock.length > 0);
  check(
    "生成器 skill_name 的 x 也用可用宽度算中心",
    /x: descLeft \+ \(R\.desc\.width - R\.shortcut\.width\) \/ 2/.test(nameBlock),
    nameBlock.slice(0, 220),
  );
  check("生成器 skill_name 的 w = 可用宽度（与 x 同口径）", /w: R\.desc\.width - R\.shortcut\.width/.test(nameBlock));
  //#endregion

  //#region 三、反证：守点真的会红
  console.log("— 三、反证 —");
  const brokenCenter = apply.replace("descLeft + nameWidth / 2", "descLeft + descCfg.width / 2");
  check("反证：中心改回整列宽会被判红", !namePlacedByAvailableWidth(brokenCenter));
  const brokenWidthOnly = `${apply}\nthis.nameLabel.node.getComponent(UITransform)?.setContentSize(nameWidth, descCfg.nameHeight);`;
  check("反证：只缩宽度不改位置会被判红", widthOnlyResize(brokenWidthOnly));
  check(
    "反证：prefab 若回到整列中心（nameX = descX）会被判红",
    Math.abs(Math.abs(descX - descX) - expectedOffset) > 0.2,
  );
  //#endregion

  if (failures === 0) {
    console.log("\nPASS：技能行名称列（运行时 / prefab / 生成器 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
