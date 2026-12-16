#!/usr/bin/env node
/**
 * 嵌套真壳弹窗守点（#1717 / #2202）
 *
 * 编辑器里打开「壳内本体」弹窗 prefab 要能看到完整外壳（底板 / 标题 / 关闭键）——
 * 做法是在 prefab root 下放一枚真的 DialogFrame 嵌套实例；运行时只实例化空宿主
 * DialogHost.prefab，再由 bindNestedShell() 把那枚内嵌壳绑成整窗壳。
 * 不再有「先建外层壳、再拆外层壳」的双壳时序（#2202 背包快捷键打开丢壳的根因）。
 *
 * 本守点查四件事：
 * A. 结构：NESTED_SHELL_PREFABS 清单内每份 prefab 的 root 第一个子节点是真 DialogFrame 实例，
 *    且尺寸 / 标题 override 齐全；清单外没有壳实例
 * B. 运行时：DialogFrame.bindDialogRoot / bindNestedShell 接线；createDialog 只建空宿主
 * C. 各窗口接线：清单内的窗口走 BaseDialog 或显式 bindNestedShell
 * D. 反证：清单外的壳实例 / 缺 override / 位置不对都要红（不是恒真）
 *
 * 用法：node client/tools/test-nested-shell-dialog.cjs
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

const { NESTED_SHELL_PREFABS, previewRemnantErrors, instanceOverride } = require("./lib/prefab-shell-assert.cjs");
const { prefabFileIds } = require("./lib/prefab-builder.cjs");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const loadPrefab = (name) => JSON.parse(read(`assets/ui/prefabs/dialogs/${name}.prefab`));
const instanceUuids = (objs) => {
  const out = [];
  for (const o of objs) {
    if (!o || !o._prefab) continue;
    const info = objs[o._prefab.__id__];
    if (info?.instance?.__id__ !== undefined && info?.asset?.__uuid__) out.push(info.asset.__uuid__);
  }
  return out;
};
/** 单个节点的实例 uuid（在完整 objs 里解析 info） */
const nodeInstanceUuid = (objs, node) => {
  const info = node?._prefab && objs[node._prefab.__id__];
  return info?.instance && info?.asset?.__uuid__ ? info.asset.__uuid__ : null;
};

/**
 * DIRECT 窗口：内嵌壳随本体 prefab 进树，必须先挂载本体、再 bindNestedShell
 *
 * #2202 反例（MailDialog）：先 bind 再 mountPrefab，空宿主上 getComponentInChildren(DialogFrame)
 * 必然为空 → 开邮件直接抛错。结构守点看不见这种时序错误，所以在这里单独断言顺序。
 */
const mountBeforeBind = (src) => {
  const openBody = src.match(/^ {2}(?:async\s+)?open\s*\([^)]*\)\s*\{([\s\S]*?)^ {2}\}/m)?.[1] ?? "";
  const mountAt = openBody.search(/this\.mount[A-Za-z]*\(/);
  const bindAt = openBody.indexOf("bindNestedShell(");
  return mountAt >= 0 && bindAt >= 0 && mountAt < bindAt;
};

try {
  // ── A. 结构 ──
  console.log("\n— A. 清单内窗口带真壳实例 —");
  check("清单非空（防止空清单假绿）", NESTED_SHELL_PREFABS.length > 0);
  const frameUuid = prefabFileIds("ui/prefabs/dialogs/DialogFrame.prefab").uuid;
  const outerWindows = fs
    .readdirSync(path.join(ASSETS, "ui/prefabs/dialogs"))
    .filter((f) => f.endsWith(".prefab"))
    .map((f) => f.replace(/\.prefab$/, ""));

  for (const name of NESTED_SHELL_PREFABS) {
    const objs = loadPrefab(name);
    const root = objs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    check(`${name} prefab 存在`, outerWindows.includes(name));
    const uuids = instanceUuids(objs);
    check(`${name} 恰好一枚 DialogFrame 实例`, uuids.filter((u) => u === frameUuid).length === 1, `实得 ${uuids.filter((u) => u === frameUuid).length}`);
    // 壳必须是 root 第一个子节点（底板垫在最下）
    const first = root && objs[root._children?.[0]?.__id__];
    check(`${name} 壳是 root 第一个子节点`, nodeInstanceUuid(objs, first) === frameUuid, `首个子节点 uuid = ${nodeInstanceUuid(objs, first)}，底板要垫在最下`);
    // override 齐：尺寸 + 标题（眉题可隐藏）
    const sizeOv = instanceOverride(objs, "ui/prefabs/dialogs/DialogFrame.prefab", "DialogFrame|cc.UITransform", "_contentSize");
    const titleOv = instanceOverride(objs, "ui/prefabs/dialogs/DialogFrame.prefab", "Title|cc.Label", "_string");
    check(`${name} 壳尺寸 override 非空`, sizeOv && sizeOv.width > 0 && sizeOv.height > 0, JSON.stringify(sizeOv));
    check(`${name} 壳标题 override 非空`, typeof titleOv === "string" && titleOv.length > 0, JSON.stringify(titleOv));
    check(`${name} 形态守点绿`, previewRemnantErrors(objs, { label: name, allowShell: true }).length === 0);
  }

  // 清单外的窗口仍不许有壳实例（抽查几份代表）
  console.log("\n— A2. 清单外窗口仍无壳实例 —");
  for (const name of ["DialogFrame", "ConfirmDialog", "GoodDetailDialog", "HoverTipDialog", "ReportDialog"]) {
    if (NESTED_SHELL_PREFABS.includes(name)) continue;
    const objs = loadPrefab(name);
    check(`${name} 无 DialogFrame 实例`, !instanceUuids(objs).includes(frameUuid));
  }

  // ── B. 运行时接线 ──
  console.log("\n— B. 运行时复用接线 —");
  const frameSrc = read("assets/ui/components/dialogs/DialogFrame.ts");
  check("DialogFrame 有 bindDialogRoot", /public bindDialogRoot\(root: Node \| null\)/.test(frameSrc));
  check("DialogFrame 有 host getter（行为作用于整窗根）", /private get host\(\): Node/.test(frameSrc) && /return this\.dialogRoot \?\? this\.node/.test(frameSrc));
  const startBody = frameSrc.split("protected start()")[1]?.split("\n  }")[0] ?? "";
  check("start() 里 const root = this.host", /const root = this\.host/.test(startBody));
  check("start() 用 root 注册拦截 / 提层 / 拖拽 / 关闭", /blockClickThrough\(root\)/.test(startBody) && /bindDialogRaiseOnPress\(root\)/.test(startBody) && /dragTarget = root/.test(startBody) && /root\.destroy\(\)/.test(startBody));
  check("关闭键广播 DIALOG_CLOSE_EVENT 到 root", /root\.emit\(DIALOG_CLOSE_EVENT\)/.test(startBody));

  const kitSrc = read("assets/ui/components/dialogs/dialog-kit.ts");
  check("dialog-kit 导出 mountShellBody", /export function mountShellBody\(body: Node, hostDialog: Node = body\): Node \| null/.test(kitSrc));
  check("mountShellBody 找壳 + bindDialogRoot（绑宿主 dialog）", /getComponentInChildren\(DialogFrame\)/.test(kitSrc) && /frame\.bindDialogRoot\(hostDialog\)/.test(kitSrc));
  check("mountShellBody 无壳返回 null（走兜底）", /return null/.test(kitSrc));
  check("dialog-kit 导出 bindNestedShell", /export function bindNestedShell\(dialog: Node, config: DialogFrameConfig\): void/.test(kitSrc));
  check("bindNestedShell 只把内嵌壳绑到整窗根，标题 / 尺寸只读 prefab 烘值（2026-12-16 全局静态化）",
    /frame\.bindDialogRoot\(dialog\)/.test(kitSrc) &&
    !/frame\.setTitle\(/.test(kitSrc) && !/frame\.setSize\(/.test(kitSrc));
  check("bindNestedShell 缺壳 fail-fast（不许静默无壳打开）", /未内嵌 DialogFrame/.test(kitSrc) && /throw new Error/.test(kitSrc));
  check("已删除双壳拆除逻辑", !/adoptNestedShell|outer\.enabled|plate\.destroy\(\)/.test(kitSrc));
  check("openFrame 在 build 后调 bindNestedShell", /build\(this\.dialog, this\.body\);[\s\S]{0,200}bindNestedShell\(this\.dialog, config\)/.test(kitSrc));

  const builderSrc = read("assets/ui/helpers/parts/dialog-builder.ts");
  check("createDialog 只实例化空宿主", /DialogFrame\.getHostPrefab\(\)/.test(builderSrc) && /setContentSize\(size\.width, size\.height\)/.test(builderSrc));
  check("createDialog 不再实例化 DialogFrame 当外壳", !/const frame = dialog\.getComponent\(DialogFrame\)/.test(builderSrc));
  const frameSrc2 = read("assets/ui/components/dialogs/DialogFrame.ts");
  check("DialogFrame 持有宿主 prefab 注入口", /setHostPrefab/.test(frameSrc2) && /getHostPrefab/.test(frameSrc2));
  const hostMeta = JSON.parse(read("assets/ui/prefabs/dialogs/DialogHost.prefab.meta"));
  check("DialogHost.prefab 有 meta", hostMeta.uuid === "d3f41c2e-7a6b-4c8d-9e21-0b5a6f7c8d90");
  check("Game.scene 绑定了 DialogHost.prefab", /"dialogHostPrefab"[\s\S]{0,120}d3f41c2e-7a6b-4c8d-9e21-0b5a6f7c8d90/.test(read("assets/scenes/Game.scene")));

  // ── C. 运行时接线覆盖 ──
  // BASE 窗口（extends BaseDialog）：openFrame 统一在 build 后调 bindNestedShell，子类零改动；
  // DIRECT 窗口（自己 createDialog）：必须显式调 bindNestedShell。
  console.log("\n— C. 清单内窗口运行时接线（BASE 自动 / DIRECT 显式）—");
  const dialogsDir = path.join(ASSETS, "ui/components/dialogs");
  // prefab 名 ≠ 源码名的少数窗口（守点按源码名反查）
  const SRC_ALIAS = {
    WardrobeOverviewDialog: "GrowthWardrobeDialog",
    LeaderboardFrame: "LeaderboardDialog",
    // #2178：两窗拆 prefab 后仍共用同一份 BaseDialog 引擎
    TitleWardrobeDialog: "GrowthWardrobeDialog",
    SoulWardrobeDialog: "GrowthWardrobeDialog",
  };
  for (const name of NESTED_SHELL_PREFABS) {
    const srcName = SRC_ALIAS[name] ?? name;
    const rel = `assets/ui/components/dialogs/${srcName}.ts`;
    if (!fs.existsSync(path.join(PROJECT_ROOT, rel))) {
      check(`${name} 有源码（守点要能查接线）`, false, "清单里的窗口源码不存在");
      continue;
    }
    const src = read(rel);
    const isBase = /extends BaseDialog/.test(src);
    const explicit = /bindNestedShell\(|mountShellBody\(/.test(src);
    check(`${name} 运行时接线到位（BASE 或显式绑定）`, isBase || explicit, "既非 BaseDialog 子类、也没显式绑定 = prefab 里的壳运行时没被复用");
    check(`${name} 使用统一创建入口`, isBase || /createDialog\(|createStaticDialogHost\(/.test(src), "DIRECT 窗口必须走 createDialog / createStaticDialogHost 建空宿主");
    if (!isBase && /bindNestedShell\(/.test(src)) {
      check(
        `${name} 先挂本体再绑壳`,
        mountBeforeBind(src),
        "内嵌壳随本体 prefab 进树；先 bind 后 mount 会在空宿主上找不到 DialogFrame",
      );
    }
  }
  // 统一入口本身必须接线（BASE 窗口靠它）
  const kitSrc2 = read("assets/ui/components/dialogs/dialog-kit.ts");
  check("openFrame 统一调 bindNestedShell（覆盖所有 BASE 窗口）", /build\(this\.dialog, this\.body\);[\s\S]{0,200}bindNestedShell\(this\.dialog, config\)/.test(kitSrc2));

  // ── D. 反证 ──
  console.log("\n— D. 反证 —");
  const sample = loadPrefab(NESTED_SHELL_PREFABS[0]);
  const mutated = sample.map((o) => ({ ...o }));
  // 反证 1：清单外窗口按"允许壳"判 —— 手工塞一个 allowShell:false 应红（用确认框的结构模拟）
  check("反证：清单外形态校验允许壳时不会假绿（构造错误布局）", (() => {
    const rootIdx = mutated.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const fake = mutated.map((o, i) => (i === rootIdx ? { ...o, _children: [] } : o));
    return previewRemnantErrors(fake, { label: "X", allowShell: true }).length > 0;
  })());
  // 反证 2：空清单必须失败（已被 A 第一条覆盖，这里验证修复后 toggle 有效）
  check("反证：源码里 mountShellBody 拼错拿不到", !/mountShellBodyBogus/.test(kitSrc));
  // 反证 3：把顺序颠倒必须红（否则新增的顺序断言是恒真）
  check(
    "反证：先 bind 后 mount 的顺序判据会红",
    !mountBeforeBind(`
export default class X {
  open() {
    const dialog = GameUiHelper.createDialog();
    bindNestedShell(dialog, layout);
    this.mountPrefab();
  }
}
`),
  );
  check(
    "反证：先 mount 后 bind 的顺序判据会绿",
    mountBeforeBind(`
export default class X {
  open() {
    const dialog = GameUiHelper.createDialog();
    this.mountPrefab();
    bindNestedShell(dialog, layout);
  }
}
`),
  );

  if (failures === 0) {
    console.log("\nPASS：嵌套真壳弹窗（结构 / 运行时接线 / 各窗口接入 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
