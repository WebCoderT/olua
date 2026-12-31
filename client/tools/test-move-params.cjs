#!/usr/bin/env node
/**
 * 走 / 跑步长与速度（#1564；#2391 走 / 跑速度移入「动作速度」页）单测
 *
 * 这一组参数是**跨三端**的：服务端存 → 管理端改 → 客户端消费（鼠标步进制 / 刚体速度 /
 * 自动寻路的到步阈值）。任何一端漏一个键，表现都是「管理端改了但游戏里没变」或
 * 「角色干脆迈不动」，所以四端各钉一遍。
 *
 * ## #2391 分工：步长留在「运行时参数」，速度搬到「动作速度」页
 * - `runtime_params.auto_battle` 只剩 `walkStepLength` / `runStepLength`（步长）；
 *   原 `walkSpeed` / `runSpeed` 两键退役（启动迁移从存量库 JSON 里删掉）；
 * - 走 / 跑速度（像素/秒）统一在 `speed_settings` 单行表（管理端「动作速度」页，快照
 *   `speedSettings` 段 → 客户端 `configs/speed.speedSettings`），技能移速加成将来在其上叠加。
 *
 * 锁的口径（只锁代码结构，不锁数值本身——数值是运营配的）：
 * - 旧键 `classicStepLength` 必须全仓退役（客户端 / 服务端 / 管理端源码里一处都不许留）；
 * - 步长两键在「常量接口 / 键清单 / 推荐值 / DTO / 启动迁移 / 管理端表单 / 客户端覆写」里齐全，
 *   走 / 跑速度两键从这些位置**全部退役**（不许两处各存一份）；
 * - 走 / 跑速度只在 `speed_settings`（服务端表 / 快照 / 管理端动作速度页 / 客户端 speed.ts）；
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

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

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
    // #2391：走 / 跑速度搬到 speed_settings，不许再留在 autoBattle 里（两处存一份必然漂移）
    check("服务端 AutoBattleParams 不再有 walkSpeed", !/walkSpeed:\s*number;/.test(iface));
    check("服务端 AutoBattleParams 不再有 runSpeed", !/runSpeed:\s*number;/.test(iface));

    const keyBlock = /autoBattle: \[([\s\S]*?)\n  \]/.exec(constants)?.[1] ?? "";
    for (const key of ["walkStepLength", "runStepLength"]) {
      check(`启动自检键清单包含 ${key}`, keyBlock.includes(`"${key}"`));
    }
    for (const key of ["walkSpeed", "runSpeed"]) {
      check(`启动自检键清单不再含 ${key}（已移到 speed_settings）`, !keyBlock.includes(`"${key}"`));
    }

    const recommended = read("src/common/constants/runtime-params-recommended.ts", path.join(REPO_ROOT, "server"));
    check("推荐值：走步长 100", /walkStepLength:\s*100/.test(recommended));
    check("推荐值：跑步长 100", /runStepLength:\s*100/.test(recommended));
    check("推荐值：不再有走 / 跑速度（移到动作速度页）", !/\bwalkSpeed\s*:/.test(recommended) && !/\brunSpeed\s*:/.test(recommended));

    const dto = read("src/modules/game-config/dto/runtime-params.dto.ts", path.join(REPO_ROOT, "server"));
    check("DTO 有步长两键（完整更新）", ["walkStepLength", "runStepLength"].every((key) => new RegExp(`${key}:\\s*number;`).test(dto)));
    check("DTO 有步长两键（部分更新）", ["walkStepLength", "runStepLength"].every((key) => new RegExp(`${key}\\?:\\s*number;`).test(dto)));
    check("DTO 不再有走 / 跑速度字段", !/walkSpeed/.test(dto) && !/runSpeed/.test(dto));
    check("DTO 步长上限 600 且中文报错", /走步长不能超过 600 像素/.test(dto) && /跑步长不能超过 600 像素/.test(dto));

    // 速度上下限搬到了「动作速度」DTO（同尺 400，常量与服务端移动校验同源）
    const speedDto = read("src/modules/game-config/dto/speed-settings.dto.ts", path.join(REPO_ROOT, "server"));
    check(
      "速度 DTO 用同源上下限常量（WALK / RUN_SPEED_MAX）",
      /@Max\(WALK_SPEED_MAX[,)]/.test(speedDto) && /@Max\(RUN_SPEED_MAX[,)]/.test(speedDto),
    );
  }
  //#endregion

  //#region 三、服务端：启动迁移（存量库搬旧值 + 补新键 + 删旧键）
  {
    const db = read("src/database/database.service.ts", path.join(REPO_ROOT, "server"));
    check("迁移：删掉旧键 classicStepLength", /delete parsed\.classicStepLength;/.test(db));
    check("迁移：走步长取旧值（缺就 100）", /parsed\.walkStepLength = legacyStep \?\? 100;/.test(db));
    check("迁移：跑步长缺省跟随走步长", /parsed\.runStepLength = parsed\.walkStepLength;/.test(db));
    // #2391：走 / 跑速度从 runtime_params.auto_battle 退役 —— 启动迁移把存量库里的两个旧键删掉
    check("迁移：不再给走速度补默认 64", !/parsed\.walkSpeed = 64/.test(db));
    check("迁移：不再给跑速度补默认 128", !/parsed\.runSpeed = 128/.test(db));
    check(
      "迁移：删掉存量库 auto_battle 的 walkSpeed / runSpeed 旧键",
      /for \(const retired of \["walkSpeed", "runSpeed"\]\)/.test(db) && /delete parsed\[retired\]/.test(db),
    );
  }
  //#endregion

  //#region 四、客户端：配置形状与覆写
  {
    const cfg = read("assets/types/autoBattle.ts");
    const tuning = /export interface AutoBattleTuning \{[\s\S]*?\n\}/.exec(cfg)?.[0] ?? "";
    for (const key of ["walkStepLength", "runStepLength"]) {
      check(`AutoBattleTuning 声明 ${key}`, new RegExp(`${key}:\\s*number;`).test(tuning));
      check(
        `applyAutoBattleParams 覆写 ${key}`,
        new RegExp(`autoBattle\\.${key} = rate\\(params\\.${key}, autoBattle\\.${key}\\);`).test(cfg),
      );
    }
    check("AutoBattleTuning 声明快照 cellSize", /cellSize\?: number;/.test(tuning));
    check(
      "applyAutoBattleParams 把快照 cellSize 映到 gridCellPx",
      /autoBattle\.gridCellPx = rate\(params\.cellSize \?\? params\.gridCellPx, autoBattle\.gridCellPx\);/.test(cfg),
    );
    // 默认值必须存在（快照到达前是 0，不是 undefined —— 后者会让 rate() 的 fallback 变成 NaN）
    check(
      "autoBattle 初始对象有步长两键（默认 0）",
      ["walkStepLength", "runStepLength"].every((key) => new RegExp(`${key}:\\s*0,`).test(cfg)),
    );
    // #2391：走 / 跑速度从 autoBattle 退役，统一在 configs/speed.speedSettings
    check("autoBattle / AutoBattleTuning 不再有 walkSpeed / runSpeed", !/walkSpeed|runSpeed/.test(cfg));
    const speed = read("assets/configs/speed.ts");
    check("configs/speed 声明走 / 跑速度（像素/秒）", /walkSpeed:\s*number;/.test(speed) && /runSpeed:\s*number;/.test(speed));
    check("applySpeedSettings 覆写走 / 跑速度（只认有限正数）", /speedSettings\.walkSpeed = walk/.test(speed) && /speedSettings\.runSpeed = run/.test(speed));
  }
  //#endregion

  //#region 五、客户端：鼠标步进制按走 / 跑取步长
  {
    const pointer = read("assets/ui/features/input/RolePointerInput.ts");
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
    check("role.ts 不再保留本地默认角色动作倍率表（#2391 移入 speed_settings）", !/defaultRoleSpeedRate/.test(role));

    const display = read("assets/ui/features/role/RoleDisplay.ts");
    // #2391：走 / 跑速度改读全局 speedSettings（configs/speed，快照 speedSettings 段）
    check("RoleDisplay 走路取 speedSettings.walkSpeed", /intent\.run \? speedSettings\.runSpeed : speedSettings\.walkSpeed/.test(display));
    check("RoleDisplay 自动移动取同一对速度", /this\.autoRun \? speedSettings\.runSpeed : speedSettings\.walkSpeed/.test(display));
    check("RoleDisplay 不再从 autoBattle 取走 / 跑速度", !/autoBattle\.(?:runSpeed|walkSpeed)/.test(display));
    check("RoleDisplay 的 speedSettings 来自 configs/speed", /import \{ speedSettings \} from "\.\.\/\.\.\/\.\.\/configs\/speed";/.test(display));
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
      "到步阈值 = 该档速度 ÷ 60Hz（不再拿物理单位当像素；#2391 取全局 speedSettings）",
      /frameStep = Math\.max\(1, \(run \? speedSettings\.runSpeed : speedSettings\.walkSpeed\) \/ 60\)/.test(auto),
    );
    check("AutoBattle 不再从 autoBattle 取走 / 跑速度", !/autoBattle\.(?:runSpeed|walkSpeed)/.test(auto));
    check("AutoBattle 不再引用写死的速度常量", !/ROLE_WALK_SPEED|ROLE_RUN_SPEED/.test(auto));
  }
  //#endregion

  //#region 八、管理端：步长在「运行时参数」页，走 / 跑速度在「动作速度」页
  {
    const page = read("src/pages/RuntimeParamsPage.tsx", path.join(REPO_ROOT, "admin"));
    for (const key of ["walkStepLength", "runStepLength"]) {
      check(`运行时参数表单字段 ${key}`, new RegExp(`key: "${key}"`).test(page));
      check(`运行时参数草稿回填 ${key}`, new RegExp(`${key}: String\\(row\\.autoBattle\\.${key}\\)`).test(page));
    }
    check("运行时参数提交体列出步长两键", /walkStepLength,\s*\n\s*runStepLength,/.test(page));
    check(
      "运行时参数页代码里不再有走 / 跑速度字段",
      !/"walkSpeed"|"runSpeed"|row\.autoBattle\.walkSpeed|row\.autoBattle\.runSpeed/.test(stripComments(page)),
    );
    check("字段计数文案改为动态（不再写死 15）", !/自动战斗与寻路 15 个字段/.test(page));

    // 新「动作速度」页（#2391）：走 / 跑速度在这里配，保存走 speedSettingsApi.update
    const speedPage = read("src/pages/SpeedSettingsPage.tsx", path.join(REPO_ROOT, "admin"));
    check("动作速度页存在并读写 speedSettingsApi", /speedSettingsApi\.get\(\)/.test(speedPage) && /speedSettingsApi\.update\(payload\)/.test(speedPage));
    check("动作速度页有走 / 跑速度输入", /setSpeedField\("walkSpeed"/.test(speedPage) && /setSpeedField\("runSpeed"/.test(speedPage));
    check(
      "动作速度页提交体带 walkSpeed / runSpeed",
      /walkSpeed: Number\(draft\.walkSpeed\)/.test(speedPage) && /runSpeed: Number\(draft\.runSpeed\)/.test(speedPage),
    );
    check(
      "动作速度页有角色 11 / 怪物 5 动作倍率草稿与提交",
      /draft\.role\[field\.key\]/.test(speedPage) && /draft\.monster\[field\.key\]/.test(speedPage) && /roleSpeedRate: role/.test(speedPage) && /monsterSpeedRate: monster/.test(speedPage),
    );
    check(
      "动作速度页校验上下限（与服务端 DTO 同源常量）",
      /ACTION_SPEED_MIN/.test(speedPage) && /WALK_SPEED_MIN/.test(speedPage) && /RUN_SPEED_MAX/.test(speedPage),
    );
    const app = read("src/App.tsx", path.join(REPO_ROOT, "admin"));
    check("管理端路由挂 /speed-settings", /path="speed-settings"/.test(app) && /<SpeedSettingsPage \/>/.test(app));
    const layout = read("src/components/Layout.tsx", path.join(REPO_ROOT, "admin"));
    check("管理端导航「全局设置」有动作速度入口", /to: "\/speed-settings", label: "动作速度"/.test(layout));
  }
  //#endregion

  //#region 九、地面点击：选中保留 / ESC 取消 / Ctrl 快速寻路 / 点地面停挂机
  {
    const compact = (src) => src.replace(/\s+/g, " ");
    const click = compact(read("assets/ui/features/input/ScreenClickInput.ts"));
    check("点地面不再清选中（ScreenClickInput 内没有 setTarget(null)）", !click.includes("setTarget(null)"));
    check(
      "挂机中手动点地面会关挂机",
      /if \(!clickedNode\) \{[^}]*AutoBattle\.isHangEnabled\(\)[^}]*setHangEnabled\(false\)/.test(click),
    );
    check(
      "Ctrl + 左键点地面直接 A* 寻路",
      /isCtrlPressed\(\)[\s\S]*screenToWorld[\s\S]*AutoBattle\.requestMoveTo\(Vec2\.ZERO\.clone\(\)\.set\(/.test(click),
    );
    const pointer = compact(read("assets/ui/features/input/RolePointerInput.ts"));
    check("Ctrl + 左键不启动按住步进（避免同一次点击既走一步又寻路）", /BUTTON_LEFT && isCtrlPressed\(\)\) return;/.test(pointer));
    const display = compact(read("assets/ui/features/role/RoleDisplay.ts"));
    check("目标离开相机可视范围自动取消选中", /LayerManager\.isWorldPointVisible\(this\.target\.getWorldPosition\(\)\)/.test(display));
    const layer = compact(read("assets/ui/core/LayerManager.ts"));
    check("LayerManager 提供世界点可视范围判据", /isWorldPointVisible\(position: Vec3\): boolean/.test(layer));
    const game = compact(read("assets/ui/Game.ts"));
    check("ESC 主动取消选中", /KeyCode\.ESCAPE\) \{[^}]*this\.roleDisplay\?\.setTarget\(null\)/.test(game));
  }
  //#endregion

  // 生成物是契约的下游：DTO 改了这里没重新生成，管理端 / 客户端会一直用旧签名
  const genClient = read("assets/ui/utils/net/ApiModels.ts");
  const genAdmin = read("src/api/models.ts", path.join(REPO_ROOT, "admin"));
  for (const [label, gen] of [
    ["客户端", genClient],
    ["管理端", genAdmin],
  ]) {
    const autoBattle = /export type AutoBattleParams = \{[\s\S]*?\n\};/.exec(gen)?.[0] ?? "";
    check(`${label}生成物 AutoBattleParams 带步长两键`, ["walkStepLength", "runStepLength"].every((key) => autoBattle.includes(`${key}: number;`)));
    check(`${label}生成物 AutoBattleParams 不带走 / 跑速度`, !/\bwalkSpeed\b|\brunSpeed\b/.test(autoBattle));
    const speedSettings = /export type SpeedSettings = \{[\s\S]*?\n\};/.exec(gen)?.[0] ?? "";
    check(
      `${label}生成物带 SpeedSettings（角色 / 怪物倍率 + 动作中文名 + 走跑速度）`,
      /roleSpeedRate: RoleSpeedRate;/.test(speedSettings) &&
        /monsterSpeedRate: MonsterSpeedRate;/.test(speedSettings) &&
        /roleActionLabels: Record<string, string>;/.test(speedSettings) &&
        /monsterActionLabels: Record<string, string>;/.test(speedSettings) &&
        /walkSpeed: number;/.test(speedSettings) &&
        /runSpeed: number;/.test(speedSettings),
    );
  }

  finish("✅ 走 / 跑步长与速度：三端字段齐全、旧键退役、速度换算与到步阈值正确；地面点击交互接线齐全");
}

main();
