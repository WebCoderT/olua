#!/usr/bin/env node
/**
 * 右键菜单行数几何 prefab 化的逻辑守点（#2265）
 *
 * 守三件事：
 * 1. ContextMenuBody 只写动态数据（文案 / active / MenuRow.setRow），零静态几何；
 * 2. ContextMenu 夹屏高度按可见行数从 configs 现算，不等 Layout 下一帧的 root 尺寸；
 * 3. prefab 自己负责收拢：底板 mounted Layout（VERTICAL + CONTAINER）+ 根 Layout，
 *    10 行骨架 / 标题容器 / 提示间隔全挂到底板，生成器二次运行逐字节幂等、0 dangling。
 *
 * 反证：把 TS 里写回 setContentSize / setPosition 必须判红，避免守点假绿。
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 基于剥注释后的源码，避免历史说明里的旧写法误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

function bodyOf(source, signature) {
  const at = source.indexOf(signature);
  if (at < 0) return "";
  const open = source.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}" && --depth === 0) return source.slice(open, i + 1);
  }
  return "";
}

try {
  const body = code(read("assets/ui/components/dialogs/ContextMenuBody.ts"));
  const menu = code(read("assets/ui/components/dialogs/ContextMenu.ts"));
  const cfg = read("assets/configs/context-menu.ts");
  const prefab = JSON.parse(read("assets/ui/prefabs/dialogs/ContextMenuDialog.prefab"));
  const generator = code(read("tools/gen-context-menu-static-layout.cjs"));

  // 1. Body 零几何 / 零样式：relayout 删除，UITransform 不再 import
  const staticWrite = /setContentSize\(|setAnchorPoint\(|setPosition\(|fontSize\s*=|\.color\s*=|addComponent\(|UITransform|relayout\(/;
  check(!staticWrite.test(body), "ContextMenuBody 无静态几何 / 字号 / 颜色 / 组件写入");
  const apply = bodyOf(body, "public apply(");
  check(!!apply, "apply 函数体存在");
  check(!!apply && /\.string\s*=/.test(apply) && /\.active\s*=/.test(apply) && /setRow\(/.test(apply), "apply 只写文案 / active / MenuRow 文案");
  check(!!apply && !/(setContentSize|setPosition|setAnchor|fontSize|\.color\s*=|addComponent|contextMenuHeight)/.test(apply), "apply 不碰几何 / 字号 / 颜色");
  check(/public static mount\(/.test(body) && /body\.apply\(title, count, items\)/.test(body), "mount 仍实例化 prefab 并写数据");

  // 2. 夹屏高度按行数现算（Layout 下一帧才收拢 root，摆位不能读旧尺寸）
  check(/contextMenuHeight\(this\.visibleItems\.length\)/.test(menu), "placeByAnchor 按可见行数算高度");
  check(!/contentSize\.height\s*\?\?/.test(menu), "夹屏不再读实例当前高度");

  // 3. 内容驱动高度：2 行必须明显矮于 10 行（数值与生成器共用 configs）
  const num = (key) => Number(cfg.match(new RegExp(`\\b${key}:\\s*(\\d+)`))?.[1]);
  const g = {
    padY: num("padY"), headHeight: num("headHeight"), rowHeight: num("rowHeight"),
    helpHeight: num("helpHeight"), helpGap: num("helpGap"),
  };
  const height = (n) => g.padY * 2 + g.headHeight + n * g.rowHeight + (n > 0 ? g.helpGap : 0) + g.helpHeight;
  check(height(2) < height(10), `2 行菜单高度 ${height(2)} < 10 行 ${height(10)}（不留空白）`);
  check(!/setContentSize\(|setPosition\(/.test(generator.replace(/vec3\(|size\(/g, "")), "生成器只烘 prefab，运行时无 TS 补几何");

  // 4. prefab 结构：两枚 CONTAINER Layout / 10 行骨架 / 头容器与间隔挂底板
  const byName = (name) => prefab.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
  const rootIdx = prefab.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  const panel = byName("ctx_panel");
  const head = byName("ctx_head");
  const gap = byName("ctx_help_gap");
  const rows = Array.from({ length: 10 }, (_, i) => byName(`ctx_row_${i + 1}`));
  const title = byName("ctx_title");
  const count = byName("ctx_count");
  const help = byName("ctx_help");
  check([rootIdx, panel, head, gap, title, count, help, ...rows].every((i) => i >= 0), "prefab 骨架齐全（根 / 底板 / 头 / 10 行 / 间隔 / 提示）");

  const comps = (id) => (prefab[id]?._components ?? []).map((r) => prefab[r.__id__]);
  const rootLayout = comps(rootIdx).find((c) => c?._name === "ctx_root_layout");
  check(!!rootLayout && rootLayout._layoutType === 2 && rootLayout._resizeMode === 1 && rootLayout._verticalDirection === 1,
    "根节点 Layout = VERTICAL / CONTAINER / TOP_TO_BOTTOM");
  const panelInstId = prefab[panel]?._prefab && prefab[prefab[panel]._prefab.__id__]?.instance?.__id__;
  const panelInst = panelInstId != null ? prefab[panelInstId] : null;
  const mounted = (panelInst?.mountedComponents ?? []).flatMap((r) => prefab[r.__id__]?.components ?? []).map((r) => prefab[r.__id__]);
  const panelLayout = mounted.find((c) => c?._name === "ctx_panel_layout");
  check(!!panelLayout && panelLayout._layoutType === 2 && panelLayout._resizeMode === 1 && panelLayout._verticalDirection === 1,
    "底板 mounted Layout = VERTICAL / CONTAINER / TOP_TO_BOTTOM");
  check(!!panelLayout && panelLayout._paddingTop === g.padY && panelLayout._paddingBottom === g.padY && panelLayout._spacingY === 0,
    "底板上下 padding 取 configs.padY，行间零空隙");
  const mountedChildren = (panelInst?.mountedChildren ?? []).flatMap((r) => prefab[r.__id__]?.nodes ?? []).map((r) => r.__id__);
  check([head, ...rows, gap, help].every((id) => mountedChildren.includes(id)), "头 / 10 行 / 间隔 / 提示都挂底板 mountedChildren");
  check(prefab[title]?._parent?.__id__ === head && prefab[count]?._parent?.__id__ === head, "标题与数量同在头容器，数量不占纵向一行");
  check(rows.every((id) => prefab[id]?._parent?.__id__ === panel), "10 行骨架都以底板为父");
  const bodyComp = prefab.find((o) => o && o.node && o.node.__id__ === rootIdx && Array.isArray(o.itemNodes));
  check(!!bodyComp && bodyComp.itemNodes.length === 10 && bodyComp.itemNodes.every((r) => rows.includes(r.__id__)),
    "Body.itemNodes 仍指向 10 枚 MenuRow 实例");

  // 5. 序列化 0 dangling
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < prefab.length;
  let dangling = 0;
  prefab.forEach((o) => {
    if (!o) return;
    for (const k of Object.keys(o)) {
      if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !valid(o[k])) dangling += 1;
    }
    for (const k of ["_children", "_components", "mountedChildren", "mountedComponents"]) {
      (o[k] ?? []).forEach((r) => { if (!valid(r)) dangling += 1; });
    }
  });
  check(dangling === 0, "prefab 0 dangling 引用");

  // 6. 生成器幂等：临时副本连跑两次，逐字节一致（不碰仓库文件）
  const { run } = require("./gen-context-menu-static-layout.cjs");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-menu-2265-"));
  const copy = path.join(tmp, "ContextMenuDialog.prefab");
  try {
    fs.copyFileSync(path.join(ROOT, "assets/ui/prefabs/dialogs/ContextMenuDialog.prefab"), copy);
    run(copy);
    const first = fs.readFileSync(copy);
    run(copy);
    check(Buffer.compare(first, fs.readFileSync(copy)) === 0, "生成器二次运行逐字节幂等");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // 7. 反证：旧写法必须判红
  const fake = body.replace("public apply(", "public apply(").replace("this.title.string = title;", "this.title.node.setContentSize(176, 404);");
  check(staticWrite.test(fake), "反证：TS 写回 setContentSize 会被守点抓住");

  if (failures === 0) {
    console.log("PASS：右键菜单几何 prefab 化守点（Body 零几何 / 按行数摆位 / Layout CONTAINER / 0 dangling / 幂等）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
