#!/usr/bin/env node
/**
 * CheckRow 勾选行 prefab 化的逻辑守点（#2213）
 *
 * 只校验源码接线，不读 prefab / meta 的 JSON：行骨架与两态贴图归 prefab，运行时只
 * instantiate + apply（动态文本 / 切 active / 一次点击绑定），网格摆位归 Grid Layout；
 * 缺 prefab / 缺件 fail-fast，服务端偏好数据口径不变。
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
  const row = code(read("assets/ui/components/panel/CheckRow.ts"));
  const autoUse = code(read("assets/ui/components/dialogs/AutoUseDialog.ts"));
  const autoRecycle = code(read("assets/ui/components/dialogs/AutoRecycleDialog.ts"));
  const useBody = code(read("assets/ui/components/dialogs/AutoUseBody.ts"));
  const recycleBody = code(read("assets/ui/components/dialogs/AutoRecycleBody.ts"));
  const generator = read("tools/gen-check-row-prefab.cjs");
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = read("tools/lib/prefab-content.cjs");
  const staticPreviews = read("tools/gen-static-previews.cjs");

  // 1. 组件形态：Component + prefab @property，零运行时建 UI / 静态样式写入
  check(/class CheckRow extends Component/.test(row), "CheckRow 是 Component，不再 extends Node");
  check(!/extends Node/.test(row), "CheckRow 不再继承 Node");
  const uiBuild = /UiHelper\.|createSprite|createLabel|addComponent\(|setContentSize\(|setPosition\(|setAnchor|fontSize\s*=|\.color\s*=|loadSprite\(/;
  check(!uiBuild.test(row), "组件不建 UI、不 loadSprite、不写静态几何 / 字号 / 颜色");
  check(/labelNode: Node \| null/.test(row) && /uncheckedNode: Node \| null/.test(row) && /checkedNode: Node \| null/.test(row), "三件 prefab 静态节点都有 @property");
  check(/public isComplete\(\): boolean/.test(row) && /this\.label && this\.uncheckedNode && this\.checkedNode/.test(row), "缺件由 isComplete 暴露");

  // 2. apply 只写动态文本、切两态 active、绑一次点击
  check(/apply\(text: string, checked: boolean, onToggle: \(checked: boolean\) => void\): void/.test(row), "apply 保留 text/checked/onToggle 签名");
  check(/this\.label!\.string = text;/.test(row), "apply 只写动态文本");
  check(/this\.uncheckedNode\.active = !this\.checked;/.test(row) && /this\.checkedNode\.active = this\.checked;/.test(row), "两态是 prefab 节点，只切 active");
  check(/if \(this\.bound\) return;/.test(row) && /this\.node\.on\(Node\.EventType\.TOUCH_END/.test(row), "整行点击只绑一次");
  check(/this\.node\.off\(Node\.EventType\.TOUCH_END, this\.onTap, this\)/.test(row), "onDestroy 解绑，避免复用串线");
  check(/SoundManager\.bindClick\(this\.node\)/.test(row) && /blockClickThrough\(this\.node\)/.test(row), "点击音与拦穿透在组件里接一次");
  check(!/loadSprite/.test(row), "勾选图不再运行时加载");

  // 3. appendCheckGrid：instantiate + 填数据，摆位交给 prefab 的 Grid Layout
  check(/(?:instantiate|mountPrefab)\(prefab\)/.test(row), "勾选行走 instantiate(prefab)");
  check(/node\.getComponent\(CheckRow\)/.test(row) && /row\.apply\(item\.text, item\.checked/.test(row), "实例化后只调 apply 填数据");
  check(/node\.name = `\$\{namePrefix\}\$\{item\.key\}`/.test(row), "行节点名保留 key 供回收偏好读取");
  check(/content\.addChild\(node\)/.test(row), "Grid 容器只 addChild，不设坐标");
  check(/if \(!prefab\) throw new Error\("\[check-row\] CheckRow\.prefab 未注入/.test(row), "缺 prefab fail-fast");
  check(/onToggle: \(key: string, checked: boolean\) => void/.test(row), "onToggle(key, checked) 数据口径保留");
  check(!/rowPrefix|CheckGridSpec|UiHelper\.createNode|setPosition\(|setContentSize\(/.test(row), "行容器与静态几何已删除");

  // 4. Body 注入 prefab，缺件 fail-fast
  for (const [name, body] of [["AutoUseBody", useBody], ["AutoRecycleBody", recycleBody]]) {
    check(/@property\(\{ type: Prefab \}\)\s*public checkRowPrefab: Prefab \| null = null;/.test(body), `${name} 声明 checkRowPrefab`);
    check(/this\.checkRowPrefab/.test(body), `${name}.isComplete 校验 checkRowPrefab`);
  }

  // 5. 调用方：通过 Body 注入，保留偏好落盘口径
  check(/if \(!view\.checkRowPrefab\) throw new Error\("\[auto-use\] CheckRow\.prefab 未注入/.test(autoUse), "AutoUse 缺行 prefab 直接抛错");
  check(/namePrefix: "auto_use_list_"/.test(autoUse) && /prefab: view\.checkRowPrefab/.test(autoUse), "AutoUse 从 Body 取 prefab");
  check(/onToggle: \(id, checked\) =>/.test(autoUse) && /AutoBagPrefs\.setUseIds\(role\.id, ids\)/.test(autoUse), "自动使用仍按 id 落盘");
  check(/throw new Error\("\[auto-recycle\] CheckRow\.prefab 未注入/.test(autoRecycle), "AutoRecycle 缺行 prefab 直接抛错");
  check(/this\.buildList\(content, role\.id, selection, this\.view\.checkRowPrefab\)/.test(autoRecycle), "AutoRecycle 从 Body 取 prefab");
  check(/prefab,\s*items: slots\.map/.test(autoRecycle) && /onToggle: \(\) => this\.persist/.test(autoRecycle), "自动回收按部位列表落盘");
  check(/const row = child\.getComponent\(CheckRow\)/.test(autoRecycle) && /row\.node\.name\.slice/.test(autoRecycle), "回收读取组件实例，不再 instanceof Node");
  check(!/child instanceof CheckRow/.test(autoRecycle) && /if \(!child\.active\) return;/.test(autoRecycle), "静态样例 inactive 不参与当前勾选");
  check(/AutoBagPrefs\.setRecycleSelection/.test(autoRecycle), "回收偏好写回口径不变");

  // 6. 生成器 / 登记 / 静态预览清场
  check(/buildRowPrefab\(\)/.test(generator) && /patchHost\(spec\)/.test(generator), "生成器一次生成行 prefab 并 patch 两个本体");
  check(/frameOf\("resources\/ui\/login\/icon-checkbox\.png"\)/.test(generator) && /frameOf\("resources\/ui\/login\/icon-checkbox-checked\.png"\)/.test(generator), "两态贴图从原图 meta 烘 spriteFrame");
  check(/_layoutType: 3/.test(generator) && /_cellSize: size\(GRID\.cellWidth, GRID\.cellHeight\)/.test(generator), "内容容器改成 GRID Layout");
  check(/detach\(b\.objs, spec\.oldSample\)/.test(generator) && /body\.checkRowPrefab =/.test(generator), "旧内联样例摘除且 Body 注入 prefab");
  check(/CheckRow: "system"/.test(catalog), "prefab 分类登记");
  check(/"dialogs\/CheckRow\.prefab": 0/.test(baseline), "prefab 组合基线登记");
  check(/prefab: "AutoUseDialog\.prefab"[\s\S]{0,200}content: "auto_use_list_content"[\s\S]{0,200}sample: "check_row_static_sample"/.test(content), "prefab-content 样例登记");
  check(!/recycle_static_grid|autouse_static_grid/.test(staticPreviews), "静态预览生成器不再烘两条旧内联样例");

  if (failures === 0) {
    console.log("PASS：CheckRow prefab 化逻辑守点（instantiate / apply / 两态 active / 一次点击 / Grid / fail-fast / 数据口径）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
