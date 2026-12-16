/**
 * 配置快照里的地图种子（#1788）
 *
 * 为什么生成器要读服务端数据：`MapTeleportDialog.prefab` 要在**编辑器里**就能看到真实的
 * 传送弹窗（哪些分组、哪些图、什么等级）。prefab 是静态资产，没法在打开时去问服务端，
 * 所以得有一份「当前库里有什么」的快照 —— `server/data/config-sync.sql` 正是这份快照
 * （`audit-config-snapshot` 守点保证它与库同源）。
 *
 * 运营改完库 → `config-export` 重导快照。格数变化由 `MapTeleportGrid` 按 prefab 样板格
 * 运行时克隆补齐，不再需要手工把每张新地图烘进 `MapTeleportDialog.prefab`。
 *
 * 只取 `maps` 的四列：`map_id` / `label` / `level` / `type` —— 其余列（图层 JSON、像素尺寸、
 * 复活点…）与这个弹窗无关。
 */
const fs = require("fs");
const path = require("path");

/** 缺省快照路径（相对 `client/tools/lib/`：repo/server/data/config-sync.sql） */
const DEFAULT_SQL = path.resolve(__dirname, "../../../server/data/config-sync.sql");

/**
 * 传送弹窗的分组顺序与文案
 *
 * **唯一来源是服务端** `server/src/common/constants/map-config.ts` 的 `MAP_TYPE_GROUPS`
 * （= `MAP_TYPE_VALUES` 的顺序 × `MAP_TYPE_LABELS`）。生成器是 CJS，不能直接 import 那份 TS，
 * 所以在这里镜像一份；守点 `client/tools/test-shell-dialog-prefabs.cjs` 会读服务端源码
 * 比对，改了服务端常量而没改这里会红。
 */
const MAP_GROUPS = [
  { type: "0", label: "安全地图" },
  { type: "1", label: "野外地图" },
  { type: "2", label: "Boss地图" },
];

/** 数字字面量（未加引号的 token 才转数字；`'00000'` 必须保持字符串） */
function coerce(raw, quoted) {
  // 导出脚本在逗号后留了排版空格（`'00000', '青溪村'`），值本身不带首尾空格 —— 一律 trim
  const trimmed = raw.trim();
  if (quoted) return trimmed;
  if (trimmed === "" || /^null$/i.test(trimmed)) return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

/**
 * 从某个 `VALUES (` 之后解析一个元组
 *
 * SQL 字符串用 `''` 转义，JSON 列里可能含逗号 / 括号 / 单引号 —— 所以不能按 `,` 拆，
 * 得逐字符扫（引号内不认分隔符、括号内不认顶层分隔符）。
 *
 * @param text 整份 SQL
 * @param start 第一个值的位置（`VALUES (` 的右括号之后）
 */
function parseTuple(text, start) {
  const values = [];
  let current = "";
  let quoted = false;
  let tokenQuoted = false;
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === "'") {
        if (text[i + 1] === "'") {
          current += "'";
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'") {
      quoted = true;
      tokenQuoted = true;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ")") {
      if (depth === 0) {
        values.push(coerce(current, tokenQuoted));
        return { values, end: i + 1 };
      }
      depth -= 1;
      current += ch;
      continue;
    }
    if (ch === "," && depth === 0) {
      values.push(coerce(current, tokenQuoted));
      current = "";
      tokenQuoted = false;
      continue;
    }
    current += ch;
  }
  throw new Error("config-sync.sql: 元组没闭合（快照文件被截断了？）");
}

/**
 * 读快照里的全部地图
 *
 * @param sqlPath 可选，缺省 `server/data/config-sync.sql`
 * @returns 按 `map_id` 升序的 `{ id, label, level, type }[]`
 */
function readMapSeeds(sqlPath = DEFAULT_SQL) {
  const text = fs.readFileSync(sqlPath, "utf8");
  const re = /INSERT INTO "maps" \(([^)]*)\) VALUES \(/g;
  const rows = [];
  let match;
  while ((match = re.exec(text))) {
    const cols = match[1].split(",").map((name) => name.trim().replace(/^"|"$/g, ""));
    const { values } = parseTuple(text, re.lastIndex);
    const at = (name) => {
      const index = cols.indexOf(name);
      return index < 0 ? undefined : values[index];
    };
    rows.push({
      id: String(at("map_id") ?? ""),
      label: String(at("label") ?? ""),
      level: Number(at("level") ?? 0),
      // 类型码在库里是 TEXT（'0' / '1' / '2'），保持字符串
      type: String(at("type") ?? ""),
    });
  }
  if (!rows.length) {
    throw new Error(`${sqlPath} 里没有 maps 的 INSERT —— 快照格式变了？（生成器需要它铺真实内容）`);
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * 按分组切好、且只保留有图的分组
 *
 * @param seeds `readMapSeeds()` 的结果
 */
function readMapGroups(seeds = readMapSeeds()) {
  return MAP_GROUPS.map((group) => ({
    ...group,
    maps: seeds.filter((row) => row.type === group.type),
  }));
}

module.exports = { MAP_GROUPS, readMapSeeds, readMapGroups, parseTuple, DEFAULT_SQL };
