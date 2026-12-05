/**
 * 技能特效库（#1656）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-skill-effect.ts`
 *
 * 这一份盯的是**不会报错、只会悄悄错**的四处：
 *
 * 1. **8 方向的下标口径**：服务端只存一个数组，客户端按 `configs/animation.directions`
 *    的下标取值。两边顺序一旦不一致，运营拖「往右」的偏移就跑到「往左下」上去，
 *    画面上看着像"歪了一点"，没有任何报错。所以第一段直接读客户端源文件逐项比对。
 * 2. **定长补 0**：全 0 存 `[]` 是省体积的约定，读侧不补齐就会让「只配了第 3 个方向」
 *    的数组把 0..7 整体错位。
 * 3. **迁移口径**：旧行只有一组 x/y，`repeatSkillEffectOffsets` 把它铺满 8 个方向 ——
 *    铺错（少一位 / 只是引用同一个对象）会让存量技能的特效整体漂移或互相污染。
 * 4. **资源校验的松紧**：管理端只列 `effect/skill/`，服务端放到 `effect/`。
 *    收紧到 skill 会让 9002 狂怒那条存量记录"怎么改都红"。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  countConfiguredSkillEffectDirections,
  emptySkillEffectOffsets,
  isDefaultSkillEffectOffsets,
  isSkillEffectLayer,
  isSkillEffectPlayMode,
  normalizeSkillEffectOffsets,
  parseSkillEffectOffsets,
  repeatSkillEffectOffsets,
  serializeSkillEffectOffsets,
  skillEffectDirectionName,
  skillEffectOffsetAt,
  skillEffectActionProblem,
  normalizeSkillEffectAction,
  skillEffectResourceProblem,
  SKILL_EFFECT_ACTION_MAX,
  SKILL_EFFECT_DEFAULT_LAYER,
  SKILL_EFFECT_DIRECTION_COUNT,
  SKILL_EFFECT_DIRECTION_LABELS,
  SKILL_EFFECT_LAYER_VALUES,
  SKILL_EFFECT_PLAY_MODE_VALUES,
  SKILL_EFFECT_RESOURCE_PREFIX,
  SKILL_EFFECT_COLUMN,
} from "../server/src/common/constants/skill-effect.ts";

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

/** DIRECTION 枚举成员 → 中文方向（客户端 `types/animation.ts` 的取值顺序） */
const DIRECTION_LABELS: Record<string, string> = {
  UP: "上",
  RIGHT_UP: "右上",
  RIGHT: "右",
  RIGHT_DOWN: "右下",
  DOWN: "下",
  LEFT_DOWN: "左下",
  LEFT: "左",
  LEFT_UP: "左上",
};

console.log("方向口径（服务端 8 项 vs 客户端 configs/animation.directions）");

ok("两边都是 8 个方向", () => {
  const source = fs.readFileSync(path.join(ROOT, "client/assets/configs/animation.ts"), "utf8");
  const line = /export const directions:\s*DIRECTION\[\]\s*=\s*\[([^\]]+)\]/.exec(source);
  assert.ok(line, "客户端 directions 的声明写法变了（本断言读不到）");
  const tokens = [...line![1].matchAll(/DIRECTION\.(\w+)/g)].map((m) => m[1]);
  assert.equal(tokens.length, SKILL_EFFECT_DIRECTION_COUNT);
  assert.equal(SKILL_EFFECT_DIRECTION_LABELS.length, SKILL_EFFECT_DIRECTION_COUNT);
  // 逐项对名字：顺序错位是最难发现的一种错（拖「右」跑到「左下」，画面只是歪一点）
  tokens.forEach((token, index) => {
    assert.equal(DIRECTION_LABELS[token], SKILL_EFFECT_DIRECTION_LABELS[index], `第 ${index} 个方向对不上（客户端 ${token}）`);
  });
});

ok("方向名越界按「上」兜底（管理端按钮标题用，不能返回 undefined）", () => {
  assert.equal(skillEffectDirectionName(0), "上");
  assert.equal(skillEffectDirectionName(99), "上");
  assert.equal(skillEffectDirectionName(-1), "上");
});

console.log("parseSkillEffectOffsets（读落库 JSON）");

ok("空值 / 空数组 → 定长 8 项全 0", () => {
  for (const raw of [null, undefined, "", "[]"]) {
    const offsets = parseSkillEffectOffsets(raw);
    assert.equal(offsets.length, 8);
    assert.ok(offsets.every((entry) => entry.x === 0 && entry.y === 0), `输入 ${String(raw)} 应全 0`);
  }
});

ok("脏 JSON / 非数组 / 非对象项 → 全 0（不抛错）", () => {
  for (const raw of ["{", "null", '{"x":1}', "[1,2,3]", '[{"x":"abc","y":null}]']) {
    const offsets = parseSkillEffectOffsets(raw);
    assert.equal(offsets.length, 8);
    assert.ok(offsets.every((entry) => entry.x === 0 && entry.y === 0), `输入 ${raw} 应全 0`);
  }
});

ok("只有第 3 个方向有值：其余补 0、位置不错位", () => {
  const offsets = parseSkillEffectOffsets('[{"x":0,"y":0},{"x":0,"y":0},{"x":12,"y":-3}]');
  assert.equal(offsets.length, 8);
  assert.deepEqual(offsets[2], { x: 12, y: -3 });
  assert.deepEqual(offsets[3], { x: 0, y: 0 });
});

ok("多余项截断到 8、数字保留两位小数（防浮点尾巴进出库）", () => {
  const raw = JSON.stringify(Array.from({ length: 12 }, () => ({ x: 1.23456, y: -0.005 })));
  const offsets = parseSkillEffectOffsets(raw);
  assert.equal(offsets.length, 8);
  assert.deepEqual(offsets[0], { x: 1.23, y: 0 });
});

console.log("serializeSkillEffectOffsets（写落库 JSON）");

ok("全 0 存 []（省体积的约定，读侧会补齐）", () => {
  assert.equal(serializeSkillEffectOffsets(emptySkillEffectOffsets()), "[]");
  assert.equal(serializeSkillEffectOffsets([]), "[]");
  assert.equal(serializeSkillEffectOffsets(null), "[]");
});

ok("有一个方向非 0 就存满 8 项", () => {
  const offsets = emptySkillEffectOffsets();
  offsets[5] = { x: -20, y: 8 };
  const raw = serializeSkillEffectOffsets(offsets);
  const parsed = JSON.parse(raw);
  assert.equal(parsed.length, 8);
  assert.deepEqual(parsed[5], { x: -20, y: 8 });
});

ok("序列化 → 解析 往返稳定（写进去什么读出来什么）", () => {
  const offsets = emptySkillEffectOffsets();
  offsets[0] = { x: 1.5, y: -2.25 };
  offsets[7] = { x: -300, y: 41 };
  assert.deepEqual(parseSkillEffectOffsets(serializeSkillEffectOffsets(offsets)), offsets);
});

console.log("offsetAt / isDefault / count / repeat");

ok("越界方向一律 0（不返回 undefined 让调用方算 NaN）", () => {
  const offsets = repeatSkillEffectOffsets(10, 20);
  assert.deepEqual(skillEffectOffsetAt(offsets, 8), { x: 0, y: 0 });
  assert.deepEqual(skillEffectOffsetAt(offsets, -1), { x: 0, y: 0 });
  assert.deepEqual(skillEffectOffsetAt(offsets, 1.5), { x: 0, y: 0 });
  assert.deepEqual(skillEffectOffsetAt(null, 0), { x: 0, y: 0 });
});

ok("「配了几个方向」按非零项算（列表摘要：已配 2/8）", () => {
  const offsets = emptySkillEffectOffsets();
  assert.equal(countConfiguredSkillEffectDirections(offsets), 0);
  offsets[2] = { x: 1, y: 0 };
  offsets[4] = { x: 0, y: 1 };
  assert.equal(countConfiguredSkillEffectDirections(offsets), 2);
  assert.equal(isDefaultSkillEffectOffsets(offsets, 2), false);
  assert.equal(isDefaultSkillEffectOffsets(offsets, 3), true);
});

ok("repeat 铺满 8 个方向，且每一项是独立对象（改一个不能牵动其它）", () => {
  const offsets = repeatSkillEffectOffsets(-2000, 2000);
  assert.equal(offsets.length, 8);
  assert.ok(offsets.every((entry) => entry.x === -2000 && entry.y === 2000));
  offsets[0].x = 0;
  assert.equal(offsets[1].x, -2000, "同一个对象被 8 个方向共用（迁移后改一个方向会牵动全部）");
});

ok("normalize 补齐定长（接口返回 / 表单状态用）", () => {
  const offsets = normalizeSkillEffectOffsets([{ x: 1 }, { y: 2 }, undefined, { x: "3" as unknown as number }]);
  assert.equal(offsets.length, 8);
  assert.deepEqual(offsets[0], { x: 1, y: 0 });
  assert.deepEqual(offsets[1], { x: 0, y: 2 });
  assert.deepEqual(offsets[2], { x: 0, y: 0 });
  assert.deepEqual(offsets[3], { x: 3, y: 0 });
});

console.log("skillEffectResourceProblem（资源路径校验）");

ok("effect/skill/ 下放行，且管理端选择器的前缀就是它", () => {
  assert.equal(SKILL_EFFECT_RESOURCE_PREFIX, "effect/skill/");
  assert.equal(skillEffectResourceProblem("effect/skill/1102"), null);
});

ok("存量 effect/status/ 与多页基名也放行（收紧会让老记录怎么改都红）", () => {
  assert.equal(skillEffectResourceProblem("effect/status/9002"), null);
  assert.equal(skillEffectResourceProblem("effect/skill/1102@0"), null);
});

ok("不在 effect/ 下、空、缺文件名、带 .. 一律拒", () => {
  assert.match(String(skillEffectResourceProblem("")), /不能为空/);
  assert.match(String(skillEffectResourceProblem("skill/1001")), /effect\//);
  assert.match(String(skillEffectResourceProblem("effect/")), /缺少文件名/);
  assert.match(String(skillEffectResourceProblem("effect/../configs")), /\.\./);
  assert.match(String(skillEffectResourceProblem("effect//abs")), /\.\.|开头/);
  assert.match(String(skillEffectResourceProblem(`effect/skill/${"x".repeat(200)}`)), /200/);
});

console.log("动作伴随特效（#1742：四槽位合并成一列）");

/** 旧四列（#1656），#1742 起必须从库 / DTO / 仓储 / 快照里一起消失 */
const LEGACY_SLOT_COLUMNS = ["effect_attack_id", "effect_skill_id", "effect_target_id", "effect_area_id"];

ok("列名常量就是 effect_id（DTO / 仓储 / 建表三处都按它取）", () => {
  assert.equal(SKILL_EFFECT_COLUMN, "effect_id");
});

ok("skills 建表只有 effect_id，四个旧槽位列一个都不留", () => {
  const db = fs.readFileSync(path.join(ROOT, "server/src/database/database.service.ts"), "utf8");
  const ddlStart = db.indexOf("CREATE TABLE IF NOT EXISTS skills");
  assert.ok(ddlStart >= 0, "skills 建表语句找不到了（本断言读不到）");
  const ddl = db.slice(ddlStart, db.indexOf(");", ddlStart) + 2);
  assert.ok(/^\s*effect_id\s+INTEGER/m.test(ddl), "skills 建表里没有 effect_id");
  for (const column of LEGACY_SLOT_COLUMNS) {
    assert.ok(!new RegExp(`\\b${column}\\b`).test(ddl), `skills 建表里还留着 ${column}`);
  }
});

ok("仓储的列清单只写 effect_id（漏登记 = PATCH 200 但库没变）", () => {
  const repo = fs.readFileSync(path.join(ROOT, "server/src/database/repositories/skill.repository.ts"), "utf8");
  const start = repo.indexOf("const SKILL_COLUMNS");
  const body = repo.slice(start, repo.indexOf("];", start));
  assert.ok(/\["effect_id",\s*\(row\) => row\.effect_id\]/.test(body), "SKILL_COLUMNS 没有登记 effect_id");
  for (const column of LEGACY_SLOT_COLUMNS) {
    assert.ok(!body.includes(`"${column}"`), `SKILL_COLUMNS 还在登记 ${column}`);
  }
});

ok("配置快照的 skills 列清单同步（四列删、effect_id 进）", () => {
  const snapshot = fs.readFileSync(path.join(ROOT, "server/data/config-sync.sql"), "utf8");
  const inserts = snapshot.split("\n").filter((line) => line.startsWith('INSERT INTO "skills"'));
  assert.ok(inserts.length > 0, "快照里找不到 skills 的 INSERT（本断言读不到）");
  for (const line of inserts) {
    const columns = line.slice(0, line.indexOf(" VALUES "));
    assert.ok(!columns.includes('"effect_attack_id"'), "快照列清单里还有 effect_attack_id");
    assert.ok(!columns.includes('"effect_skill_id"'), "快照列清单里还有 effect_skill_id");
    assert.ok(!columns.includes('"effect_target_id"'), "快照列清单里还有 effect_target_id");
    assert.ok(!columns.includes('"effect_area_id"'), "快照列清单里还有 effect_area_id");
    assert.ok(columns.includes('"effect_id"'), "快照列清单里没有 effect_id");
  }
});

ok("接口只暴露一个 effect / effectId（四个旧字段名不许回来）", () => {
  const dto = fs.readFileSync(path.join(ROOT, "server/src/modules/game-config/dto/skill.dto.ts"), "utf8");
  assert.ok(/^\s*effect: SkillEffectDto \| null;/m.test(dto), "SkillDto 没有 effect 字段");
  assert.ok(/^\s*effectId\?: number;/m.test(dto), "UpdateSkillDto 没有 effectId 入参");
  for (const name of ["effectAttack", "effectSkill", "effectTarget", "effectArea"]) {
    assert.ok(!new RegExp(`^\\s*${name}\\??:`, "m").test(dto), `DTO 里还有 ${name}`);
  }
  for (const name of ["effectAttackId", "effectSkillId", "effectTargetId", "effectAreaId"]) {
    assert.ok(!dto.includes(name), `DTO 里还有 ${name}`);
  }
});

ok("新建默认层级恒为 over（#1736 之前「区域」类给 under）", () => {
  assert.equal(SKILL_EFFECT_DEFAULT_LAYER, "over");
});

ok("记录上没有「类别」：DTO / 建表 / 仓储 / 快照四处都不许再出现这一列", () => {
  const dto = fs.readFileSync(path.join(ROOT, "server/src/modules/game-config/dto/skill-effect.dto.ts"), "utf8");
  assert.ok(!/^\s*(?:declare )?category\??: string;/m.test(dto), "DTO 里还有 category 字段声明");

  const db = fs.readFileSync(path.join(ROOT, "server/src/database/database.service.ts"), "utf8");
  const ddlStart = db.indexOf("CREATE TABLE IF NOT EXISTS skill_effects");
  assert.ok(ddlStart >= 0, "建表语句找不到了（本断言读不到）");
  const ddl = db.slice(ddlStart, db.indexOf(");", ddlStart) + 2);
  assert.ok(!/\bcategory\b/.test(ddl), "skill_effects 建表里还有 category 列");

  const repo = fs.readFileSync(
    path.join(ROOT, "server/src/database/repositories/skill-effect.repository.ts"),
    "utf8",
  );
  for (const statement of ["INSERT INTO skill_effects", "UPDATE skill_effects SET"]) {
    const start = repo.indexOf(statement);
    assert.ok(start >= 0, `仓储里找不到「${statement}」（本断言读不到）`);
    const body = repo.slice(start, repo.indexOf(")", start));
    assert.ok(!/\bcategory\b/.test(body), `${statement} 还在写 category`);
  }

  const snapshot = fs.readFileSync(path.join(ROOT, "server/data/config-sync.sql"), "utf8");
  const insert = snapshot.split("\n").find((line) => line.startsWith('INSERT INTO "skill_effects"'));
  if (insert) assert.ok(!/\bcategory\b/.test(insert.split(" VALUES ")[0]), "配置快照的列清单里还有 category");
});

console.log("枚举守卫（表单 / 接口共用，认不出就拒）");

ok("播放形态枚举：合法值放行、大小写 / 别名 / 非字符串一律拒", () => {
  assert.ok(isSkillEffectPlayMode("hold_last"));
  assert.equal(isSkillEffectPlayMode("holdlast"), false);
  assert.deepEqual([...SKILL_EFFECT_PLAY_MODE_VALUES], ["once", "loop", "hold_last"]);

  assert.ok(isSkillEffectLayer("under"));
  assert.equal(isSkillEffectLayer("UNDER"), false);
  assert.deepEqual([...SKILL_EFFECT_LAYER_VALUES], ["over", "under"]);
});

console.log("\n管理端共用加载器（技能页动作伴随特效 + 状态页身上特效）");

/** 两段源码断言共用：读 `effect-library.ts` 的当前内容 */
function effectLibrarySource(): string {
  return fs.readFileSync(path.join(ROOT, "admin/src/components/effect-library.ts"), "utf8");
}

ok("每页 100 条（PageQueryDto 的 @Max(100)），不是 200", () => {
  const source = effectLibrarySource();
  const pageSize = /const PAGE_SIZE = (\d+);/.exec(source);
  assert.ok(pageSize, "PAGE_SIZE 的声明写法变了（本断言读不到）");
  assert.equal(Number(pageSize![1]), 100);
  assert.ok(!/size:\s*200/.test(source), "不许再出现 size: 200 —— 整页 400，状态页会显示「特效库读取失败」（#1693）");
  assert.ok(/size: PAGE_SIZE/.test(source), "请求里用 PAGE_SIZE 常量，别再另写一个字面量");
});

ok("超过一页时按 total 翻页取全量（第 101 条也要能选到）", () => {
  const source = effectLibrarySource();
  assert.ok(/all\.length >= result\.total/.test(source), "翻页判据是「已取条数 >= total 就停」");
  assert.ok(/for \(let page = 1; page <= MAX_PAGES; page \+= 1\)/.test(source), "翻页有上限（MAX_PAGES），不靠后端 total 保证收敛");
  assert.ok(/result\.list\.length < PAGE_SIZE/.test(source), "短页也停（total 算多了时不至于多打空请求）");
});

console.log("\n动作分组（#1726：多动作图集只播指定那一组）");

ok("空串合法 = 整包（存量行零迁移）", () => {
  assert.equal(skillEffectActionProblem(""), null);
  assert.equal(skillEffectActionProblem("   "), null, "只有空白也按空串处理");
  assert.equal(normalizeSkillEffectAction(undefined), "");
  assert.equal(normalizeSkillEffectAction(null), "");
});

ok("字母 / 数字 / 下划线 / 连字符放行，首尾空白去掉", () => {
  assert.equal(skillEffectActionProblem("casting"), null);
  assert.equal(skillEffectActionProblem("loop"), null);
  assert.equal(skillEffectActionProblem("idle_01"), null);
  assert.equal(skillEffectActionProblem("attack-near"), null);
  assert.equal(normalizeSkillEffectAction("  loop  "), "loop");
});

ok("带斜杠 / 空格 / 中文一律拒（拼进「帧名含 /<action>/」的判据会误命中或永命中）", () => {
  assert.ok(skillEffectActionProblem("2004/casting"));
  assert.ok(skillEffectActionProblem("idle 01"));
  assert.ok(skillEffectActionProblem("施法"));
  assert.ok(skillEffectActionProblem("loop.*"));
});

ok("超长拒（上限 40 字，与 DTO 的 MaxLength 同值）", () => {
  assert.equal(skillEffectActionProblem("a".repeat(SKILL_EFFECT_ACTION_MAX)), null);
  assert.ok(skillEffectActionProblem("a".repeat(SKILL_EFFECT_ACTION_MAX + 1)));
});

ok("客户端三个消费方都走 loadFramesForEffect（漏一处 = 那条路径还在串帧）", () => {
  const readers = [
    fs.readFileSync(path.join(ROOT, "client/assets/ui/core/EffectManager.ts"), "utf8"),
    fs.readFileSync(path.join(ROOT, "client/assets/ui/core/StatusManager.ts"), "utf8"),
    fs.readFileSync(path.join(ROOT, "client/assets/ui/core/MonsterManager.ts"), "utf8"),
  ];
  for (const source of readers) {
    assert.ok(/loadFramesForEffect\(record\.resource, record\.action\)/.test(source), "消费方必须把 action 一起传下去");
    assert.ok(!/loadFramesFromAtlas\(record\.resource\)/.test(source), "别再直接整包取帧");
  }
  const helper = fs.readFileSync(path.join(ROOT, "client/assets/ui/helpers/AnimationHelper.ts"), "utf8");
  assert.ok(/static async loadFramesForEffect/.test(helper), "取帧入口在 AnimationHelper");
  assert.ok(/frames\.length \? frames : this\.loadFramesFromAtlas\(atlasSrc\)/.test(helper), "分组取不到要回落整包（配置写坏不该变成「没特效」）");
});

console.log(`\n✓ ${passed} 项通过`);
