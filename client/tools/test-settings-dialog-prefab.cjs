#!/usr/bin/env node
/**
 * SettingsDialog 手拼兜底清除的逻辑守点（#2213 子项）
 *
 * 只校验源码里的逻辑接线，不读 prefab / 场景 / meta 的外观数据：
 * 两行底板 / 文字 / 按钮已烘进 `SettingsDialog.prefab`，Dialog 只 mountPrefab 写文案 + 绑事件；
 * 缺 prefab / 缺件 fail-fast，不再保留 createActionRow 手拼兜底。
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 守点基于剥注释后的源码，避免历史说明里的旧写法命中误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  const dialog = code(read("assets/ui/components/dialogs/SettingsDialog.ts"));
  const bodySrc = code(read("assets/ui/components/dialogs/SettingsDialogBody.ts"));

  // 1. 零手拼 UI：禁用的五个构造器与通用 UI 改写一律不许出现
  const uiBuild = /createActionRow|createNode\(|createLabel\(|createToneButton\(|createGlassPlate\(|paintRoundedPanel\(|addComponent\((Graphics|UITransform|Label|Button)|setContentSize\(|setPosition\(|setAnchor|fontSize\s*=|\.color\s*=/;
  check(!uiBuild.test(dialog), "SettingsDialog 无 createActionRow / createNode / createLabel / createToneButton / createGlassPlate 等手拼");
  check(!/layout\.rows|rows\s*:\s*\{/.test(dialog), "layout 不再有 rows 几何常量");
  check(!/from "cc"[^\n]*\b(Label|Vec2)\b|configs\/tokens|helpers\/UiHelper|helpers\/GameUiHelper|ToneKey/.test(dialog), "手拼专用 import 已清除");
  const layoutSrc = /const layout = \{([\s\S]*?)\n\};/.exec(dialog);
  check(!!layoutSrc && /name:/.test(layoutSrc[1]) && /title:/.test(layoutSrc[1]) && /size:/.test(layoutSrc[1]), "layout 保留 openFrame 需要的 name/title/size");

  // 2. open() 只挂 prefab，没有「挂载失败 → 手拼」的兜底分支
  check(/open\(\) \{[\s\S]{0,120}this\.openFrame\(layout, \(dialog\) => \{[\s\S]{0,120}this\.mountPrefab\(dialog\);[\s\S]{0,80}\}\);/.test(dialog), "openFrame 回调只调 mountPrefab");
  check(!/if \(this\.mountPrefab\(dialog\)\) return/.test(dialog), "无 if (mountPrefab) return 兜底分支");
  check(!/console\.warn\([\s\S]{0,200}退回/.test(dialog), "无退回手拼的 warn");

  // 3. mountPrefab 是 void + fail-fast，且不写 UI 几何 / 不生成节点
  check(/private mountPrefab\(dialog: Node\): void \{/.test(dialog), "mountPrefab 返回 void");
  const mount = /private mountPrefab\(dialog: Node\): void \{([\s\S]*?)\n  \}/.exec(dialog);
  check(!!mount, "能定位 mountPrefab 方法体");
  if (mount) {
    const src = mount[1];
    check(!/return (true|false)/.test(src) && !/console\.warn/.test(src), "mountPrefab 无成功/失败返回值与 warn");
    check(/throw new Error\("\[settings-dialog\] SettingsDialogBody\.prefab 未注入/.test(src), "本体 prefab 未注入直接抛错");
    check(/if \(!view \|\| !view\.isComplete\(\)\)[\s\S]{0,240}throw new Error\("\[settings-dialog\] SettingsDialogBody @property 引用不全/.test(src), "Body 缺件直接抛错");
    check(/(?:instantiate|mountPrefab)\(prefab\)/.test(src) && /getComponent\(SettingsDialogBody\)/.test(src), "实例化本体并取 Body 组件");
    check(/view\.setTexts\(/.test(src), "只通过 Body.setTexts 写文案");
    check(/view\.selectButton\?\.onTap\(/.test(src) && /view\.logoutButton\?\.onTap\(/.test(src), "两行按钮语义各绑一次");
    check(!/new Size\(|dialog\.addChild\(/.test(src.replace(/dialog\.addChild\(node\);/, "")), "mountPrefab 不写几何、不加手拼行节点");
  }

  // 4. Body 六件契约保持齐全：isComplete 覆盖两行名称/说明/按钮
  check(/selectNameNode|selectDescNode|selectButtonNode|logoutNameNode|logoutDescNode|logoutButtonNode/.test(bodySrc), "Body 声明两行六件 @property");
  check(/return !!\(([\s\S]*?)\);/.test(bodySrc), "Body.isComplete 仍校验六件齐全");
  check(!/createActionRow/.test(bodySrc), "Body 无手拼工厂残留（注释已剥离）");

  if (failures === 0) {
    console.log("PASS：SettingsDialog 手拼兜底清除逻辑守点（零手拼构造 / 无兜底分支 / 缺件 fail-fast / Body 契约）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
