#!/usr/bin/env node
/**
 * 选角页三件 prefab 化的逻辑守点（#2213 P0 压轴）
 *
 * 只校验源码里的逻辑接线与登记，不读 prefab / 场景 / meta 的外观数据：
 * · 创角弹窗 / 属性 chip / 管理提示条都走 instantiate(prefab) + apply，缺件 fail-fast；
 * · RoleSelector 不再运行时手拼 UI（createCreateRoleView / createTextOptionRow /
 *   refreshTextOptions / drawBackArrow 与 chips / hint 现画全删）；
 * · 箭头烘进 RoleSelector.scene，tab-kit 工厂整文件删除；
 * · 三件在 catalog / baseline 登记，content 明确为「非滚动样板行」。
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 基于剥注释后的源码判断，避免历史说明里的旧写法命中误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  const selector = code(read("assets/ui/RoleSelector.ts"));
  const dialog = code(read("assets/ui/components/dialogs/CreateRoleDialog.ts"));
  const chip = code(read("assets/ui/components/dialogs/RoleChip.ts"));
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = read("tools/lib/prefab-content.cjs");
  const generator = read("tools/gen-role-selector-prefabs.cjs");
  const scene = read("assets/scenes/RoleSelector.scene");

  // 1. 运行时零手拼 UI / 零静态几何写入（选择器本体）
  const uiBuild = /UiHelper\.createNode|UiHelper\.createLabel|UiHelper\.paintRoundedPanel|UiHelper\.createDialogPanel|UiHelper\.createVectorInputField|GameUiHelper\.createToneButton|addComponent\((Graphics|UITransform|Label)|setContentSize\(|setPosition\(|setAnchor|fontSize\s*=|\.color\s*=/;
  check(!uiBuild.test(selector), "RoleSelector 无手拼 UI / 静态几何写入");
  check(!/private createCreateRoleView|private createTextOptionRow|private refreshTextOptions|private drawBackArrow/.test(selector), "四个运行时拼装方法已删除");
  check(!/createRoundedPanel/.test(selector), "createRoundedPanel 调用已下线");
  check(!fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/tab-kit.ts")), "tab-kit.ts 整文件删除");

  // 2. 三枚 prefab @property + instantiate + 缺件 fail-fast
  check(/createRoleDialogPrefab: Prefab \| null/.test(selector) && /roleChipPrefab: Prefab \| null/.test(selector) && /manageHintPrefab: Prefab \| null/.test(selector), "RoleSelector 声明三枚 prefab 引用");
  check(/(?:instantiate|mountPrefab)\(prefab\)/.test(selector), "三件动态件走 instantiate(prefab)");
  check(/getComponent\(CreateRoleDialog\)/.test(selector) && /getComponent\(RoleChip\)/.test(selector), "实例化后取组件喂数据");
  check(/CreateRoleDialog\.prefab 未注入/.test(selector) && /RoleChip\.prefab 未注入/.test(selector) && /ManageHint\.prefab 未注入/.test(selector), "三枚 prefab 缺一件直接抛错");
  check(!/console\.warn\([\s\S]{0,160}退回/.test(selector), "没有退回手拼的 warn 分支");

  // 3. 视图只调 apply，不再持有拼装节点集合 / 手动画两态
  check(/view\.apply\(\(\) => void this\.createRole\(\), \(\) => this\.cancelCreateRoleUI\(\)\)/.test(selector), "弹窗 apply 接创建 / 取消回调");
  check(/chip\.apply\(item\.text, item\.dotKey/.test(selector), "chip 只调 apply 写文本与色点");
  check(!/interface RoleSelectorCreateView/.test(selector), "手拼视图接口已删");
  check(!/this\.createView\.dialog/.test(selector) && /this\.createView\.node\.destroy\(\)/.test(selector), "取消只销毁 prefab 实例节点");

  // 4. CreateRoleDialog：点击只绑一次、选中态只切 prefab 两态 active、名称经 InputField
  check(/if \(this\.bound\) return/.test(dialog) === false && /if \(!this\.bound\)/.test(dialog), "apply 点击只绑一次（bound 闸）");
  check(/const on = pill\.getChildByName\("pill_on"\)/.test(dialog) && /const off = pill\.getChildByName\("pill_off"\)/.test(dialog), "选中态认 pill_on / pill_off 两态节点");
  check(/on\.active = pill\.name === selectedKey/.test(dialog) && /off\.active = pill\.name !== selectedKey/.test(dialog), "切胶囊只改两态 active");
  check(/getComponent\(InputField\)\?\.editBox/.test(dialog), "名称输入框经 InputField.editBox 读出");
  check(/isComplete\(\): boolean/.test(dialog), "CreateRoleDialog 声明 isComplete");
  check(!/UiHelper\.create|addComponent\(|setContentSize\(|\.fontSize\s*=/.test(dialog), "CreateRoleDialog 不建 UI / 不改静态样式");

  // 5. RoleChip：三档色点与两态底板烘死，apply 只写文本 / 切 active
  check(/this\.label\.string = text/.test(chip), "chip 只写动态文本");
  check(/this\.normalBgNode\.active = !empty/.test(chip) && /this\.emptyBgNode\.active = empty/.test(chip), "两态底板只切 active");
  check(/this\.warriorDotNode\.active = dotKey === "warrior"/.test(chip) && /this\.mageDotNode\.active = dotKey === "mage"/.test(chip) && /this\.taoistDotNode\.active = dotKey === "taoist"/.test(chip), "三档职业色点只切 active");
  check(/isComplete\(\): boolean/.test(chip), "RoleChip 声明 isComplete");
  check(!/UiHelper\.create|addComponent\(|setContentSize\(|\.fontSize\s*=|\.color\s*=/.test(chip), "RoleChip 不建 UI / 不改静态样式");

  // 6. 箭头烘进场景，生成器一次生成三份 prefab 并增量接线场景
  check(/"_name": "back_to_login_arrow"/.test(scene), "返回箭头静态件烘进 RoleSelector.scene");
  check(/createRoleDialogPrefab/.test(scene) && /roleChipPrefab/.test(scene) && /manageHintPrefab/.test(scene), "场景组件已接三枚 prefab 引用");
  check(/buildDialog\(\)/.test(generator) && /buildChip\(\)/.test(generator) && /buildHint\(\)/.test(generator) && /patchScene\(\)/.test(generator), "生成器一次生成三份 prefab 并 patch 场景");

  // 7. 登记：catalog / baseline / content（后两者按是否滚动样板行分流）
  check(/CreateRoleDialog: "role"/.test(catalog) && /RoleChip: "role"/.test(catalog) && /ManageHint: "role"/.test(catalog), "三件 prefab 分类登记");
  check(/"dialogs\/CreateRoleDialog\.prefab": 0/.test(baseline) && /"dialogs\/RoleChip\.prefab": 0/.test(baseline) && /"dialogs\/ManageHint\.prefab": 0/.test(baseline), "三件 prefab 组合基线登记");
  check(/CreateRoleDialog \/ RoleChip \/ ManageHint/.test(content), "content 明确三件为直接实例化、非滚动样板行");

  if (failures === 0) {
    console.log("PASS：选角页三件 prefab 化逻辑守点（实例化 / apply / fail-fast / 零手拼 / 登记）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
