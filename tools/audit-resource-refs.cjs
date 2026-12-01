/**
 * 资源引用守卫（resource-refs guard）
 *
 * ===========================================================================
 * 为什么必须有这个
 * ===========================================================================
 * 代码（configs / ui）里引用的每个 resources 路径，与磁盘上的实际素材是**两套真相**：
 * 路径写错、素材换版后目录改名 / 移位，运行时的表现全部是「静默空白」——
 * resources.load 的 err 只打一条 console.error，图集缺失更是设计上的静默回退
 * （AnimationHelper：图集优先、散帧兜底、都缺就空着）。没有任何编译错误会拦住它。
 *
 * 2026-10-26 换版 resources（Release 2026-10-25-1 整体替换本地目录）时，这个问题
 * 从「理论风险」变成「必查项」：素材包是外部产物，目录结构、帧名形态、图集有无
 * 都可能与上一版不同，而代码引用路径不会自己跟着变。排查一遍发现的差异要修，
 * 修完之后**靠这个审计守住**——下次再换素材包，`make audit` 直接把所有断链列出来。
 *
 * ===========================================================================
 * 检查什么
 * ===========================================================================
 *   1. 静态字面量引用：扫描 client/assets/{configs,ui,types,skills} 的 TS 源码，
 *      所有「一级目录是 resources 顶级目录」的字符串字面量（含 "logo" 特例），
 *      必须命中磁盘上的文件（任一常见扩展名，大小写不敏感）或目录。
 *   2. 展开型引用：路径由模板串在运行时拼接、字面量只在配置表里出现 id 的那几类
 *      （称号 titles.animation、光柱 lightSerials），从配置表展开成完整路径逐一核对。
 *   3. 图集 / 散帧结构对应（磁盘侧自检）：外观树（monster/clothes/weapons）的每个
 *      外观目录 <树>/out/<id> 里必须有至少 1 个 plist 图集；role/<n>、npc/npc_*、
 *      backgrounds/sfx_* 目录里必须有同名 plist（<name>/<name>.plist）；
 *      effect/border、effect/background 下每张 plist 必须有同名 png
 *      （#1595 起边框 / 背景没有客户端白名单，key 直接拼路径，成对性只能在磁盘侧守）。
 *      #542 起图集与散帧目录同路径（atlas 夹层已移除）；AnimationHelper 的口径是
 *      「图集优先、散帧兜底」，两者全缺 = 该外观整片空白。
 *   4. 服务端快照核对（管理端 / DB 数据层）：#655 起数据只在库里，#1520 起仓库里
 *      连投影都不存（导出走管理端「系统信息」页）。表里带资源路径的
 *      字段（titles.animation、fashions 的 icon/in_res/out_res、monster_presentation.out）
 *      必须同样命中磁盘——客户端 configs 被上面三层守住，这一层守库 / 管理端口径，
 *      资源换版时管理端数据不会悄悄断链。
 *   5. 管理端选择器目录：`admin/src` 里 `rootDir="<资源目录>"` 的每个字面量都必须在磁盘上
 *      存在（#1702 起）。素材按域重组时这里最先空掉——客户端字面量有第 1 层守，管理端
 *      没有任何编译期约束，坏掉的表现是「选择器一打开就是空的」，同样是静默失败。
 *
 * 不查什么：resources 里存在但代码没引用的素材（噪音大，增删素材不等于要改代码）；
 * DB 运行时数据（fashions 等表的存量行是 seed 的镜像 + 运营手改，快照一致则 seed 一致）。
 *
 * 用法：node tools/audit-resource-refs.cjs
 * 退出码：全部命中 = 0；任一断链 = 1（`make audit` 据此判定 FAIL）
 */

const fs = require("node:fs");
const path = require("node:path");

const { DatabaseSync } = require("node:sqlite");

/** #1518：快照文件已删，展开核对改读当前库；干净 clone 没库就跳过展开核对 */
function readDbRows() {
  const dbPath = path.join(ROOT, "server", "data", "olua.db");
  if (!fs.existsSync(dbPath)) return null;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = ["titles", "fashions", "monster_presentation", "equipment_appearance", "equipments", "items", "drugs", "level_scrolls"];
    const out = {};
    for (const table of tables) {
      out[table] = db.prepare(`SELECT * FROM "${table}"`).all();
    }
    return out;
  } finally {
    db.close();
  }
}

const ROOT = path.resolve(__dirname, "..");
const RES_ROOT = path.join(ROOT, "client", "assets", "resources");
/** 扫描引用的源码目录（TS 源码；场景 .scene/.fire 是引擎文件不扫） */
const SCAN_DIRS = ["client/assets/configs", "client/assets/ui", "client/assets/types", "client/assets/skills"];

/**
 * resources 不入库（唯一例外是 `font/global.ttf`，#1641），CI 干净 clone 里这个目录
 * **存在但没有素材树**。磁盘核对在本机跑才有意义，缺素材时整体跳过 —— 否则每条引用都会被
 * 判成「磁盘上没有」，成片假红。
 *
 * 判据必须是「素材树在不在」而不是「resources 目录在不在」：字体入库之后目录恒存在，
 * 只看 `existsSync(RES_ROOT)` 等于放行一个空壳，接着在 `readdirSync(resources/role)`
 * 上 ENOENT（#1658 CI 静态 job 就这么红的）。
 * 与 client-test 依赖本机素材是同一取舍：门禁以有素材的机器为准。
 */
const MATERIAL_ROOTS = ["role", "monster", "equipment", "effect"];
const missingMaterialRoots = MATERIAL_ROOTS.filter((dir) => !fs.existsSync(path.join(RES_ROOT, dir)));
if (missingMaterialRoots.length) {
  console.log(
    `client/assets/resources 缺素材树（${missingMaterialRoots.join(" / ")}，CI / 未拉取素材的环境）—— 资源引用核对需要磁盘素材，跳过`,
  );
  process.exit(0);
}

/** 常见资源扩展名（大小写不敏感比对；素材包里有 00000.PNG 这类大写扩展名） */
const EXTS = new Set(["png", "jpg", "jpeg", "plist", "ttf", "fnt", "tmx", "tsx", "json", "mp3", "wav", "prefab"]);

/** 通用扫描的跳过值：无斜杠（"stand" 这类普通字符串）、引擎类型、代码标识 */
function looksLikeResourcePath(value) {
  if (typeof value !== "string") return false;
  if (!value || value.includes("${")) return false; // 模板串走展开核对
  if (value.startsWith("/") || value.endsWith("/")) return false;
  if (/^(https?:|cc\.|node:)/.test(value)) return false;
  if (value === "logo") return true; // resources 根目录的散图特例
  return /^[\w-]+\/[\w\-/@.]+$/.test(value) && !value.includes("..");
}

//#region 磁盘索引

/**
 * 剥掉 TS 注释（// 与 /* *\/），只留代码与字符串字面量
 *
 * 不剥的话注释里的示例路径（types/status.ts 写过「如 "skill/1001"」）会被当成真实引用误报。
 * 状态机逐字符走：字符串字面量（' " `，含转义）原样保留——资源路径里不会出现 // 或 /*，
 * 反过来注释里出现引号（中文引号除外）也被字符串态吃掉，两不误伤。
 *
 * **换行照留**：块注释里的内容丢掉、`\n` 保留，报告里的「文件:行号」才对得上源码
 * （否则前面有一段块注释，行号就会往前漂几十行）。
 */
function stripComments(source) {
  let out = "";
  let state = "code"; // code | line | block | "'" | '"' | "`"
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === "code") {
      if (ch === "/" && next === "/") { state = "line"; i++; continue; }
      if (ch === "/" && next === "*") { state = "block"; i++; continue; }
      if (ch === "'" || ch === '"' || ch === "`") { state = ch; out += ch; continue; }
      out += ch;
      continue;
    }
    if (state === "line") { if (ch === "\n") { state = "code"; out += ch; } continue; }
    if (state === "block") {
      if (ch === "\n") out += ch; // 行号要对得上源码
      if (ch === "*" && next === "/") { state = "code"; i++; }
      continue;
    }
    // 字符串态：转义原样吞两字符；回到 code
    if (ch === "\\") { out += ch + (next ?? ""); i++; continue; }
    if (ch === state) state = "code";
    out += ch;
  }
  return out;
}

/** 相对 resources 根的全部文件（小写路径集合，供大小写不敏感比对） */
const diskFiles = new Set();
/** 相对 resources 根的全部目录 */
const diskDirs = new Set();

function indexDisk(dir, rel = "") {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      diskDirs.add(relPath);
      indexDisk(path.join(dir, entry.name), relPath);
    } else {
      diskFiles.add(relPath.toLowerCase());
    }
  }
}
indexDisk(RES_ROOT);

/** resources 顶级目录名（通用扫描用「一级目录在 resources 里存在」来圈定候选字面量） */
const resTopDirs = new Set([...diskDirs].filter((p) => !p.includes("/")));
resTopDirs.forEach((name) => {
  // 顶级散图（logo.png）的茎也要进集合：字面量 "logo" 不带斜杠
  if (!name.includes(".")) return;
});

function fileExists(rel) {
  if (diskFiles.has(`${rel.toLowerCase()}`)) return true;
  // 带扩展名的直接查；不带的挨个补扩展名
  if (path.extname(rel)) return diskFiles.has(rel.toLowerCase());
  for (const ext of EXTS) if (diskFiles.has(`${rel.toLowerCase()}.${ext}`)) return true;
  return false;
}

function dirExists(rel) {
  return diskDirs.has(rel);
}

/** 图集引用（@分页）的 plist 存在性；一般引用的文件/目录存在性 */
function resourceExists(rel) {
  return fileExists(rel) || dirExists(rel);
}

// #542 起图集目录与散帧目录同路径（atlas 夹层已移除），「散帧缺、图集在」的引用
// 就是同一个路径命中目录 —— 不再需要单独的图集路径映射。

//#endregion

//#region 1. 静态字面量引用

const failures = [];
let passed = 0;
const refs = new Map(); // 值 -> [来源文件:行号]

function collectFromSource(relative) {
  const full = path.join(ROOT, relative);
  const source = stripComments(fs.readFileSync(full, "utf8"));
  for (const match of [...source.matchAll(/["'`]([^"'`\n]+)["'`]/g)]) {
    const value = match[1];
    if (!looksLikeResourcePath(value)) continue;
    const top = value.split("/")[0];
    if (value !== "logo" && !resTopDirs.has(top)) continue;
    const line = source.slice(0, match.index).split("\n").length;
    if (!refs.has(value)) refs.set(value, []);
    refs.get(value).push(`${relative}:${line}`);
  }
}

for (const dir of SCAN_DIRS) {
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name.endsWith(".meta")) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts")) collectFromSource(path.relative(ROOT, full));
    }
  };
  walk(path.join(ROOT, dir));
}

for (const [value, sources] of refs) {
  if (resourceExists(value)) {
    passed += 1;
    continue;
  }
  failures.push(`引用断链：${value}（${sources.slice(0, 3).join(", ")}${sources.length > 3 ? " 等" : ""}）`);
}

//#endregion

//#region 2. 展开型引用（模板串的取值在数据表数值字段里）

/** 称号：外观路径唯一书写处 = `titles` 表的 `animation` 列（#590 起客户端 title.ts 不再有数据，
 *  #655 起连服务端种子也没有 —— 行在库里）→ `title/<编号>` 平铺图集 */
const dbRows = readDbRows();
const snapshotRows = dbRows
  ? {
      titles: dbRows.titles,
      fashions: dbRows.fashions,
      presentations: dbRows.monster_presentation,
      appearances: dbRows.equipment_appearance,
      equipments: dbRows.equipments,
      items: dbRows.items,
      drugs: dbRows.drugs,
      levelScrolls: dbRows.level_scrolls,
    }
  : null;
if (!snapshotRows) console.log("  · 没有本地数据库，跳过展开型资源核对（客户端静态扫描仍生效）");
const titleAtlas = (snapshotRows?.titles ?? []).map((row) => String(row.animation ?? "")).filter(Boolean);
if (snapshotRows && !titleAtlas.length) failures.push("展开核对：库里解析不出称号外观（titles.animation 全空？）");
for (const atlas of titleAtlas) {
  if (resourceExists(atlas)) passed += 1;
  else failures.push(`称号外观断链：${atlas}（titles.animation）`);
}

/** 光柱：light.ts 的 lightSerials → effect/light/light-<n>.plist */
const lightSource = stripComments(fs.readFileSync(path.join(ROOT, "client/assets/configs/light.ts"), "utf8"));
const lightSerials = [...lightSource.matchAll(/^\s*const lightSerials: number\[\] = \[([^\]]+)\]/gm)].flatMap((m) =>
  m[1].split(",").map((piece) => Number(piece.trim())).filter((n) => Number.isFinite(n)),
);
if (!lightSerials.length) failures.push("展开核对：light.ts 里解析不出光柱编号（写法变了？）");
for (const serial of lightSerials) {
  const plist = `effect/light/light-${serial}.plist`;
  if (fileExists(plist)) passed += 1;
  else failures.push(`光柱图集断链：${plist}（configs/light.ts serial=${serial}）`);
}

//#endregion

//#region 3. 图集 / 散帧结构对应（磁盘侧自检）

/**
 * 边框 / 详情背景图集：`effect/border/**`、`effect/background/**` 下每张 plist 必须有同名 png。
 *
 * #1595 起客户端没有 `borderSerials` / `detailBackgroundSerials` 白名单 —— key 直接拼
 * `effect/<家族>/<key>`，加素材不必改代码。于是这条只能反过来守磁盘：图集是 plist + png
 * 成对使用的，只打进一半时 AnimationHelper 的图集加载会失败，运行时同样是「光效 / 背景消失」。
 * 「库里配了某个 key、包里到底有没有」由 region 4 的 `APPEARANCE_COLUMN_DIRS` 段点名。
 */
let appearanceAtlasPairs = 0;
for (const family of ["effect/border", "effect/background"]) {
  for (const file of diskFiles) {
    if (!file.startsWith(`${family}/`) || !file.endsWith(".plist")) continue;
    appearanceAtlasPairs += 1;
    const png = `${file.slice(0, -".plist".length)}.png`;
    if (diskFiles.has(png)) passed += 1;
    else failures.push(`图集不完整：${file} 缺同名 png（${png}）`);
  }
}

/** 外观树：外观目录 <树>/out/<id> 必须有图集 plist（#542 起图集就在目录里）—— 图集缺 = 外观空白 */
const OUT_ROOTS = ["monster/out", "equipment/clothes/out", "equipment/weapons/out"];
for (const outRoot of OUT_ROOTS) {
  const abs = path.join(RES_ROOT, outRoot);
  if (!fs.existsSync(abs)) continue;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const outDir = `${outRoot}/${entry.name}`;
    // 图集 plist 在动作子目录里（<动作>/<动作>.plist），任意深度命中即算有图集
    const hasPlist = [...diskFiles].some((p) => p.startsWith(`${outDir.toLowerCase()}/`) && p.endsWith(".plist"));
    if (hasPlist) {
      passed += 1;
      continue;
    }
    // 目录里只有散帧（未打包）也算合法形态（AnimationHelper 会兜底切割）；全空才算断链
    const hasLoose = fs.readdirSync(path.join(RES_ROOT, outDir)).some((name) => EXTS.has(path.extname(name).toLowerCase().slice(1)));
    if (!hasLoose) failures.push(`外观树断链：${outDir} 既无图集 plist 也无散帧`);
  }
}

/** role 本体：role/<性别>（boy / girl）目录里必须有图集 plist 或散帧 */
for (const entry of fs.readdirSync(path.join(RES_ROOT, "role"), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  // 图集 plist 在动作子目录里（<动作>/<动作>.plist），任意深度命中即算有图集
  const hasPlist = [...diskFiles].some((p) => p.startsWith(`role/${entry.name.toLowerCase()}/`) && p.endsWith(".plist"));
  const hasLoose = fs.readdirSync(path.join(RES_ROOT, "role", entry.name)).some((name) => EXTS.has(path.extname(name).toLowerCase().slice(1)));
  if (hasPlist || hasLoose) passed += 1;
  else failures.push(`role 本体断链：role/${entry.name} 既无图集也无散帧`);
}

/**
 * 单循环图集（npc / 详情背景）：平铺的 `<name>.plist` 必须配一张同名 `.png`。
 * 这两类素材在本轮整理里都从「目录 + 内部同名图集」拉平成平铺图集了，
 * 所以判据从「目录里有东西」改成「plist 有贴图」——只认结构，不认目录。
 */
for (const tree of ["npc", "effect/background"]) {
  const root = path.join(RES_ROOT, tree);
  if (!fs.existsSync(root)) continue;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".plist")) continue;
    const base = entry.name.slice(0, -".plist".length);
    if (fileExists(`${tree}/${base}.png`)) passed += 1;
    else failures.push(`单循环图集断链：${tree}/${base}.plist 没有同名 png`);
  }
}

//#endregion

//#region 4. 服务端快照核对（管理端 / DB 数据层的资源路径）

// 管理端与 DB 的数据链路：#655 起 data 只在库里；#1704 起 config-sync.sql 作为协作基线入库，
// 但它只是给人导入的文本，运行期读的仍然是库（下面这层照样核对库里的行）。
// 表里带资源路径的字段必须与磁盘素材一致，否则资源换版时管理端数据会悄悄断链
// （客户端 configs 已被上面 1~3 层守住，这一层守服务端 / 库的口径）。

for (const row of snapshotRows?.fashions ?? []) {
  for (const field of ["icon", "in_res", "out_res"]) {
    const value = String(row[field] ?? "");
    if (!value) continue;
    if (resourceExists(value)) {
      passed += 1;
    } else {
      failures.push(`库内时装断链：fashions.${row.id}.${field} = ${value}（管理端时装页会引用）`);
    }
  }
}

// 装备 / 材料 / 药品的图标（#777）：三张表都是「一行一个 icon 路径」，运营在管理端能改。
// **空 icon 不算断链** —— 白纸装备（新建时选了「空白」模板）本来就没有外观，客户端照实空着。
for (const table of ["equipments", "items", "drugs", "levelScrolls"]) {
  for (const row of snapshotRows?.[table] ?? []) {
    const icon = String(row.icon ?? "");
    if (!icon) continue;
    if (resourceExists(icon)) {
      passed += 1;
    } else {
      failures.push(`库内图标断链：${table}.${row.id}.icon = ${icon}（装备格 / 材料格 / 药品格会空着）`);
    }
  }
}

// 怪物资源表现（icon / out / 几何）在 `monster_presentation` 表：
// 每行的 out 直接内嵌 key（`monster/out/<id>`），从它取 key 逐一核对磁盘。
// 表里有行但一条 out 都解析不出来 = 数据不全，必须报红而不是静默跳过。
const monsterRows = snapshotRows?.presentations ?? [];
if (snapshotRows && monsterRows.length === 0) {
  failures.push("库里 monster_presentation 一行都没有（怪物外观无从核对）");
}
for (const row of monsterRows) {
  const out = String(row.out ?? "");
  if (!out) continue;
  // 怪物外观：monster/out/<key> 目录里的图集 plist（#542 起图集就在目录里，
  // plist 在动作子目录中，任意深度命中即算有图集）或散帧
  if (dirExists(out)) {
    const prefix = `${out.toLowerCase()}/`;
    const hasPlist = [...diskFiles].some((p) => p.startsWith(prefix) && p.endsWith(".plist"));
    const hasLoose = [...diskFiles].some((p) => p.startsWith(prefix) && EXTS.has(path.extname(p).slice(1)));
    if (hasLoose || hasPlist) {
      passed += 1;
      continue;
    }
  }
  failures.push(`怪物表现断链：${out}（monster_presentation.id=${row.id}，客户端按 out 拼外观路径）`);
}

/**
 * 装备外观映射的 key（`border-30123` / `bg-16000`）必须在资源包里真有对应图集。
 *
 * 这一层是最容易漏的：key 存在 JSON 列里，格式校验只卡「长得像 border-数字」，
 * 不卡「资源包里有没有」—— 运营在管理端填一个资源包没打的编号，客户端表现为
 * 「整个边框/背景消失」，而库里一切正常。所以拿快照里的每个 key 去磁盘点名。
 */
const APPEARANCE_COLUMN_DIRS = {
  borders: "effect/border",
  border_items: "effect/border",
  custom_borders: "effect/border",
  backgrounds: "effect/background",
  background_items: "effect/background",
  custom_backgrounds: "effect/background",
};
let appearanceKeys = 0;
for (const row of snapshotRows?.appearances ?? []) {
  for (const [column, dir] of Object.entries(APPEARANCE_COLUMN_DIRS)) {
    const raw = row[column];
    if (typeof raw !== "string" || !raw) continue;
    let items;
    try {
      items = JSON.parse(raw);
    } catch {
      failures.push(`装备外观：${column} 不是合法 JSON（快照被手改过？）`);
      continue;
    }
    for (const item of Array.isArray(items) ? items : []) {
      const key = typeof item?.key === "string" ? item.key : "";
      if (!key) continue;
      appearanceKeys += 1;
      if (fileExists(`${dir}/${key}.plist`)) passed += 1;
      else failures.push(`装备外观 key 断链：${column} 里的 ${key}（${dir}/${key}.plist 不存在）`);
    }
  }
}
if (snapshotRows && appearanceKeys === 0) failures.push("装备外观：库里一条 key 都没解析出来（equipment_appearance 全空？）");

//#endregion

//#region 5. 管理端选择器目录（`rootDir`）

/**
 * `admin/src` 里 `rootDir="<资源目录>"` 的每个字面量都必须指向磁盘上存在的目录
 *
 * 素材按域重组时（`skill/icon/` → `skill/`，#1702）这里最先空掉：客户端字面量有第 1 层守，
 * 管理端没有任何编译期约束，坏掉的表现是「选择器一打开就是这个目录下没有图片」——
 * 和客户端断链同一类静默失败，所以并进这份审计。
 *
 * 只扫 `rootDir`，不扫 `placeholder`：占位符是给人看的示例（`item/2010210` 这类），
 * 素材没放齐时不该让它把审计刷红。
 */
const ADMIN_SRC = path.join(ROOT, "admin", "src");
const adminRootDirs = new Map(); // 值 → [文件:行]

function collectAdminRootDirs(relative) {
  const source = stripComments(fs.readFileSync(path.join(ROOT, relative), "utf8"));
  for (const match of [...source.matchAll(/rootDir="([^"]*)"/g)]) {
    const value = match[1].replace(/\/+$/, "");
    if (!value || value.includes("${")) continue;
    const line = source.slice(0, match.index).split("\n").length;
    if (!adminRootDirs.has(value)) adminRootDirs.set(value, []);
    adminRootDirs.get(value).push(`${relative}:${line}`);
  }
}

(function walkAdmin(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkAdmin(full);
    else if (/\.tsx?$/.test(entry.name)) collectAdminRootDirs(path.relative(ROOT, full));
  }
})(ADMIN_SRC);

for (const [value, sources] of adminRootDirs) {
  if (dirExists(value)) {
    passed += 1;
    continue;
  }
  failures.push(
    `管理端选择器目录不存在：rootDir="${value}"（${sources.slice(0, 3).join(", ")}${sources.length > 3 ? " 等" : ""}）—— 打开就是「这个目录下没有图片」`,
  );
}

//#endregion

//#region 汇总

console.log(
  `扫描 ${SCAN_DIRS.length} 个源码目录：静态引用 ${refs.size} · 称号 ${titleAtlas.length} · 光柱 ${lightSerials.length} · 边框/背景图集 ${appearanceAtlasPairs} · 装备外观 key ${appearanceKeys} · 管理端 rootDir ${adminRootDirs.size}，加磁盘结构核对共 ${passed} 处命中`,
);

if (failures.length === 0) {
  console.log(`\n✔ 资源引用与磁盘素材一致（核对 ${passed} 处）`);
  process.exit(0);
}

console.log(`\n✗ 资源引用有 ${failures.length} 处断链：\n`);
failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
console.log("\n  处理方向：路径写错改代码；素材缺补素材包；确属未打包外观参照既有条目把 out 置空。");
process.exit(1);
