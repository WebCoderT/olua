#!/usr/bin/env node
/**
 * 走 / 跑步长与速度（#1564）单测
 *
 * 这一组参数是**跨三端**的：服务端存（`runtime_params.auto_battle`）→ 管理端改 →
 * 客户端消费（鼠标步进制 / 刚体速度 / 自动寻路的到步阈值）。任何一端漏一个键，
 * 表现都是「管理端改了但游戏里没变」或「角色干脆迈不动」，所以四端各钉一遍。
 *
 * 锁的口径（只锁代码结构，不锁数值本身——数值是运营配的）：
 * - 旧键 `classicStepLength` 必须全仓退役（客户端 / 服务端 / 管理端源码里一处都不许留）；
 * - 四个新键在「常量接口 / 键清单 / 推荐值 / DTO / 启动迁移 / 管理端表单 / 客户端覆写」里齐全；
 * - 走 / 跑是**两套**步长与速度，不许退化成共用；
 * - 速度单位是像素/秒，客户端必须 ÷ `PHYSICS_PTM_RATIO` 才交给刚体；
 * - 自动寻路的到步阈值按速度现算（旧代码拿物理单位当像素）。
 *
 * 用法：node client/tools/test-move-params.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(CLIENT_ROOT, "..");
const read = (rel, root = CLIENT_ROOT) => fs.readFileSync(path.join(root, rel), "utf8");
const exists = (rel, root = CLIENT_ROOT) => fs.existsSync(path.join(root, rel));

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

/** 递归列出目录下的源码文件（只收 .ts / .tsx / .cjs） */
function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "temp") continue;
      sourceFiles(full, out);
    } else if (/\.(ts|tsx|cjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function main() {
  //#region 一、旧键彻底退役（三端源码里不许有残留）
  {
    const scanDirs = [
      path.join(CLIENT_ROOT, "assets"),
      path.join(CLIENT_ROOT, "tools"),
      path.join(REPO_ROOT, "server", "src"),
      path.join(REPO_ROOT, "server", "test"),
      path.join(REPO_ROOT, "admin", "src"),
    ];
    const self = path.resolve(__filename);
    // 唯一允许出现旧键名的地方是启动迁移（它必须**读**旧值再删掉，见第三段）；
    // 其余任何源码出现它都说明「还有人按旧键取步长」
    const migrationFile = path.join(REPO_ROOT, "server", "src", "database", "database.service.ts");
    // 注释里可以提旧键名（「它已退役」这件事本身要写进注释），扫的是**代码**
    const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const leftovers = [];
    for (const dir of scanDirs) {
      if (!fs.existsSync(dir)) continue;
      for (const file of sourceFiles(dir)) {
        if (path.resolve(file) === self) continue; // 本文件自己要提这个名字
        if (path.resolve(file) === migrationFile) continue; // 迁移要读旧值（第三段单独钉）
        if (stripComments(fs.readFileSync(file, "utf8")).includes("classicStepLength")) {
          leftovers.push(path.relative(REPO_ROOT, file));
        }
      }
    }
    check("旧键 classicStepLength 已从客户端 / 服务端 / 管理端源码退役", leftovers.length === 0, leftovers.join(", "));
  }
  //#endregion

  //#region 二、服务端：接口 / 键清单 / 推荐值 / DTO
  {
    const constants = read("src/common/constants/runtime-params.ts", path.join(REPO_ROOT, "server"));
    const iface = /export interface AutoBattleParams \{[\s\S]*?\n\}/.exec(constants)?.[0] ?? "";
    check("服务端 AutoBattleParams 有 walkStepLength", /walkStepLength:\s*number;/.test(iface));
    check("服务端 AutoBattleParams 有 runStepLength", /runStepLength:\s*number;/.test(iface));
    check("服务端 AutoBattleParams 有 walkSpeed", /walkSpeed:\s*number;/.test(iface));
    check("服务端 AutoBattleParams 有 runSpeed", /runSpeed:\s*number;/.test(iface));

    const keyBlock = /autoBattle: \[([\s\S]*?)\n  \]/.exec(constants)?.[1] ?? "";
    for (const key of ["walkStepLength", "runStepLength", "walkSpeed", "runSpeed"]) {
      check(`启动自检键清单包含 ${key}`, keyBlock.includes(`"${key}"`));
    }

    const recommended = read("src/common/constants/runtime-params-recommended.ts", path.join(REPO_ROOT, "server"));
    check("推荐值：走步长 100", /walkStepLength:\s*100/.test(recommended));
    check("推荐值：跑步长 100", /runStepLength:\s*100/.test(recommended));
    check("推荐值：走速度 64（= 旧 2 个物理单位）", /walkSpeed:\s*64/.test(recommended));
    check("推荐值：跑速度 128（= 旧 4 个物理单位）", /runSpeed:\s*128/.test(recommended));

    const dto = read("src/modules/game-config/dto/runtime-params.dto.ts", path.join(REPO_ROOT, "server"));
    check("DTO 有四个新字段（完整更新）", ["walkStepLength", "runStepLength", "walkSpeed", "runSpeed"].every((key) => new RegExp(`${key}:\\s*number;`).test(dto)));
    check("DTO 有四个新字段（部分更新）", ["walkStepLength", "runStepLength", "walkSpeed", "runSpeed"].every((key) => new RegExp(`${key}\\?:\\s*number;`).test(dto)));
    check("DTO 步长上限 600 且中文报错", /走步长不能超过 600 像素/.test(dto) && /跑步长不能超过 600 像素/.test(dto));
    check("DTO 速度上限 400（与服务端移动校验同尺）", /走路速度不能超过 400 像素\/秒/.test(dto) && /跑步速度不能超过 400 像素\/秒/.test(dto));
  }
  //#endregion

  //#region 三、服务端：启动迁移（存量库搬旧值 + 补新键 + 删旧键）
  {
    const db = read("src/database/database.service.ts", path.join(REPO_ROOT, "server"));
    check("迁移：删掉旧键 classicStepLength", /delete parsed\.classicStepLength;/.test(db));
    check("迁移：走步长取旧值（缺就 100）", /parsed\.walkStepLength = legacyStep \?\? 100;/.test(db));
    check("迁移：跑步长缺省跟随走步长", /parsed\.runStepLength = parsed\.walkStepLength;/.test(db));
    check("迁移：走速度缺省 64", /parsed\.walkSpeed = 64;/.test(db));
    check("迁移：跑速度缺省 128", /parsed\.runSpeed = 128;/.test(db));
  }
  //#endregion

  //#region 四、客户端：配置形状与覆写
  {
    const cfg = read("assets/types/autoBattle.ts");
    const tuning = /export interface AutoBattleTuning \{[\s\S]*?\n\}/.exec(cfg)?.[0] ?? "";
    for (const key of ["walkStepLength", "runStepLength", "walkSpeed", "runSpeed"]) {
      check(`AutoBattleTuning 声明 ${key}`, new RegExp(`${key}:\\s*number;`).test(tuning));
      check(`applyAutoBattleParams 覆写 ${key}`, new RegExp(`autoBattle\\.${key} = rate\\(params\\.${key}, autoBattle\\.${key}\\);`).test(cfg));
    }
    check("AutoBattleTuning 声明快照 cellSize", /cellSize\?: number;/.test(tuning));
    check(
      "applyAutoBattleParams 把快照 cellSize 映到 gridCellPx",
      /autoBattle\.gridCellPx = rate\(params\.cellSize \?\? params\.gridCellPx, autoBattle\.gridCellPx\);/.test(cfg),
    );
    // 默认值必须存在（快照到达前是 0，不是 undefined —— 后者会让 rate() 的 fallback 变成 NaN）
    check("autoBattle 初始对象有四个键（默认 0）", ["walkStepLength", "runStepLength", "walkSpeed", "runSpeed"].every((key) => new RegExp(`${key}:\\s*0,`).test(cfg)));
  }
  //#endregion

  //#region 五、客户端：鼠标步进制按走 / 跑取步长
  {
    const pointer = read("assets/ui/components/input/RolePointerInput.ts");
    check(
      "起一步时按 run 取跑步长 / 走步长（两套，不共用）",
      /stepRemaining = this\.run \? autoBattle\.runStepLength : autoBattle\.walkStepLength;/.test(pointer),
    );
    check("传送 / 服务端回拉的异常位移判据按较大步长算", /Math\.max\(autoBattle\.walkStepLength, autoBattle\.runStepLength\) \* 2/.test(pointer));
  }
  //#endregion

  //#region 六、客户端：刚体速度 = 像素/秒 ÷ PTM
  {
    const role = read("assets/configs/role.ts");
    check("PTM 常量存在且为 32", /export const PHYSICS_PTM_RATIO = 32;/.test(role));
    check("role.ts 不再写死走 / 跑速度", !/ROLE_WALK_SPEED|ROLE_RUN_SPEED/.test(role));

    const display = read("assets/ui/components/role/RoleDisplay.ts");
    check("RoleDisplay 走路取 autoBattle.walkSpeed", /intent\.run \? autoBattle\.runSpeed : autoBattle\.walkSpeed/.test(display));
    check("RoleDisplay 自动移动取同一对速度", /this\.autoRun \? autoBattle\.runSpeed : autoBattle\.walkSpeed/.test(display));
    check(
      "刚体速度按 PTM 换算（像素/秒 → 物理单位）",
      /moveVector\.x \* speedPx\)\s*\/\s*PHYSICS_PTM_RATIO/.test(display) &&
        /moveVector\.y \* speedPx\)\s*\/\s*PHYSICS_PTM_RATIO/.test(display),
    );
    check("RoleDisplay 不再引用写死的速度常量", !/ROLE_WALK_SPEED|ROLE_RUN_SPEED/.test(display));
  }
  //#endregion

  //#region 七、客户端：自动寻路的到步阈值按速度现算
  {
    const auto = read("assets/ui/core/AutoBattle.ts");
    check(
      "到步阈值 = 该档速度 ÷ 60Hz（不再拿物理单位当像素）",
      /frameStep = Math\.max\(1, \(run \? autoBattle\.runSpeed : autoBattle\.walkSpeed\) \/ 60\)/.test(auto),
    );
    check("AutoBattle 不再引用写死的速度常量", !/ROLE_WALK_SPEED|ROLE_RUN_SPEED/.test(auto));
  }
  //#endregion

  //#region 八、管理端：四个输入框（表单 / 草稿 / 提交体三处都要有）
  {
    const page = read("src/pages/RuntimeParamsPage.tsx", path.join(REPO_ROOT, "admin"));
    for (const key of ["walkStepLength", "runStepLength", "walkSpeed", "runSpeed"]) {
      check(`表单字段 ${key}`, new RegExp(`key: "${key}"`).test(page));
      check(`草稿回填 ${key}`, new RegExp(`${key}: String\\(row\\.autoBattle\\.${key}\\)`).test(page));
    }
    check("提交体逐字段列出四个新键", /walkStepLength,\s*\n\s*runStepLength,\s*\n\s*walkSpeed,\s*\n\s*runSpeed,/.test(page));
    check("字段计数文案改为动态（不再写死 15）", !/自动战斗与寻路 15 个字段/.test(page));
  }
  //#endregion

  //#region 九、地面点击：选中保留 / ESC 取消 / Ctrl 快速寻路 / 点地面停挂机
  {
    const compact = (src) => src.replace(/\s+/g, " ");
    const click = compact(read("assets/ui/components/input/ScreenClickInput.ts"));
    check("点地面不再清选中（ScreenClickInput 内没有 setTarget(null)）", !click.includes("setTarget(null)"));
    check(
      "挂机中手动点地面会关挂机",
      /if \(!clickedNode\) \{[^}]*AutoBattle\.isHangEnabled\(\)[^}]*setHangEnabled\(false\)/.test(click),
    );
    check(
      "Ctrl + 左键点地面直接 A* 寻路",
      /isCtrlPressed\(\)[\s\S]*screenToWorld[\s\S]*AutoBattle\.requestMoveTo\(Vec2\.ZERO\.clone\(\)\.set\(/.test(click),
    );
    const pointer = compact(read("assets/ui/components/input/RolePointerInput.ts"));
    check("Ctrl + 左键不启动按住步进（避免同一次点击既走一步又寻路）", /BUTTON_LEFT && isCtrlPressed\(\)\) return;/.test(pointer));
    const display = compact(read("assets/ui/components/role/RoleDisplay.ts"));
    check(
      "目标离开相机可视范围自动取消选中",
      /LayerManager\.isWorldPointVisible\(this\.target\.getWorldPosition\(\)\)/.test(display),
    );
    const layer = compact(read("assets/ui/core/LayerManager.ts"));
    check("LayerManager 提供世界点可视范围判据", /isWorldPointVisible\(position: Vec3\): boolean/.test(layer));
    const game = compact(read("assets/ui/Game.ts"));
    check("ESC 主动取消选中", /KeyCode\.ESCAPE\) \{[^}]*this\.roleDisplay\?\.setTarget\(null\)/.test(game));
  }
  //#endregion

  // 生成物是契约的下游：DTO 改了这里没重新生成，管理端 / 客户端会一直用旧签名
  check("客户端生成物带四个新键", ["walkStepLength", "runStepLength", "walkSpeed", "runSpeed"].every((key) => read("assets/ui/utils/net/ApiModels.ts").includes(`${key}: number;`)));
  check("管理端生成物带四个新键", ["walkStepLength", "runStepLength", "walkSpeed", "runSpeed"].every((key) => read("src/api/models.ts", path.join(REPO_ROOT, "admin")).includes(`${key}: number;`)));

  finish("✅ 走 / 跑步长与速度：三端字段齐全、旧键退役、速度换算与到步阈值正确；地面点击交互接线齐全");
}

main();
