#!/usr/bin/env node
/**
 * 玩家碰撞体形状（#1583）单测
 *
 * 为什么值得钉：碰撞体从 40×40 方盒改成圆 r=18 之后，有一处**会静默失效**的联动 ——
 * `MoveBlocking.getWorldColliderRect` 原来只取 `BoxCollider2D`，换形状后返回 null，
 * `resolveBlockedVelocity` 直接放行，**角色就穿过怪物了**（不报错、不崩、只是挡不住）。
 * 这类「改 A 忘了改 B」的问题只能靠断言把它俩焊在一起。
 *
 * 锁的口径：
 * - 配置是圆：有 `colliderRadius`、没有 `colliderSize`；且 `colliderOffset.y === radius`（圆贴地）；
 * - 组件用 `CircleCollider2D`，半径 / 偏移都从配置读，不写字面量；
 * - **所有取碰撞范围的地方都走基类 `Collider2D`**（角色的圆、怪物的盒都要能取到）；
 * - 调试绘制的圆分支存在于盒分支之前（否则圆永远画不出来）；
 * - 服务端的距离闸仍按方盒 20 算（刻意偏宽 2px，往安全侧偏），且不得小于客户端半径。
 *
 * 用法：node client/tools/test-role-collider.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(CLIENT_ROOT, "..");
const read = (rel, root = CLIENT_ROOT) => fs.readFileSync(path.join(root, rel), "utf8");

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

/** 去掉注释再断言：注释里会提到被替代的旧类名 / 旧键名 */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function main() {
  //#region 一、配置：圆半径 + 圆心贴地
  const cfg = read("assets/configs/role.ts");
  const radiusMatch = /colliderRadius:\s*([\d.]+)/.exec(cfg);
  const offsetMatch = /colliderOffset:\s*(?:new Vec2|Vec2\.ZERO\.clone\(\)\.set)\((-?[\d.]+),\s*(-?[\d.]+)\)/.exec(cfg);

  check("roleBody 用 colliderRadius（圆），不再有 colliderSize", !!radiusMatch && !/colliderSize/.test(stripComments(cfg)));
  check("colliderOffset 存在且为 Vec2", !!offsetMatch);

  if (radiusMatch && offsetMatch) {
    const radius = Number(radiusMatch[1]);
    const offsetY = Number(offsetMatch[2]);
    check("半径是正数且在立绘半宽以内", radius > 0 && radius <= 20, `radius=${radius}`);
    // 圆贴地：圆心抬到半径高度 → 圆底边正好落在脚下 y=0。写成别的值就是「悬空」或「陷地」
    check("colliderOffset.y === 半径（圆底边贴脚下）", Math.abs(offsetY - radius) < 1e-6, `offsetY=${offsetY} radius=${radius}`);
  }
  //#endregion

  //#region 二、组件：用 CircleCollider2D 且从配置取值
  {
    const display = stripComments(read("assets/ui/components/role/RoleDisplay.ts"));
    check("RoleDisplay 挂的是 CircleCollider2D", /addComponent\(CircleCollider2D\)/.test(display));
    check("RoleDisplay 不再挂 BoxCollider2D", !/addComponent\(BoxCollider2D\)/.test(display));
    check("半径从 roleBody.colliderRadius 读（不写字面量）", /\.radius\s*=\s*roleBody\.colliderRadius/.test(display));
    check("偏移从 roleBody.colliderOffset 读", /\.offset\s*=\s*roleBody\.colliderOffset/.test(display));
  }
  //#endregion

  //#region 三、取碰撞范围一律走基类 Collider2D（换形状后最容易漏的一处）
  {
    const move = stripComments(read("assets/ui/utils/physics/MoveBlocking.ts"));
    check("MoveBlocking 取 Collider2D（不是 BoxCollider2D）", /getComponent\(Collider2D\)\?\.worldAABB/.test(move));
    check("MoveBlocking 不再只认 BoxCollider2D", !/getComponent\(BoxCollider2D\)/.test(move));

    const battle = stripComments(read("assets/ui/utils/battle/BattleMath.ts"));
    check("BattleMath 取 Collider2D", /getComponent\(Collider2D\)\?\.worldAABB/.test(battle));
    check("BattleMath 不再只认 BoxCollider2D", !/getComponent\(BoxCollider2D\)/.test(battle));

    const pointer = stripComments(read("assets/ui/components/input/RolePointerInput.ts"));
    check("RolePointerInput 取 Collider2D 的 offset（鼠标方位基准）", /getComponent\(Collider2D\)\?\.offset/.test(pointer));
    check("RolePointerInput 不再只认 BoxCollider2D", !/getComponent\(BoxCollider2D\)/.test(pointer));
  }
  //#endregion

  //#region 四、调试绘制：圆分支必须在盒分支之前
  {
    const parts = stripComments(read("assets/ui/helpers/parts/monster-parts.ts"));
    const circleAt = parts.indexOf("getComponent(CircleCollider2D)");
    const boxAt = parts.indexOf("getComponent(BoxCollider2D)");
    check("showColliderRange 有圆分支", circleAt >= 0);
    check("圆分支在盒分支之前（否则圆被当成无碰撞体跳过）", circleAt >= 0 && boxAt > circleAt, `circle@${circleAt} box@${boxAt}`);
    check("圆形范围绘制函数存在", /export function drawCircleRange\(/.test(parts));
  }
  //#endregion

  //#region 五、服务端距离闸：仍按方盒 20（刻意偏宽），且不小于客户端半径
  {
    const guard = stripComments(read("src/modules/realtime/cast-guard.service.ts", path.join(REPO_ROOT, "server")));
    const halfWidth = Number(/const ROLE_HALF_WIDTH = ([\d.]+);/.exec(guard)?.[1] ?? NaN);
    const halfHeight = Number(/const ROLE_HALF_HEIGHT = ([\d.]+);/.exec(guard)?.[1] ?? NaN);
    const radius = Number(/colliderRadius:\s*([\d.]+)/.exec(read("assets/configs/role.ts"))?.[1] ?? NaN);
    check("服务端仍按方盒算距（ROLE_HALF_WIDTH / HEIGHT 存在）", Number.isFinite(halfWidth) && Number.isFinite(halfHeight));
    check(
      "服务端方盒不小于客户端半径（往宽的一侧偏才是安全侧，偏窄会误判超距）",
      halfWidth >= radius && halfHeight >= radius,
      `server=${halfWidth}x${halfHeight} client r=${radius}`,
    );
  }
  //#endregion

  //#region 六、旧键退役：全客户端不许再引用 colliderSize
  {
    const leftovers = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "node_modules" || entry.name === "temp" || entry.name === "library") continue;
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const src = stripComments(fs.readFileSync(full, "utf8"));
          if (/colliderSize/.test(src)) leftovers.push(path.relative(CLIENT_ROOT, full));
        }
      }
    };
    walk(path.join(CLIENT_ROOT, "assets"));
    check("客户端源码里没有残留的 colliderSize 引用", leftovers.length === 0, leftovers.join(", "));
  }
  //#endregion

  finish("✅ 玩家碰撞体：圆 r=18、贴地、所有取碰撞范围的地方走基类 Collider2D、调试可画");
}

main();
