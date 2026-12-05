#!/usr/bin/env node
/**
 * 贵族显示 / 充值进度 / 转生信息（客户端侧）守点单测（#1803）
 *
 * 这条链断在哪都不报错，只是「HUD 徽记不显示 / 进度条停在 0 / 转生次数不见了」：
 *
 * 一、**快照落表是真行为**（跑编译后的 `applyNobleRows`，不是复刻）：乱序排好、整表重建、
 *    空表合法、缺 threshold 的行丢弃。
 * 二、**算档口径与服务端一致**：`nobleTierAt` 取 `threshold <= 额度` 的最大档，
 *    同阈值并列按 id 取大（服务端 `NobleRepository.highestAtOrBelow` 同款）；
 *    `nextNobleTier` 只认阈值严格更大的下一档，不跳并列档。
 * 三、**进度边界**：0 元 / 恰好达标 / 档间 / 最高档填满 / 空表 ratio=1 由文案区分。
 * 四、**契约三处对齐**：SNAPSHOT_SECTIONS 有 nobles、服务端 DTO 声明了、snapshot() 真下发、
 *    apply-snapshot 落表。
 * 五、**两个显示点**：prefab 里有全部静态件；代码只写文案 / active / ratio / 事件，零手拼零样式修改。
 * 六、**反证**：客户端不判特权（不写 role_status、不 import 服务端仓储），档位只用于陈列。
 *
 * 用法：node client/tools/test-noble-display.cjs（找不到 tsc 时用 TSC=/path/to/tsc 指定）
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

function compileConfigs() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-noble-display-client");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }));
  fs.writeFileSync(path.join(os.tmpdir(), "olua-noble-tsconfig.json"), "");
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

let failed = 0;
function check(ok, label, detail = "") {
  if (ok) console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  else {
    failed++;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}
function checkEqual(actual, expected, label) {
  check(actual === expected, label, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function near(actual, expected, label) {
  check(Math.abs(actual - expected) < 1e-9, label, `期望 ${expected}，实际 ${actual}`);
}

try {
  const outDir = compileConfigs();
  const configs = require(path.join(outDir, "configs/game-config.js"));

  const tier = (id, threshold, label = `档${id}`) => ({
    id, label, description: "", icon: "", threshold, statusIds: [], updatedAt: 0,
  });

  console.log("— 一、快照落表（真跑 applyNobleRows）—");
  configs.applyNobleRows([tier(3, 500, "金"), tier(1, 100, "铜"), tier(2, 300, "银")]);
  checkEqual(configs.nobleTiers.length, 3, "三档落表");
  checkEqual(configs.nobleTiers[0].threshold, 100, "乱序入表按 threshold 升序排好");
  checkEqual(configs.nobleTiers[2].label, "金", "最高档在最后");

  configs.applyNobleRows([tier(9, 900, "新表")]);
  checkEqual(configs.nobleTiers.length, 1, "整表重建（后一份把上一份整个换掉）");
  checkEqual(configs.nobleTiers[0].id, 9, "旧档不滚雪球");

  configs.applyNobleRows([tier(1, 100), { label: "缺 threshold", statusIds: [] }]);
  checkEqual(configs.nobleTiers.length, 1, "缺 threshold 的行整条丢弃");

  configs.applyNobleRows([]);
  checkEqual(configs.nobleTiers.length, 0, "空表合法（贵族暂未开放）");
  checkEqual(configs.nobleTierAt(1000), null, "空表查不到任何档");

  console.log("— 二、算档口径（与服务端 highestAtOrBelow 同款）—");
  configs.applyNobleRows([tier(1, 100, "铜"), tier(2, 300, "银"), tier(3, 800, "金")]);
  checkEqual(configs.nobleTierAt(0)?.id ?? null, null, "0 元没到最低档 → 当前档 null（HUD 显示占位）");
  checkEqual(configs.nobleTierAt(99)?.id ?? null, null, "99 元仍没到 100 元档");
  checkEqual(configs.nobleTierAt(100)?.label, "铜", "恰好等于阈值算达标（>=）");
  checkEqual(configs.nobleTierAt(799)?.label, "银", "档间取已达标的最高档");
  checkEqual(configs.nobleTierAt(1000)?.label, "金", "超过最高档仍取最高档");
  checkEqual(configs.nextNobleTier(null)?.id, 1, "额度没到最低档 → 下一档是第一档");
  checkEqual(configs.nextNobleTier(configs.nobleTierAt(100))?.id, 2, "铜的下一档是银");
  checkEqual(configs.nextNobleTier(configs.nobleTierAt(800)), null, "最高档没有下一档");

  // 同阈值并列按 id 取大（与 SQL 的 ORDER BY threshold DESC, id DESC 一致）
  configs.applyNobleRows([tier(7, 100, "甲"), tier(9, 100, "乙"), tier(3, 300, "丙")]);
  checkEqual(configs.nobleTierAt(100)?.id, 9, "同阈值并列按 id 取大（与服务端同款）");
  checkEqual(configs.nextNobleTier(configs.nobleTierAt(100))?.id, 3, "并列档不算下一档（只看阈值严格更大）");

  console.log("— 二·bis、达过的档称号清单（#1993：升档不回收低档称号）—");
  const withTitles = (id, threshold, titleId) => ({ ...tier(id, threshold), titleId });
  configs.applyNobleRows([withTitles(1, 100, 11), withTitles(2, 300, 12), withTitles(3, 800, 0)]);
  checkEqual(configs.nobleTitlesAt(0).join(","), "", "没到最低档 → 一个称号都没有");
  checkEqual(configs.nobleTitlesAt(100).join(","), "11", "刚好到 1 级 → 只有 1 级的称号");
  checkEqual(configs.nobleTitlesAt(299).join(","), "11", "还没到 2 级 → 仍然只有 1 级的称号");
  checkEqual(configs.nobleTitlesAt(300).join(","), "11,12", "升到 2 级后**两个称号都在**（不再替换）");
  checkEqual(configs.nobleTitlesAt(5000).join(","), "11,12", "超过最高档：达过的档全留，没配称号的档不冒充");
  checkEqual(configs.nobleTierAt(5000)?.id, 3, "特效 / 折扣仍只认最高档（nobleTierAt 口径不变）");

  // 去重与并列：同一称号被多档引用只留一份；同阈值并列的两档各配一个称号都算
  configs.applyNobleRows([withTitles(1, 100, 11), withTitles(2, 200, 11), withTitles(3, 300, 13)]);
  checkEqual(configs.nobleTitlesAt(300).join(","), "11,13", "同一称号被多档引用只留一份（去重）");
  configs.applyNobleRows([withTitles(4, 100, 21), withTitles(5, 100, 22)]);
  checkEqual(configs.nobleTitlesAt(100).join(","), "21,22", "同阈值并列的两档各配称号 → 两个都算");

  configs.applyNobleRows([]);
  checkEqual(configs.nobleTitlesAt(1000).join(","), "", "空表：没有贵族称号可给");

  console.log("— 三、进度边界（本档 → 下一档）—");
  configs.applyNobleRows([tier(1, 100, "铜"), tier(2, 300, "银"), tier(3, 800, "金")]);
  let p = configs.nobleProgress(0);
  checkEqual(p.current, null, "0 元：当前档 null");
  checkEqual(p.next?.id, 1, "0 元：下一档 = 铜");
  checkEqual(p.start, 0, "0 元：进度起点 0");
  checkEqual(p.end, 100, "0 元：进度终点 = 第一档阈值");
  near(p.ratio, 0, "0 元：进度 0%");
  checkEqual(p.remain, 100, "0 元：还差 100 元");

  p = configs.nobleProgress(200);
  checkEqual(p.current?.label, "铜", "200 元：当前档铜");
  checkEqual(p.next?.label, "银", "200 元：下一档银");
  checkEqual(p.start, 100, "200 元：起点 = 铜阈值");
  checkEqual(p.end, 300, "200 元：终点 = 银阈值");
  near(p.ratio, 0.5, "200 元：进度 50%");
  checkEqual(p.remain, 100, "200 元：还差 100 元");

  p = configs.nobleProgress(300);
  near(p.ratio, 0, "恰好到银档：新档进度从 0 起");
  checkEqual(p.current?.label, "银", "恰好到银档：当前档银");

  p = configs.nobleProgress(1000);
  checkEqual(p.next, null, "最高档：没有下一档");
  near(p.ratio, 1, "最高档：进度条填满");
  checkEqual(p.remain, 0, "最高档：不显示「还差」");

  configs.applyNobleRows([]);
  p = configs.nobleProgress(500);
  near(p.ratio, 1, "空表：ratio = 1（由文案区分「贵族暂未开放」，不是一条假满条）");
  checkEqual(p.current, null, "空表：当前档 null");

  console.log("— 四、快照契约三处对齐 —");
  const contract = read("assets/configs/game-config.ts");
  check(/SNAPSHOT_SECTIONS[\s\S]*?key: "nobles"/.test(contract), "客户端契约清单有 nobles 段");
  const serverDto = readRepo("server/src/modules/game-config/dto/client-config.dto.ts");
  check(/nobles!: NobleDto\[\]/.test(serverDto), "服务端快照 DTO 声明了 nobles");
  const serverService = readRepo("server/src/modules/game-config/client-config.service.ts");
  check(/nobles: this\.gameConfig\.listNobles/.test(serverService), "snapshot() 真下发 nobles");
  const apply = read("assets/configs/apply-snapshot.ts");
  check(/applyNobleRows\(snapshot\.nobles\)/.test(apply), "applyConfigSnapshot 落这一段");
  const apiModels = read("assets/ui/utils/net/ApiModels.ts");
  check(/nobles: Noble\[\]/.test(apiModels), "gen-api 生成物跟上（客户端接口形状有 nobles）");

  console.log("— 五、HUD 贵族行（#1837 稿：纯文字「贵族 + 档名」，徽记圆已删）—");
  const { flattenText } = require("./lib/prefab-text-assert.cjs");
  const { expandInstances } = require("./lib/prefab-instance-assert.cjs");
  const hudObjs = expandInstances(flattenText(read("assets/ui/prefabs/hud/RoleInfoBar.prefab")));
  const hudNames = hudObjs.filter((o) => o.__type__ === "cc.Node").map((o) => o._name);
  for (const n of ["noble_tier", "noble_tier_value"]) {
    check(`RoleInfoBar.prefab 有贵族行静态件 ${n}`, hudNames.includes(n));
  }
  check(!hudNames.includes("noble_hud_badge"), "徽记圆已随新稿删除（纯文字行）");
  check(!fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/components/panel/NobleInfoPanel.ts")), "代码手拼的 NobleInfoPanel 已删除");
  check(!fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/components/hud/NobleHudBadge.ts")), "代码手拼的 NobleHudBadge 已删除");
  const body = read("assets/ui/components/dialogs/RoleInfoBody.ts");
  check(!/noble/.test(body), "角色信息弹窗不再有贵族区（新稿没有，入口走 NPC）");
  const hud = read("assets/ui/components/hud/RoleInfoBar.ts");
  check(/bindPointerAction\(this\.nobleTierNode/.test(hud) && /new RoleInfoDialog\(\)\.open\(\)/.test(hud), "点贵族行开角色信息弹窗（原徽记入口职责接管）");
  check(/progress\.current \? progress\.current\.label : "0"/.test(hud), "有档位写档名、无档位显「0」");
  check(/updateNobleInfo\(role\)/.test(hud), "updateRole 时刷贵族行");
  const hudNoble = hud.slice(hud.indexOf("private updateNobleInfo"), hud.indexOf("private applyAvatar"));
  check(!/setContentSize|setPosition|UiHelper\.create|addComponent\(/.test(hudNoble), "HUD 贵族段零手拼 / 零样式修改");
  const shared = read("assets/configs/noble-display.ts");
  check(/nobleProgress\(role\.rechargeTotal\)/.test(shared), "共用文案层只读角色额度，不自己改账");

  console.log("— 六、反证：客户端不算特权 —");
  const configSrc = read("assets/configs/game-config.ts");
  check(!/statusOf\(|statusOf\b/.test(configSrc.split("//#region 3c")[1]?.split("//#endregion")[0] ?? ""),
    "贵族段只陈列，不查状态配置（特权激活在服务端）");
  check(!/role_status|RoleStatus|nobleEntriesOf/.test(body + hud + shared), "显示层不碰 role_status / 服务端特权算档");

  console.log("— 七、文案 —");
  const texts = read("assets/configs/texts.ts");
  for (const key of [
    "label_noble_section", "label_noble_tier", "label_noble_recharge", "label_noble_rebirth",
    "noble_none", "noble_max", "noble_progress", "noble_progress_max", "noble_progress_none",
    "noble_rebirth_line", "noble_rebirth_none",
  ]) {
    check(new RegExp(`\\n\\s*${key}:`).test(texts), `文案 ${key} 存在`);
  }

  if (failed === 0) console.log("\nPASS：贵族显示 / 充值进度 / 转生信息（快照 / 算档 / HUD 显示点 / 反证）全部通过。");
  else {
    console.log(`\n失败 ${failed} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
