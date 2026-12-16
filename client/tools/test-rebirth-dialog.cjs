#!/usr/bin/env node
/**
 * 转生弹窗（客户端侧）守点单测（#1787）
 *
 * 现场：转生从「角色信息弹窗的一个按钮 + 确认框」扩成「三栏弹窗（prefab）+ 确认框 + NPC 入口」。
 * 这条链断在哪都**不报错**，只是弹窗空着 / 列表永远空 / NPC 点了没反应，所以每一跳都钉一个断言：
 *
 * 一、**快照落表是真行为**（跑编译后的 `applyRebirthRows`，不是复刻）：
 *    - 一行 = 一转，`times` 升序（乱序入表也排好）；
 *    - 缺 `times` 的行整条丢弃（号段断了会让「下一转」永远落空）；
 *    - 整表重建：后一份快照把上一份整个换掉，不滚雪球；空表是合法状态（运营还没开放转生）。
 * 二、**查表口径**：`getRebirthStage` 取 1 起；`nextRebirthStage(reborn)` 只认 `reborn + 1`
 *    （跳号要返回 null，不许让 0 次的号直接去转第 2 转）。
 * 三、**契约三处对齐**：`SNAPSHOT_SECTIONS` 有 `rebirths`、服务端 DTO 声明了、`snapshot()` 真下发
 *    （少一处，客户端弹窗的左列表永远是空的）。
 * 四、**两个入口**：NPC 点击功能 `rebirth`（服务端值域 + 客户端 handler 表 + 管理端对照表），
 *    角色信息弹窗的第四入口。
 * 五、**「全部 prefab」是硬要求**（用户口径）：`RebirthDialog` 不许再长出手拼兜底；
 *    点转生走公用确认框（`rebirth-confirm`），确认框里才真正发请求。
 *
 * 用法：node client/tools/test-rebirth-dialog.cjs（找不到 tsc 时用 TSC=/path/to/tsc 指定）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

//#region 编译 game-config（cc 垫片；配置层没有引擎行为）

const CC_SHIM = `/** cc 垫片：configs 只用这四个类做数据构造 */
class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
class Size { constructor(width = 0, height = 0) { this.width = width; this.height = height; } }
class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) {
    if (typeof r === "string") { this.hex = r; this.r = 0; this.g = 0; this.b = 0; this.a = 255; return; }
    this.r = r; this.g = g; this.b = b; this.a = a;
  }
}
Color.WHITE = new Color(255, 255, 255, 255);
Color.BLACK = new Color(0, 0, 0, 255);
module.exports = { Vec2, Vec3, Size, Color };
`;

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(
        creatorRoot,
        version,
        "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin",
      );
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

/** 编译 `assets/configs/game-config.ts`，返回产物目录 */
function compileConfigs() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-rebirth-dialog-client");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }));
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        experimentalDecorators: true,
        noEmitOnError: false,
        rootDir: path.join(PROJECT_ROOT, "assets"),
        outDir,
        baseUrl: PROJECT_ROOT,
        paths: { cc: [path.join(PROJECT_ROOT, "temp/declarations/cc.d.ts")] },
        types: [],
      },
      files: [path.join(PROJECT_ROOT, "assets/configs/game-config.ts")],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`configs 编译失败（tsc 退出码 ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return outDir;
}

//#endregion

//#region 断言小工具

let failed = 0;

function check(ok, label, detail = "") {
  if (ok) console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  else {
    failed++;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}

function checkEqual(actual, expected, label) {
  check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}

//#endregion

function main() {
  const outDir = compileConfigs();
  // eslint-disable-next-line import/no-dynamic-require
  const configs = require(path.join(outDir, "configs/game-config.js"));

  console.log("— 一、快照 → 阶段表（真跑 applyRebirthRows）—");

  configs.applyRebirthRows([
    { times: 1, levelNeed: 1000, attrRate: 2, label: "第一转", updatedAt: 0 },
    { times: 2, levelNeed: 2000, attrRate: 3, label: "第二转", updatedAt: 0 },
  ]);
  checkEqual(configs.rebirthStages.length, 2, "两行各自保留");
  checkEqual(configs.rebirthStages[0].times, 1, "顺序按 times 升序");
  checkEqual(configs.rebirthStages[1].levelNeed, 2000, "门槛原样透传（客户端不推算）");

  configs.applyRebirthRows([
    { times: 3, levelNeed: 3000, attrRate: 4.5, label: "第三转", updatedAt: 0 },
    { times: 1, levelNeed: 900, attrRate: 2, label: "第一转", updatedAt: 0 },
  ]);
  checkEqual(configs.rebirthStages.length, 2, "整表重建（后一份把上一份换掉，不滚雪球）");
  checkEqual(configs.rebirthStages[0].times, 1, "乱序入表也排好");
  checkEqual(configs.rebirthStages[1].levelNeed, 3000, "后一份门槛原样透传（整表快照以 levelNeed 为准）");

  configs.applyRebirthRows([
    { times: 1, levelNeed: 1000, attrRate: 2, label: "第一转", updatedAt: 0 },
    { levelNeed: 1500, attrRate: 3, label: "缺 times", updatedAt: 0 },
  ]);
  checkEqual(configs.rebirthStages.length, 1, "缺 times 的行整条丢弃（号段断了下一转永远落空）");

  configs.applyRebirthRows([]);
  checkEqual(configs.rebirthStages.length, 0, "空表是合法状态（运营还没配转生）");
  checkEqual(configs.nextRebirthStage(0), null, "空表时任何号都没有下一转");
  checkEqual(configs.getRebirthStage(1), null, "空表查不到任何一转");

  console.log("— 二、查表口径 —");

  configs.applyRebirthRows([
    { times: 1, levelNeed: 1000, attrRate: 2, label: "第一转", updatedAt: 0 },
    { times: 3, levelNeed: 3000, attrRate: 5, label: "第三转", updatedAt: 0 },
  ]);
  checkEqual(configs.getRebirthStage(1)?.levelNeed, 1000, "getRebirthStage 从 1 起");
  checkEqual(configs.getRebirthStage(0), null, "第 0 转不存在（没转过的号）");
  checkEqual(configs.nextRebirthStage(0)?.times, 1, "0 次 → 下一转是第 1 转");
  checkEqual(configs.nextRebirthStage(1), null, "跳号守卫：1 次要的是第 2 转，第 2 转被删时返回 null（不许跳到第 3 转）");
  checkEqual(configs.nextRebirthStage(3), null, "转到最后一转 → null（按钮置灰）");

  console.log("— 三、快照契约三处对齐 —");

  const contract = read("assets/configs/game-config.ts");
  check(/SNAPSHOT_SECTIONS[\s\S]*?key: "rebirths"/.test(contract), "客户端契约清单有 rebirths 段");
  const serverDto = readRepo("server/src/modules/game-config/dto/client-config.dto.ts");
  check(/rebirths!: RebirthDto\[\]/.test(serverDto), "服务端快照 DTO 声明了 rebirths");
  const serverService = readRepo("server/src/modules/game-config/client-config.service.ts");
  check(/rebirths: this\.gameConfig\.listRebirthRows\(\)/.test(serverService), "snapshot() 真下发 rebirths");
  const apply = read("assets/configs/apply-snapshot.ts");
  check(/applyRebirthRows\(snapshot\.rebirths\)/.test(apply), "applyConfigSnapshot 落这一段");

  console.log("— 四、NPC 入口 —");

  const npcDto = readRepo("server/src/modules/game-config/dto/npc.dto.ts");
  check(/NPC_FEATURES[\s\S]*?"rebirth",/.test(npcDto), "服务端 NPC_FEATURES 有 rebirth");
  const npcClicks = read("assets/configs/npcClicks.ts");
  check(/rebirth: \(\) => new RebirthDialog\(\)\.open\(\)/.test(npcClicks), "客户端 handler 表注册 rebirth");
  const adminNpcs = readRepo("admin/src/components/NpcFeaturePicker.tsx");
  check(/rebirth: \{ label: "转生"/.test(adminNpcs), "管理端点击功能对照表有 rebirth（运营看得见）");
  const roleInfo = read("assets/ui/components/dialogs/RoleInfoDialog.ts");
  // #1837：角色信息弹窗里的「转 生」入口随新稿删除 —— 弹窗不得再引 RebirthDialog，唯一入口在 NPC
  check(!/RebirthDialog/.test(roleInfo), "角色信息弹窗不再引 RebirthDialog（新稿无转生入口，走 NPC）");
  // 2026-12-16：属性加点 / 洗点功能已删，角色弹窗不再有洗点确认框（注释里说明「已删」不算）
  const roleInfoCode = roleInfo.split("\n").filter((line) => !line.trimStart().startsWith("*") && !line.trimStart().startsWith("//")).join("\n");
  check(!/resetAttrs|confirmReset|洗点/.test(roleInfoCode), "角色信息弹窗已无洗点入口（功能删除）");

  console.log("— 五、全部 prefab + 确认框才算转生 —");

  const dialog = read("assets/ui/components/dialogs/RebirthDialog.ts");
  // #2178 复检：TS 只允许逻辑，不许改 UI 定义（样式全在 prefab）
  const UI_MUTATION = /setContentSize\s*\(|setPosition\s*\(|setScale\s*\(|\.color\s*=|\.fontSize\s*=|\.lineHeight\s*=|\.opacity\s*=|\.fillColor\s*=|addComponent\(\s*(?:cc\.)?(?:Graphics|UITransform|Sprite|Label|Button|Layout|Mask)\s*\)/;
  check("RebirthDialog: TS 不改 UI（只填数据 / 切状态）", !UI_MUTATION.test(dialog));
  const rebirthBody = read("assets/ui/components/dialogs/RebirthBody.ts");
  const game = read("assets/ui/Game.ts");
  const scene = read("assets/scenes/Game.scene");
  const prefabMeta = JSON.parse(read("assets/ui/prefabs/dialogs/RebirthDialog.prefab.meta"));
  check(/RebirthBody\.getPrefab\(\)/.test(dialog), "取 prefab 走 RebirthBody.getPrefab()");
  check(!/buildLegacy/.test(dialog), "没有代码手拼兜底（用户口径：全部以 prefab 形式制作）");
  check(/throw new Error\("\[rebirth\]/.test(dialog), "缺 prefab / 引用不全 fail fast，不出空窗");
  check(/extends BaseDialog/.test(dialog) && /retainDialogOnClose = true/.test(dialog) && /openFrame\(/.test(dialog), "整窗复用：关闭隐藏、重开只填数据");
  check(/instantiate\(sample\)/.test(dialog) && /card\.applyData/.test(dialog) && !/clearChildren\(/.test(dialog), "左卡片按 card_sample 克隆一次，刷新不重建节点");
  check(/view\.setBadge\(/.test(dialog) && /badgeGlyphNode/.test(rebirthBody) && /badgeTierNode/.test(rebirthBody), "徽记两行烘在 prefab，运行时只写文本");
  check(/view\.attributeRows\.forEach/.test(dialog) && !/createRebirthAttributeList/.test(dialog) && !/diffText/.test(dialog), "右栏三行只显示自身数值，不再运行时建属性列表 / diff");
  check(/view\.upgradeButton\?\.setInteractable/.test(dialog), "转生按钮亮灰走 ToneButton.setInteractable");
  check(/RebirthBody\.setPrefab\(this\.rebirthDialogPrefab\)/.test(game) && new RegExp(`"rebirthDialogPrefab": \\{\\s*"__uuid__": "${prefabMeta.uuid}"`).test(scene), "Game + 场景绑定同一份 RebirthDialog.prefab");
  check(/openRebirthConfirm\(/.test(dialog), "点转生走公用确认框");
  check(/view\.costValue\.string/.test(dialog) && /view\.balanceValue\.string/.test(dialog), "两行 kv 直接写 Body 静态 Label（消耗等级 / 当前等级）");
  check(/step = role\.nextRebirth \?\? null/.test(dialog), "按钮亮灰看服务端的 nextRebirth，不看客户端配置表");
  const confirm = read("assets/ui/components/dialogs/rebirth-confirm.ts");
  check(/GrowthService\.rebirth\(\)/.test(confirm), "确认框里才真正发转生请求");
  check(/onDone\?\.\(\)/.test(confirm), "成功后回调给弹窗刷新");

  console.log("— 六、文案 —");

  const texts = read("assets/configs/texts.ts");
  for (const key of [
    "label_rebirth_active",
    "label_rebirth_locked",
    "label_rebirth_bonus",
    "label_rebirth_badge_glyph",
    "label_rebirth_badge_tier",
    "rebirth_stage_desc",
    "rebirth_stage_current",
    "rebirth_stage_missing",
  ]) {
    check(new RegExp(`\\n\\s*${key}:`).test(texts), `文案 ${key} 存在`);
  }
  const parts = read("assets/ui/helpers/parts/growth-parts.ts");
  for (const fn of ["createRebirthCard", "createRebirthBadge", "createRebirthAttributeList"]) {
    check(new RegExp(`export function ${fn}\\(`).test(parts), `零件 ${fn} 存在`);
  }
  check(/label_rebirth_attr_after_none/.test(parts), "「转生后」无值时有占位符（不显示 0）");

  if (failed === 0) console.log("\nPASS：转生弹窗（快照 / 入口 / prefab / 文案）全部通过。");
  else {
    console.log(`\n失败 ${failed} 条`);
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
