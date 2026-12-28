/**
 * 怪物对齐属性按模型目录共享（#2400）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-monster-align-by-out.ts`（`make admin-test` 会带上）
 *
 * 用户口径：不同名称的怪物可以共用同一个模型目录（`monster_presentation.out`），
 * 对齐（可选中尺寸 / 缩放 / 8 向偏移）是模型的事实，不该按怪物 id 各存一份。
 * 盯住四处最容易悄悄回潮的地方：
 * 1. 存量迁移按 out 归一，且代表行优先挑「已经调过」的那只；
 * 2. 仓储按 out 同步全组；
 * 3. service 编辑 / 新建 / 换目录都维持同目录一致（继承目标目录对齐）；
 * 4. 管理端按目录选择，而不是仍按怪物 id 逐只调。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

/** 切出一段方法体（按大括号配对，不依赖缩进） */
function bodyOf(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `找不到锚点：${marker}`);
  const parenOpen = source.indexOf("(", start);
  assert.ok(parenOpen >= 0, `锚点后面没有参数列表：${marker}`);
  let depth = 0;
  let parenClose = -1;
  for (let i = parenOpen; i < source.length; i += 1) {
    if (source[i] === "(") depth += 1;
    if (source[i] === ")") {
      depth -= 1;
      if (depth === 0) {
        parenClose = i;
        break;
      }
    }
  }
  assert.ok(parenClose >= 0, `参数列表没有闭合：${marker}`);
  const open = source.indexOf("{", parenClose);
  assert.ok(open >= 0, `找不到方法体：${marker}`);
  let brace = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") brace += 1;
    if (source[i] === "}") {
      brace -= 1;
      if (brace === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`方法体没有闭合：${marker}`);
}

const db = read("server/src/database/database.service.ts");
const repo = read("server/src/database/repositories/monster-presentation.repository.ts");
const service = read("server/src/modules/game-config/game-config.service.ts");
const dto = read("server/src/modules/game-config/dto/monster.dto.ts");
const alignPage = read("admin/src/pages/MonsterAlignPage.tsx");
const monstersPage = read("admin/src/pages/MonstersPage.tsx");

// 一、迁移 v4：按 out 分组归一，代表行优先调过的
check(db.includes("if (userVersion < 4)"), "迁移门控有 3→4");
check(db.includes("this.migrateMonsterAlignByOut()"), "v4 调用按目录归一迁移");
check(db.includes('this.db.exec("PRAGMA user_version = 4")'), "v4 落版本号");
const migrate = bodyOf(db, "private migrateMonsterAlignByOut()");
check(migrate.includes("FROM monster_presentation"), "迁移读 monster_presentation");
check(migrate.includes("WHERE out <> ''"), "迁移只处理有模型目录的行");
check(migrate.includes("new Map<string, AlignRow[]>()"), "迁移按 out 分组");
check(migrate.includes("score(b) - score(a)"), "代表行按「调过程度」打分挑选");
check(migrate.includes('JSON.parse(row.positions || "[]")'), "非零 8 向偏移算作已调过");
check(migrate.includes("Number(row.scale_x) !== 1 || Number(row.scale_y) !== 1"), "非 1 缩放算作已调过");
check(migrate.includes("WHERE out = ?"), "迁移按 out 同步整组");

// 二、仓储：按 out 写全组 + 取代表行
const updateByOut = repo.slice(repo.indexOf("updateAppearanceByOut(out:"), repo.indexOf("findByOut("));
check(updateByOut.includes("WHERE out = ?"), "仓储按 out 更新所有同目录行");
check(updateByOut.includes("select_width = ?") && updateByOut.includes("positions = ?"), "仓储写的是对齐列");
check(updateByOut.includes("if (!out) return { changes: 0 }"), "空目录不误更新全表");
check(repo.includes("SELECT * FROM monster_presentation WHERE out = ? ORDER BY rowid ASC LIMIT 1"), "按 out 取代表行用于继承");
check(repo.includes("updateAppearance(row: MonsterAppearanceRow)"), "保留按 id 写单行的继承入口");

// 三、service：编辑同步全组、换目录与新建继承目标目录
const update = bodyOf(service, "updateMonster(id: string, dto: UpdateMonsterDto)");
check(update.includes("findByOut(resource.out)"), "换目录前先查目标目录对齐");
check(update.includes("this.monsterPresentations.updateAppearanceByOut("), "编辑按 out 同步全组");
check(update.includes("const hasAppearancePatch ="), "只在提交了对齐字段时整组更新");
check(update.includes("const base = outChanged ? (targetAppearance ?? currentPresentation) : currentPresentation"), "换目录后以目标目录为基线");
const create = bodyOf(service, "createMonsterAdmin(dto: CreateMonsterDto)");
check(create.includes("const alignSource = this.monsterPresentations.findByOut(resource.out)"), "新建时继承同目录已有对齐");
check(create.includes("select_width: alignSource?.select_width ?? geometry.width"), "继承值落到新行，缺目录才用几何默认");
check(create.includes("positions: alignSource?.positions ?? zeroMonsterPositions()"), "8 向偏移也继承");

// 四、管理端按目录选择
check(alignPage.includes("interface AlignGroup"), "管理端有模型目录分组类型");
check(alignPage.includes('const [selectedOut, setSelectedOut] = useState("")'), "选中态是 out 目录而不是怪物 id");
check(alignPage.includes("按模型目录聚合"), "按 out 聚合怪物列表");
check(alignPage.includes('value={selectedOut}'), "下拉绑定目录");
check(alignPage.includes("group.monsters.map((row) => row.label).join(\" / \")"), "下拉显示共用该目录的怪物名");
check(!alignPage.includes("selectedId"), "页面不再残留按怪物 id 选择的口径");
check(alignPage.includes("同模型 ${count} 只怪一起生效"), "保存提示同目录一起生效");
check(alignPage.includes("对齐属性（偏移 / 缩放 / 尺寸）跟随模型目录"), "生效说明写清跟随目录");
check(monstersPage.includes("对齐跟随模型目录，同目录怪物一起生效"), "怪物管理页也提示按目录共享");
check(dto.includes("对齐也跟着目录走"), "DTO 注释与实现一致");

console.log(`PASS ${passed} checks`);
