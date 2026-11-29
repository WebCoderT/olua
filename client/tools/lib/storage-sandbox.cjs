#!/usr/bin/env node
/**
 * 存储层单测的共用沙箱（目前 client/tools/test-role-delete.cjs 用它）
 *
 * 与 configs-sandbox.cjs 的区别：那个只编译**配置表**（纯数据），这个要编译 **StorageManager**
 * —— 它是核心代码，import 了 UI 层（GameUiHelper / LayerManager / RoleUIManager …），
 * 直接编译会把整个界面层拉进来（还要过 cc 的 Node / Sprite / Label 声明），在 node 里跑不起来。
 *
 * 做法：
 * 1. 把 StorageManager.ts 连同它**真正需要**的部分（entities/Role + configs + types）复制到沙箱，
 *    configs 目录整份复制但只编译被 import 链摸到的文件（tsc 从入口顺着 import 走，不编译无关文件）；
 * 2. import 到 UI 层的那几行按 STUB_IMPORTS 改写成 stub 模块 —— 于是能在 node 里
 *    require **真实的 StorageManager** 跑断言，而不是复刻一份存储逻辑；
 * 3. `cc` 垫片在这个沙箱里额外提供 `sys.localStorage`（内存实现），存档读写因此真实发生。
 *
 * 用法：
 *   const { prepareStorage } = require("./lib/storage-sandbox.cjs");
 *   const { StorageManager, createRole } = prepareStorage("olua-role-delete");
 *
 * tsc 探测规则与 configs-sandbox 相同（环境变量 TSC → 工程 node_modules → Cocos 自带）。
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { PROJECT_ROOT, findTsc } = require("./configs-sandbox.cjs");

const ASSETS = path.join(PROJECT_ROOT, "assets");

/**
 * StorageManager 里指向 UI / 环依赖的 import → 沙箱内的 stub 模块（相对 src/ui/core/ 的路径）
 * 加一条 = 让更多真代码进沙箱（前提是它不 import cc 的界面类）；删一条 = 还原成真实模块
 */
const STUB_IMPORTS = {
  "./RoleUIManager": "../../stubs/RoleUIManager",
  "./SceneManager": "../../stubs/SceneManager",
  "./SkillManager": "../../stubs/SkillManager",
  // #683：音效（穿戴 / 金钱 / 整理 / 升级 / 传送的成功分支里各播一声）—— 表现层，顶成替身
  "./SoundManager": "../../stubs/SoundManager",
  "./GameHelper": "../../stubs/GameHelper",
  "./LayerManager": "../../stubs/LayerManager",
  "../helpers/GameUiHelper": "../../stubs/GameUiHelper",
  // #1115 批次 6：StorageManager 的实现拆进 ui/core/storage/，子模块从自己的目录出发引用
  // 同一批 stub —— specifier 多一层、替换值也多一层（相对 src/ui/core/storage/）
  "../RoleUIManager": "../../../stubs/RoleUIManager",
  // #1229：ui-bridge 的技能名解析器引用 configs/skill —— 它连着 skills/ 的释放实现（引擎层），
  // 沙箱里顶成空表替身（configs/items / game-config 不连实现，照常用真的）
  "../../../configs/skill": "../../../stubs/configs-skill",
  "../SceneManager": "../../../stubs/SceneManager",
  "../SoundManager": "../../../stubs/SoundManager",
  "../GameHelper": "../../../stubs/GameHelper",
  "../LayerManager": "../../../stubs/LayerManager",
  "../../helpers/GameUiHelper": "../../../stubs/GameUiHelper",
  "../../utils/net/RoleSync": "../../../stubs/RoleSync",
  "../../utils/net/Session": "../../../stubs/Session",
  "../../utils/net/Api": "../../../stubs/Api",
  "../../utils/net/ApiModels": "../../../stubs/ApiModels",
  "../../utils/net/CombatChannel": "../../../stubs/CombatChannelTypes",
  // #304 / #308 / #250 之后 StorageManager 也直接调角色接口（购买 / 用药 / 升级收权到服务端）：
  // Api 顶成记账式替身（默认「未搭桩即拒绝」，测试要成功就自己给 handler）；
  // CombatChannel / ApiModels 在 StorageManager 里只有 `import type`，运行期会被擦掉，补类型替身即可
  // （真 CombatChannel 会拉 RealtimeClient 一大串，没必要为本文件的一句类型去编译它）
  "../utils/net/Api": "../../stubs/Api",
  "../utils/net/CombatChannel": "../../stubs/CombatChannelTypes",
  "../utils/net/ApiModels": "../../stubs/ApiModels",
  // configs/skill 会 import skills/zhan → ui/core/*（配置反向依赖 UI 的历史遗留），必须顶掉
  "../../configs/skill": "../../stubs/configs-skill",
};

//#region cc 垫片（比配置层多一个 sys.localStorage，存档读写走内存）

const CC_SHIM = `/**
 * cc 运行时垫片（由 client/tools/lib/storage-sandbox.cjs 生成，请勿手改）
 * Vec2 / Vec3 / Size / Color：配置表的数据构造需要；
 * sys.localStorage：StorageManager 的存档读写需要（内存实现，随进程结束丢弃）。
 */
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
const memory = new Map();
const sys = {
  localStorage: {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, String(value)); },
    removeItem: (key) => { memory.delete(key); },
    clear: () => { memory.clear(); },
  },
};
module.exports = { Vec2, Vec3, Size, Color, sys, __memory: memory };
`;

//#endregion

//#region stub 模块（只保留 StorageManager 真正调用到的成员，签名对齐即可）

const STUBS = {
  "RoleUIManager.ts": `export default class RoleUIManager {
  static updateRoleData(_role: unknown): void {}
  static refreshBag(): void {}
  static refreshWarehouse(): void {}
  static updateRoleOutShow(_role: unknown): void {}
  static updateEquipmentDialog(_slot: unknown): void {}
  static updateShortcutIcon(_key: unknown, _icon?: unknown, _onClick?: unknown, _skillId?: unknown): void {}
}
`,
  "SceneManager.ts": `export default class SceneManager {
  static loadScene(_name: string): void {}
}
`,
  "SkillManager.ts": `export default class SkillManager {
  static release(_skillId: unknown): boolean { return false; }
}
`,
  // #683：StorageManager 现在会在「穿戴 / 金钱变化 / 整理 / 升级 / 传送」的确认分支里播一声。
  // 沙箱里顶成记账式替身（play 只记 key）：音效是表现层，不该让存储层单测去加载 AudioClip
  "SoundManager.ts": `/** 替身：只记下播过哪些 key（真实现见 ui/core/SoundManager） */
export default class SoundManager {
  static played: string[] = [];
  static play(key: string): Promise<void> { this.played.push(key); return Promise.resolve(); }
  static playMove(): Promise<void> { this.played.push("move"); return Promise.resolve(); }
  static startLoop(key: string): Promise<void> { this.played.push(key); return Promise.resolve(); }
  static stopLoop(): void {}
  static stopMusic(): void {}
}
`,
  "GameHelper.ts": `export default class GameHelper {
  static getEquipmentRejectReason(_equipment: unknown): any { return null; }
  static checkRoleCanUseEquipment(_equipment: unknown): boolean { return true; }
  static getMapEnterRejectReason(_mapId: unknown): any { return null; }
}
`,
  "LayerManager.ts": `export default class LayerManager {
  static addToUILayer(_node: unknown): void {}
}
`,
  "GameUiHelper.ts": `export default class GameUiHelper {
  static createTip(_key: string, _params?: unknown): void {}
  static createErrorTip(_key: string, _params?: unknown): void {}
  static createUpgradeEffect(): unknown { return null; }
}
`,
  "RoleSync.ts": `/** 替身：只记下「安排过同步」，防抖/静默/失败提示的真语义见 client/tools/test-client-net.cjs */
export default class RoleSync {
  static onFailed: unknown = null;
  /** 依次记录被安排同步的角色（测试据此断言接线，不依赖真实请求） */
  static scheduled: unknown[] = [];
  static schedule(role: unknown): void { this.scheduled.push(role); }
  static async flush(): Promise<void> {}
}
`,
  "Session.ts": `/** 替身：只记下 clear 次数（会话的真实读写见 client/tools/test-client-net.cjs） */
export default class Session {
  static cleared = 0;
  static clear(): void { this.cleared += 1; }
}
`,
  "configs-skill.ts": `export const skills = new Map<string, any>();
`,
  "Api.ts": `/**
 * 替身：角色接口（真实现是 ui/utils/net/Api，自动生成）
 *
 * 只做两件事：**记账**（calls，断言「客户端到底发了什么」）与**转交**（handlers）。
 * 默认「没搭桩就拒绝」—— 服务端答应与否才是权威，静默成功会让测试误以为钱真的扣了。
 * 要模拟服务端就在测试里给 handler：\`RoleApi.handlers.mallPurchase = (id, body) => ({...})\`。
 */
type RoleApiCall = { method: string; args: unknown[] };

const calls: RoleApiCall[] = [];
const handlers: Record<string, (...args: any[]) => any> = {};

function dispatch(method: string, args: unknown[]): Promise<any> {
  calls.push({ method, args });
  const handler = handlers[method];
  if (!handler) {
    return Promise.reject(new Error(\`RoleApi.\${method} 未在沙箱里搭桩（RoleApi.handlers.\${method} = …）\`));
  }
  try {
    return Promise.resolve(handler(...args));
  } catch (error) {
    return Promise.reject(error);
  }
}

export const RoleApi = {
  calls,
  handlers,
  /** 清账（含 handler）：每个用例开始前调，避免跨用例串味 */
  reset(): void {
    calls.length = 0;
    for (const key of Object.keys(handlers)) delete handlers[key];
  },
  growthUpgrade(roleId: string, body: any, options?: any): Promise<any> {
    return dispatch("growthUpgrade", [roleId, body, options]);
  },
  mallPurchase(roleId: string, body: any, options?: any): Promise<any> {
    return dispatch("mallPurchase", [roleId, body, options]);
  },
  drugUse(roleId: string, body: any, options?: any): Promise<any> {
    return dispatch("drugUse", [roleId, body, options]);
  },
  bagOp(roleId: string, body: any, options?: any): Promise<any> {
    return dispatch("bagOp", [roleId, body, options]);
  },
  warehouseOp(roleId: string, body: any, options?: any): Promise<any> {
    return dispatch("warehouseOp", [roleId, body, options]);
  },
  fashionBuy(roleId: string, body: any, options?: any): Promise<any> {
    return dispatch("fashionBuy", [roleId, body, options]);
  },
  fashionWear(roleId: string, body: any, options?: any): Promise<any> {
    return dispatch("fashionWear", [roleId, body, options]);
  },
};

export default { RoleApi };
`,
  "ApiModels.ts": `/** 替身：只补 StorageManager 用到的三个结果类型（真定义是 ui/utils/net/ApiModels，自动生成） */
export type GrowthUpgradeResult = {
  data: Record<string, unknown>;
  revision: number;
  gainedLevel: number;
  gainedLabel: string;
};

export type MallPurchaseResult = {
  data: Record<string, unknown>;
  revision: number;
  /** 本次实际扣掉的价格（飘字用） */
  consumed: number;
};

export type DrugUseResult = {
  data: Record<string, unknown>;
  revision: number;
};

/** #596：时装购买 / 穿脱的结果（真定义是自动生成的 ApiModels） */
export type FashionBuyResult = {
  fashionId: string;
  price: number;
  bindGold: number;
  owned: string[];
  revision: number;
};

export type FashionWearResult = {
  fashionCloth: string | null;
  owned: string[];
  revision: number;
};

/** #556：背包操作（穿戴 / 卸下 / 丢弃 / 整理 / 搬运）的请求与结果 */
export type BagOp = {
  action: "equip" | "unequip" | "discard" | "move" | "tidy";
  row?: number;
  col?: number;
  slot?: string;
  cells?: Array<{ row: number; col: number; id: string; count: number }>;
  revision?: number;
};

export type BagOpResult = {
  data: Record<string, unknown>;
  revision: number;
  action: string;
  slot: string | null;
};

/** #1410：仓库操作（存入 / 取出 / 整理）的请求与结果 */
export type WarehouseOp = {
  action: "deposit" | "withdraw" | "tidy";
  row?: number;
  col?: number;
  cells?: Array<{ row: number; col: number; id: string; count: number }>;
  revision?: number;
};

export type WarehouseOpResult = {
  data: Record<string, unknown>;
  revision: number;
  action: string;
};
`,
  "CombatChannelTypes.ts": `/** 替身：只补 StorageManager 的 \`import type\`（真定义是 ui/utils/net/CombatChannel，运行期不用） */
export interface CombatKillReward {
  exp: number;
  level: number;
  expNow: number;
  expNeed: number;
  leveledUp: boolean;
  revision: number;
  drops: Array<{ goodId: string; count: number }>;
}
`,
};

//#endregion

/**
 * 复制文件，可选地改写它的 import 指向
 * @param {string} from 源文件绝对路径
 * @param {string} to 目标文件绝对路径
 * @param {boolean} rewriteStubs 是否把 UI 依赖改写为 stub（只有 StorageManager.ts 需要）
 */
function copy(from, to, rewriteStubs = false) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  let source = fs.readFileSync(from, "utf8");
  if (rewriteStubs) {
    for (const [specifier, replacement] of Object.entries(STUB_IMPORTS)) {
      source = source.split(`from "${specifier}"`).join(`from "${replacement}"`);
    }
  }
  fs.writeFileSync(to, source);
}

/** 整目录复制（只带 .ts，跳过 .meta —— 沙箱不需要资源元数据） */
function copyDir(fromDir, toDir) {
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    if (entry.name.endsWith(".meta")) continue;
    const from = path.join(fromDir, entry.name);
    const to = path.join(toDir, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else if (entry.name.endsWith(".ts")) copy(from, to);
  }
}

/**
 * 编译 StorageManager（真实代码，UI 依赖走 stub）并返回可 require 的模块
 * @param {string} sandboxName 沙箱目录名（os.tmpdir() 下）
 * @param {string[]} extraEntries 额外的入口文件（相对 assets/，例如 "ui/core/SkillManager.ts"）；
 *   不在 configs / types 里、也没被 prepareStorage 显式复制过的文件会被**自动从 assets 复制**过来
 *   （否则 tsc 只会报 TS6053 找不到文件，产物缺失，测试看起来像「模块不存在」）
 * @returns {{ StorageManager: any, Role: any, outDir: string, shim: any, RoleSync: any, Session: any }}
 */
function prepareStorage(sandboxName, extraEntries = []) {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc（可用环境变量 TSC 指定）");

  const sandbox = path.join(os.tmpdir(), sandboxName);
  const srcDir = path.join(sandbox, "src");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });

  // cc 垫片（node_modules 解析，与工程里的 "cc" 同名）
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }, null, 2));

  // stub 模块
  for (const [file, source] of Object.entries(STUBS)) {
    const target = path.join(srcDir, "stubs", file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  }

  // 真实代码：configs / types 整份复制（只编译被摸到的），entities + StorageManager 按需
  copyDir(path.join(ASSETS, "configs"), path.join(srcDir, "configs"));
  copyDir(path.join(ASSETS, "types"), path.join(srcDir, "types"));
  copy(path.join(ASSETS, "entities/Role.ts"), path.join(srcDir, "entities/Role.ts"));
  copy(path.join(ASSETS, "ui/utils/battle/MpHelper.ts"), path.join(srcDir, "ui/utils/battle/MpHelper.ts"));
  copy(path.join(ASSETS, "ui/utils/battle/HpHelper.ts"), path.join(srcDir, "ui/utils/battle/HpHelper.ts"));
  // 引导进度的纯逻辑（#402）：StorageManager 的旧档补齐要过它，属于它的直接依赖
  copy(path.join(ASSETS, "ui/utils/guide/guide-progress.ts"), path.join(srcDir, "ui/utils/guide/guide-progress.ts"));
  copy(path.join(ASSETS, "ui/core/StorageManager.ts"), path.join(srcDir, "ui/core/StorageManager.ts"), true);
  // #1115 批次 6：StorageManager 的实现拆进 ui/core/storage/（facade 门面只转发）。
  // 子模块同样指向 UI / 环依赖，逐文件重写 import（与 StorageManager.ts 同一重写表）
  fs.mkdirSync(path.join(srcDir, "ui/core/storage"), { recursive: true });
  for (const file of fs.readdirSync(path.join(ASSETS, "ui/core/storage"))) {
    if (!file.endsWith(".ts")) continue;
    copy(path.join(ASSETS, "ui/core/storage", file), path.join(srcDir, "ui/core/storage", file), true);
  }
  // #1229：storage 子模块的流水出口（role-delta-log → MessageLogStore）也要跟着进来，
  // 否则所有走 storage 沙箱的测试在 require role-cache 时找不到 ../MessageLogStore
  copy(path.join(ASSETS, "ui/core/MessageLogStore.ts"), path.join(srcDir, "ui/core/MessageLogStore.ts"), true);
  // 额外入口：沙箱里还没有的，按原样复制一份（configs / types 已整份复制，不重复拷）
  extraEntries.forEach((rel) => {
    const target = path.join(srcDir, rel);
    if (fs.existsSync(target)) return;
    copy(path.join(ASSETS, rel), target);
  });

  const entries = [
    path.join(srcDir, "ui/core/StorageManager.ts"),
    // 快照落库入口（#655）：出厂数据来自 `server/data/config-sync.sql`，灌表走线上同一条
    // `apply*` 链 —— 不编它，`hydrateSnapshotTables()` 就只能拿到空表
    path.join(srcDir, "configs/apply-snapshot.ts"),
    ...extraEntries.map((rel) => path.join(srcDir, rel)),
  ];
  fs.writeFileSync(
    path.join(sandbox, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2019",
          module: "CommonJS",
          moduleResolution: "node",
          strict: false,
          skipLibCheck: true,
          esModuleInterop: true,
          experimentalDecorators: true,
          noEmitOnError: false,
          rootDir: srcDir,
          outDir,
          baseUrl: PROJECT_ROOT,
          // 类型仍用工程声明（只影响编译期），运行期走上面的垫片
          paths: { cc: [path.join(PROJECT_ROOT, "temp/declarations/cc.d.ts")] },
          types: [],
        },
        files: entries,
      },
      null,
      2,
    ),
  );

  const result = spawnSync(process.execPath, [tscPath, "-p", path.join(sandbox, "tsconfig.json")], { encoding: "utf8" });
  // 编译期报错不一定致命（stub 签名与真实模块可能有差异），但要把输出透出来，避免静默跑空
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  const moduleFile = path.join(outDir, "ui/core/StorageManager.js");
  if (!fs.existsSync(moduleFile)) {
    console.error(output);
    throw new Error(`StorageManager 编译失败（tsc 退出码 ${result.status}，且没有产物）`);
  }
  const errors = output.split("\n").filter((line) => /error TS\d+/.test(line));
  if (errors.length) {
    console.log(`  [note] 编译期有 ${errors.length} 条类型提示（stub 签名差异，不影响运行）：`);
    errors.slice(0, 5).forEach((line) => console.log(`         ${line}`));
  }

  const storageModule = require(moduleFile);
  const StorageManager = storageModule.default ?? storageModule;
  const Role = require(path.join(outDir, "entities/Role.js")).Role ?? require(path.join(outDir, "entities/Role.js")).default;
  // #603：装备 / 倍率 / 战力权重也是空运行时表（数据在服务端种子），与 prepare() 同一条路灌回来
  const { seedRuntimeTables, hydrateSnapshotTables } = require("./configs-sandbox.cjs");
  hydrateSnapshotTables(outDir);
  // #590：等级 / 称号 / 战魂 / 军衔是空运行时表，Role 构造就要读 levelMap —— 用真实种子当场灌
  const tables = seedRuntimeTables(outDir);
  // 垫片内存（测试用它直接核对 localStorage 里到底写了什么，而不是从业务接口倒推）
  const shim = require(path.join(sandbox, "node_modules/cc/index.js"));
  // 网络层替身（测试可断言「落盘是否安排了同步 / 清存档是否连带清会话」这类接线）
  const stubOf = (name) => {
    const mod = require(path.join(outDir, `stubs/${name}.js`));
    return mod.default ?? mod;
  };
  return {
    StorageManager,
    Role,
    outDir,
    shim,
    /** #590：种子灌好的运行时表（levelMap / titleLevels / soulLevels / rankLevels），断言用 */
    tables,
    RoleSync: stubOf("RoleSync"),
    Session: stubOf("Session"),
    /** 角色接口替身（记账 + handlers）：购买 / 用药 / 升级收权后客户端只发请求、以服务端结果为准 */
    RoleApi: stubOf("Api").RoleApi,
  };
}

/**
 * 给 `RoleApi.bagOp` 装一个**回声桩**（#556 之后五个背包动作都要走接口）
 *
 * 它只做一件真事：把客户端刚算好的那份排布原样收下再回给它 —— `tidy` / `move` 按
 * `cells` 重建网格、`discard` 清掉那一格、`equip` / `unequip` 回当前那份（本沙箱里
 * 不跑穿戴：那需要装备快照与属性重算，属于服务端的事）。
 *
 * **服务端的真语义不在这里**（守恒校验、等级门槛、旧装备回位）：那些由
 * `server/test/e2e-bag.cjs` 盯。这里只保证客户端那一半接得上、且失败时能还原。
 *
 * @param RoleApi 沙箱里的接口替身（`prepareStorage(...).RoleApi`）
 * @param StorageManager 沙箱里的真 StorageManager（用来取当前在线角色那份文档）
 */
function installBagOpEcho(RoleApi, StorageManager) {
  RoleApi.handlers.bagOp = (roleId, body) => {
    const role = StorageManager.findOnlineRole();
    const data = role ? JSON.parse(JSON.stringify(role)) : {};
    if (Array.isArray(data.bag)) {
      if (body.action === "discard") {
        const line = data.bag[body.row];
        if (line && body.col < line.length) line[body.col] = null;
      }
      if (Array.isArray(body.cells)) {
        const grid = data.bag.map((line) => line.map(() => null));
        body.cells.forEach((cell) => {
          const line = grid[cell.row];
          if (line && cell.col < line.length) line[cell.col] = { id: cell.id, count: cell.count };
        });
        data.bag = grid;
      }
    }
    return { data, revision: Number((role && role.revision) || 0) + 1, action: body.action, slot: body.slot ?? null };
  };
}

/**
 * 给 `RoleApi.warehouseOp` 装一个**回声桩**（#1410）
 *
 * 与 bagOp 的回声桩同一只做一件真事：`tidy` 按 `cells` 重建仓库网格；
 * `deposit` 把背包那一格挪进仓库第一空格、`withdraw` 反向 —— 都是客户端一眼能算的形状搬运，
 * 落点规则与真服务端一致（firstEmptyCell），但**守恒与 maxStack 校验不在这里**：
 * 那些由 `server/test/e2e-warehouse.cjs` 盯。
 *
 * @param RoleApi 沙箱里的接口替身（`prepareStorage(...).RoleApi`）
 * @param StorageManager 沙箱里的真 StorageManager（用来取当前在线角色那份文档）
 */
function installWarehouseOpEcho(RoleApi, StorageManager) {
  RoleApi.handlers.warehouseOp = (roleId, body) => {
    const role = StorageManager.findOnlineRole();
    const data = role ? JSON.parse(JSON.stringify(role)) : {};
    const firstEmpty = (grid) => {
      for (let row = 0; row < grid.length; row++) {
        for (let col = 0; col < grid[row].length; col++) {
          if (!grid[row][col]) return { row, col };
        }
      }
      return null;
    };
    if (body.action === "deposit" && Array.isArray(data.bag) && Array.isArray(data.warehouse)) {
      const cell = data.bag[body.row]?.[body.col];
      const target = firstEmpty(data.warehouse);
      if (cell && target) {
        data.warehouse[target.row][target.col] = cell;
        data.bag[body.row][body.col] = null;
      }
    }
    if (body.action === "withdraw" && Array.isArray(data.bag) && Array.isArray(data.warehouse)) {
      const cell = data.warehouse[body.row]?.[body.col];
      const target = firstEmpty(data.bag);
      if (cell && target) {
        data.bag[target.row][target.col] = cell;
        data.warehouse[body.row][body.col] = null;
      }
    }
    if (body.action === "tidy" && Array.isArray(data.warehouse) && Array.isArray(body.cells)) {
      const grid = data.warehouse.map((line) => line.map(() => null));
      body.cells.forEach((cell) => {
        const line = grid[cell.row];
        if (line && cell.col < line.length) line[cell.col] = { id: cell.id, count: cell.count };
      });
      data.warehouse = grid;
    }
    return { data, revision: Number((role && role.revision) || 0) + 1, action: body.action };
  };
}

module.exports = { prepareStorage, installBagOpEcho, installWarehouseOpEcho, STUB_IMPORTS, STUBS, CC_SHIM };
