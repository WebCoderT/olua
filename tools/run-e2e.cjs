#!/usr/bin/env node
/**
 * 服务端 e2e 运行器（全量 / 分片）
 *
 * ===========================================================================
 * 为什么要有这个（而不是在 Makefile 里列 26 个 target）
 * ===========================================================================
 * 门禁清单靠人维护就会漂：`server/package.json` 有 29 个 `test:e2e*` 脚本，
 * 而 Makefile 里硬编码的 `make ci` 只列了 26 个 —— `e2e-admin-mail` /
 * `e2e-mail-expiry` / `e2e-ui-effect` 三套**从来没在 CI 跑过**，谁也没发现，
 * 因为「清单少一行」和「清单是对的」在输出里长得一模一样。
 *
 * 现在唯一来源是 `server/package.json`：加了 `test:e2e:xxx` 脚本就自动进 CI，
 * 不需要再来改这里或 Makefile。**扫到 0 套直接报错**（宁可红，不许假绿）。
 *
 * ===========================================================================
 * 分片（按耗时装箱，不是平均切）
 * ===========================================================================
 * 套件的耗时差一个数量级（zone 52s vs map 7s），按个数均分会出现「一片 2 分钟、
 * 三片半分钟」—— 墙钟时间等于最慢那片，等于没并行。所以这里按 WEIGHT 做贪心装箱：
 * 重的先放、每次丢给当前最轻的一片。
 *
 * WEIGHT 只是**相对档位**（本机实测 max/7s 取整），作用仅限于均衡：
 *   - 没登记的套件按 1 算 —— 新增脚本照样会被分到某一片，**不需要来登记**
 *   - 登记错了最坏只是某片慢几秒，不会漏跑（覆盖由清单决定，与权重无关）
 *
 * ===========================================================================
 * 用法
 * ===========================================================================
 *   node tools/run-e2e.cjs              全部套件串行跑（本机 `make ci` 用）
 *   node tools/run-e2e.cjs --shard=0/4  只跑第 0 片（CI 的矩阵 job 用）
 *   node tools/run-e2e.cjs --list       只打印清单与装箱结果，不执行
 *
 * 退出码：全过 = 0；有一套失败 = 1（停在该套，余下的不跑 —— 修好再重跑）。
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const SERVER = path.join(ROOT, "server");

// 受限终端注入的 NODE_OPTIONS 会让 node 子进程静默起不来（e2e 等启动超时）—— 摘掉
delete process.env.NODE_OPTIONS;

//#region 套件清单

/**
 * 相对耗时档位（本机实测 2026-11-03，基准 ≈ 7s = 1 档）
 *
 * 只用于分片均衡，不参与「跑哪些」的决定。想加档位就加，忘了加也只是薄厚不均。
 */
const WEIGHT = {
  "test:e2e:guard": 6,
  "test:e2e:mail": 5,
  // 一次完整启动 + 定时指令靠真实时间到点（三个巡检周期 × 3 段等待，#1955）
  "test:e2e:announcement-playback": 2,
  // 两次完整启动（夹具写曲线 / 验重启后索引列不缩水）+ 三轮管理端配置改写（无等待窗）
  "test:e2e:monster-cards": 2,
  "test:e2e:rebirth": 2,
  // 一次完整启动 + 两个区 / 三枚令牌的准备 + 六段可见性断言（无等待窗，纯 HTTP）
  "test:e2e:zone-announcement": 1,
  // 一次完整启动 + 两个区 / 四个角色 / 七段断言（无等待窗：群发是同步接口）
  "test:e2e:game-mail-broadcast": 1,
  // 纯函数段与 RoomManager 段都是内存里的，重头是一次存档进程启动 + 五段接口断言
  "test:e2e:spawn-refresh": 2,
  // 一次内存库启动（空库正好是要验的形态）+ 五段断言，无等待窗
  "test:e2e:equipment-slots": 1,
  // 同款内存库启动 + 临时素材目录 fixture：空表读写 / 扫盘 / 已删的同步接口
  "test:e2e:equipment-appearance": 1,
  // 文件库起服 **三次**（准备 + 迁移 + 幂等，进程内 Nest 重启）+ 八段断言，无等待窗（#1685）
  "test:e2e:status-effect": 2,
  // 进程内起服一次 + 一次直改库（怪物挂载夹具）+ 六段断言，无等待窗（#1696）
  "test:e2e:config-crud": 1,
  // 文件库起服 **三次**（第一次准备 + 验证，后两次验存量迁移与幂等）+ 一次直写库，
  // 每段都是纯 HTTP，无等待窗（#1656）
  "test:e2e:effect": 2,
  // 文件库起服两次（首启建表 → 灌夹具 → 再启）+ 五段断言，无等待窗（#1674）
  "test:e2e:status-levels": 2,
  // 文件库起服一次（进程内 Nest，直接调出手判定链）+ 七段断言，无等待窗（#1674 第二步）
  "test:e2e:skill-cooldowns": 2,
  // 内存库起服一次 + 三张临时 TMX 图（建图要解 TMX）+ 十一组断言，无等待窗（#1780）
  "test:e2e:return-stone": 2,
  // 内存库起服一次 + 七段断言（双账 / 比例即时生效 / 冷却 / 贵族最高档），无等待窗（#1798）
  "test:e2e:red-packet": 2,
  // 文件库起服一次 + 管理端改参 / 快照 / 重置 / 全局闸五段断言，无等待窗（#2055）
  "test:e2e:item-cooldown": 2,
  // 文件库起服一次（进程内 Nest，ensureSchema 先塞夹具）+ 四段断言，无等待窗（#1957）
  "test:e2e:noble": 2,
  // 文件库起服一次（进程内 Nest，直调 provoke 索敌链）+ 六段断言，含几百毫秒的 AI tick 等待窗（#2035）
  "test:e2e:aggro": 1,
  // 文件库起服一次（进程内 Nest，直接喂位置帧）+ 五段断言，无等待窗（#1812）
  "test:e2e:position-restore": 1,
  "test:e2e:presence-appearance": 1,
  "test:e2e:lottery": 1,
  // 六道轮回（#2148）：文件内存库起服一次 + HTTP 配置 CRUD / 排序 / 快照断言，无等待窗
  "test:e2e:samsara": 1,
  // 快捷键设键（#2019）：文件库起服一次 + 五段纯 HTTP 断言（无等待窗），验设键落库与服务端权威边界
  "test:e2e:shortcut-key": 1,
};

function weightOf(script) {
  return WEIGHT[script] ?? 1;
}

/** 全部 e2e 套件（脚本名，如 `test:e2e:guard`），按名字排序 —— 稳定，切片才可复现 */
function allSuites() {
  const pkg = JSON.parse(fs.readFileSync(path.join(SERVER, "package.json"), "utf8"));
  return Object.keys(pkg.scripts)
    .filter((key) => /^test:e2e(:|$)/.test(key))
    .sort();
}

/**
 * 贪心装箱：重的先放，每次丢进当前最轻的一片
 *
 * 返回第 `shard` 片的套件（重的在前 —— fail-fast 时先撞上慢的那套，早死早超生）。
 */
function shardOf(suites, shard, total) {
  const order = [...suites].sort((a, b) => weightOf(b) - weightOf(a) || a.localeCompare(b));
  const bins = Array.from({ length: total }, () => ({ load: 0, items: [] }));
  for (const script of order) {
    let target = bins[0];
    for (const bin of bins) if (bin.load < target.load) target = bin;
    target.items.push(script);
    target.load += weightOf(script);
  }
  return bins[shard].items;
}

//#endregion

//#region 参数

function parseArgs(argv) {
  const options = { shard: 0, total: 1, list: false };
  for (const arg of argv.slice(2)) {
    if (arg === "--list") {
      options.list = true;
      continue;
    }
    const shardMatch = arg.match(/^--shard=(\d+)\/(\d+)$/);
    if (shardMatch) {
      options.shard = Number(shardMatch[1]);
      options.total = Number(shardMatch[2]);
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      console.log("用法：node tools/run-e2e.cjs [--shard=i/N] [--list]");
      process.exit(0);
    }
    console.error(`未知参数：${arg}`);
    console.error("用法：node tools/run-e2e.cjs [--shard=i/N] [--list]");
    process.exit(2);
  }
  if (!Number.isInteger(options.total) || options.total < 1) {
    console.error("分片总数必须 ≥ 1");
    process.exit(2);
  }
  if (!Number.isInteger(options.shard) || options.shard < 0 || options.shard >= options.total) {
    console.error(`分片下标必须在 0 ~ ${options.total - 1} 之间`);
    process.exit(2);
  }
  return options;
}

//#endregion

//#region 执行

function runSuite(script) {
  const started = Date.now();
  // 每套自己起服务、自己收尾；stdio 直通，失败时日志原样留在 CI 输出里
  // Windows 上 PATH 里的 npm 是 npm.cmd，spawnSync 不带 shell 会 ENOENT（Linux CI 不受影响）
  const result = spawnSync("npm", ["run", script], {
    cwd: SERVER,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  return { ok: result.status === 0, seconds };
}

function main() {
  const options = parseArgs(process.argv);
  const suites = allSuites();

  // 扫到 0 套一定是路径/清单写错了 —— 不许当成「没什么要跑」悄悄过
  if (suites.length === 0) {
    console.error("✗ server/package.json 里没有 test:e2e* 脚本 —— 清单来源不对，中止（不当作通过）");
    process.exit(1);
  }

  const mine = shardOf(suites, options.shard, options.total);
  const scope =
    options.total === 1
      ? `全部 ${suites.length} 套`
      : `第 ${options.shard}/${options.total} 片 · 本片 ${mine.length} 套 / 共 ${suites.length} 套`;

  console.log(`==> 服务端 e2e —— ${scope}`);
  for (const script of mine) console.log(`    ${script}`);

  if (options.list) return;

  if (mine.length === 0) {
    console.log("  本片没有分配到套件（片数多于套件数），视为通过");
    return;
  }

  console.log("");
  const failed = [];
  for (const script of mine) {
    console.log(`\n==> ${script}`);
    const { ok, seconds } = runSuite(script);
    if (ok) {
      console.log(`  ✓ ${script}（${seconds}s）`);
      continue;
    }
    failed.push(script);
    console.error(`  ✗ ${script}（${seconds}s）`);
    break; // fail-fast：一套红了先修，余下的重跑时自然会跑到
  }

  if (failed.length > 0) {
    const skipped = mine.slice(mine.indexOf(failed[0]) + 1);
    if (skipped.length > 0) console.error(`\n  未跑（失败后跳过）：${skipped.join("、")}`);
    console.error(`\n✗ e2e 失败：${failed.join("、")} —— ${scope}`);
    process.exit(1);
  }

  console.log(`\n✓ e2e 全过：${mine.length} 套 —— ${scope}`);
}

main();

//#endregion
