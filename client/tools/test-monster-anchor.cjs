#!/usr/bin/env node
/**
 * 怪物锚点在脚下（#1758）守点
 *
 * 为什么值得钉：怪物节点原来吃 UITransform 默认锚点（0.5/0.5），而服务端下发的落点是**地面点**
 * —— 身体中心压在地面点上，整只怪低半个身高（库里现有怪物 49~125 高，即低 24~62px）。
 * 这类错位**不报错、不崩**：只有人站在 NPC 旁边对比才看得出来，而且换素材（contentSize 变）
 * 还会变本加厉。同理，「贴身体」的那几件东西（血条 / 名称 / 碰撞盒 / 光圈）全靠这个锚点，
 * 改锚点时必须同批改，漏一处就是血条埋进身体、碰撞盒半截在地下。
 *
 * 锁的口径：
 * - 怪物根节点锚点 (0.5, 0)，与角色 / NPC / 传送点同口径（三处一起断言，防单边漂移）；
 * - 外观节点按 `outOffset + 半高` 摆（可见身体底边落在脚下）；
 * - 半高只有一个来源 `monsterBodyLift`（名称 / 外观都用它，不许再写死数字）；
 * - 头顶血条按**整高** + 间距（不是半高 —— 半高是锚点居中时代的写法）；
 * - 碰撞盒 offset.y = 半高（盒子从脚下铺到头顶）；
 * - 选中光圈偏移相对脚下为 0（-40 是旧锚点凑出来的数）。
 *
 * 用法：node client/tools/test-monster-anchor.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(CLIENT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const finish = (passMessage) => {
  if (failures > 0) {
    console.log(`${passMessage} —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log(passMessage);
};

/** 去掉注释再断言：注释里会提到旧写法（本文件的注释就写着「原来是锚点居中」） */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/**
 * 切出 `function <name>(...) { ... }` 的函数体。
 *
 * 不能直接对大括号配对：`createMonsterBody(monster: Monster): { node: Node; animate: Animation } {`
 * 的**返回类型**里就有 `{}`，从签名起配对会切在那对括号上（切出个返回类型，断言全假绿）。
 * 这里先配对参数表的圆括号，再从它之后找函数体的 `{`。
 */
function functionBody(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) return "";
  const paramsStart = src.indexOf("(", start);
  let depth = 0;
  let paramsEnd = -1;
  for (let i = paramsStart; i < src.length; i += 1) {
    if (src[i] === "(") depth += 1;
    else if (src[i] === ")") {
      depth -= 1;
      if (depth === 0) {
        paramsEnd = i;
        break;
      }
    }
  }
  if (paramsEnd < 0) return "";
  /** 从 from 起的第一个大括号块（配对），返回 [块起始, 块结束]，没有则 null */
  const blockAt = (from) => {
    const open = src.indexOf("{", from);
    if (open < 0) return null;
    let d = 0;
    for (let i = open; i < src.length; i += 1) {
      if (src[i] === "{") d += 1;
      else if (src[i] === "}") {
        d -= 1;
        if (d === 0) return [open, i];
      }
    }
    return null;
  };
  let first = blockAt(paramsEnd + 1);
  if (!first) return "";
  // 返回类型里带对象字面量（`): { node: Node; animate: Animation } {`）时，第一个块是类型而不是函数体
  const afterFirst = src.slice(first[1] + 1).replace(/^\s*/, "")[0];
  if (afterFirst === "{") first = blockAt(first[1] + 1);
  if (!first) return "";
  return src.slice(first[0], first[1] + 1);
}

function main() {
  const parts = stripComments(read("assets/ui/helpers/parts/monster-parts.ts"));
  const collider = stripComments(read("assets/ui/utils/physics/MonsterCollider.ts"));
  const gameConfig = stripComments(read("assets/configs/game-config.ts"));
  const roleDisplay = stripComments(read("assets/ui/components/role/RoleDisplay.ts"));

  //#region 一、身体：锚点在脚下，外观按半高抬起
  const body = functionBody(parts, "createMonsterBody");
  check("createMonsterBody 存在", !!body);
  check(
    "根节点锚点 (0.5, 0) —— 脚底（默认的 0.5/0.5 就是把身体中心压在落点上）",
    /setAnchorPoint\(0\.5,\s*0\)/.test(body),
  );
  check(
    "外观节点按 outOffset + 半高摆（可见身体底边落在脚下 y=0）",
    /monster\.outOffset\.y \+ monsterBodyLift\(monster\)/.test(body),
  );
  check(
    "外观节点不再只按 outOffset 摆（只回摆 = 身体中心仍在脚下，等于没改锚点）",
    !/setPosition\(monster\.outOffset\.x, monster\.outOffset\.y, 0\)/.test(body),
  );

  const lift = functionBody(parts, "monsterBodyLift");
  check("monsterBodyLift 存在（半高只有一个来源）", !!lift);
  check("monsterBodyLift = contentSize.height / 2", /contentSize\.height \/ 2/.test(lift));
  //#endregion

  //#region 二、贴身体的件：血条 / 名称
  const head = functionBody(parts, "createMonsterHead");
  check("createMonsterHead 存在", !!head);
  check(
    "头顶血条按整高 + 间距上移（锚点在脚下，用半高会埋进身体）",
    /contentSize\.height \+ 14/.test(head),
  );
  check(
    "头顶血条不再用「半高 + 间距」（那是锚点居中时代的写法）",
    !/contentSize\.height \/ 2 \+ 14/.test(head),
  );

  const name = functionBody(parts, "createMonsterName");
  check("createMonsterName 存在", !!name);
  check("名称仍在身体正中心（抬一个半高，不是挂回原点）", /new Vec2\(0, monsterBodyLift\(monster\)\)/.test(name));
  //#endregion

  //#region 三、碰撞盒：从脚下铺到头顶
  const addCollider = functionBody(collider, "addMonsterCollider");
  check("addMonsterCollider 存在", !!addCollider);
  check(
    "碰撞盒 offset.y = 半高（盒子覆盖身体，不是以脚底为中心）",
    /collider\.offset = new Vec2\(0, size\.height \/ 2\)/.test(addCollider),
  );
  check("碰撞盒尺寸仍取节点 contentSize（与可见身体同一份数据）", /collider\.size = size/.test(addCollider));
  //#endregion

  //#region 四、选中光圈：相对脚下
  const indicator = /export const selectIndicator = \{[\s\S]*?\n\};/.exec(gameConfig)?.[0] ?? "";
  check("game-config 有 selectIndicator 块", !!indicator);
  check(
    "光圈偏移相对脚底为 0（-40 是「锚点居中」时代按 80 高的怪凑的数）",
    /offset: new Vec2\(0, 0\)/.test(indicator),
  );
  //#endregion

  //#region 五、与角色 / NPC 同口径（三处一起守，防单边漂移）
  const createNpc = functionBody(parts, "createNpcNode");
  const createTeleport = functionBody(parts, "createTeleportNode");
  check("NPC 容器锚点在脚底", /setAnchorPoint\(0\.5,\s*0\)/.test(createNpc));
  check("传送点容器锚点在脚底（与 NPC 逐字同口径）", /setAnchorPoint\(0\.5,\s*0\)/.test(createTeleport));
  check("角色节点锚点在脚底", /setAnchorPoint\(0\.5,\s*0\)/.test(roleDisplay));
  //#endregion

  finish("✅ 怪物锚点：脚底、外观/血条/名称/碰撞盒/光圈全部按半高对齐，与角色 / NPC 同口径");
}

main();
