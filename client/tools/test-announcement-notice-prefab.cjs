#!/usr/bin/env node
/**
 * 登录公告提醒 prefab 化的逻辑守点（#2213 子项）
 *
 * 只校验源码里的逻辑接线，不读 prefab / 场景 / meta 的外观数据：
 * 滚动区与条目间距全在 prefab，运行时只隐藏静态样例、按模板克隆填动态文案；
 * 缺 prefab / 缺件 fail-fast，不再保留手拼兜底。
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
  const dialog = code(read("assets/ui/components/dialogs/AnnouncementNoticeDialog.ts"));
  const body = code(read("assets/ui/components/dialogs/AnnouncementNoticeBody.ts"));
  const generator = read("tools/gen-announcement-notice-prefab.cjs");
  const staticPreviews = read("tools/gen-static-previews.cjs");

  // 1. 运行时零手拼 UI：整窗兜底、滚动区工厂、间距/尺寸/颜色/字号写入全清
  const uiBuild = /UiHelper\.create|GameUiHelper\.create|addComponent\((Graphics|UIOpacity|UITransform|Label|Button|Layout|Mask|ScrollView)|setContentSize\(|setPosition\(|setAnchor|fontSize\s*=|\.color\s*=|createScrollView|clearChildren\(/;
  check(!uiBuild.test(dialog), "AnnouncementNoticeDialog 无手拼 UI / 静态几何写入");
  check(!/createLegacy|createItemLegacy/.test(dialog), "createLegacy / createItemLegacy 已删除");
  check(!/spacingY\s*=/.test(dialog), "条目间距不再由 TS 写");
  check(!/view\.title\.string\s*=/.test(dialog), "静态标题不再由 TS 覆盖");

  // 2. prefab 优先：缺 prefab / 缺件直接抛错，无 warn 降级路径
  check(/throw new Error\("\[announcement-notice\] AnnouncementNoticeDialog\.prefab 未注入/.test(dialog), "本体 prefab 未注入直接抛错");
  check(/throw new Error\("\[announcement-notice\] AnnouncementNoticeBody @property 引用不全/.test(dialog), "Body 缺件直接抛错");
  check(!/console\.warn\(/.test(dialog), "没有退回手拼的 warn 分支");
  check(/(?:instantiate|mountPrefab)\(prefab\)/.test(dialog) && /getComponent\(AnnouncementNoticeBody\)/.test(dialog), "弹窗由本体 prefab 实例化");

  // 3. 列表：隐藏静态样例 + 按模板克隆写三段动态文本，滚动区不再运行时创建
  check(/const content = view\.listContent!/.test(dialog) && /hideStaticPreview\(content\)/.test(dialog), "列表先隐藏静态样例");
  check(/view\.cloneItem\(/.test(dialog) && /view\.setItemTexts\(item,/.test(dialog) && /content\.addChild\(item\)/.test(dialog), "条目按模板克隆并写动态文案");
  check(!/GameUiHelper|ScrollView|Layout/.test(dialog), "Dialog 不再导入 / 引用滚动区与布局工厂");

  // 4. 服务端权威与输入拦截口径不变
  check(/AnnouncementApi\.active\(\{ silent: true \}\)/.test(dialog), "列表来自 AnnouncementApi.active({ silent: true })");
  check(/pickNoticeAnnouncements\(/.test(dialog) && /buildAnnouncementViews\(/.test(dialog), "重要公告筛选仍由 configs/announcement 完成");
  check(/blockClickThrough\(dialog\)/.test(dialog) && /Node\.EventType\.TOUCH_START/.test(dialog) && /propagationStopped = true/.test(dialog), "输入独占口径保留");

  // 5. Body 契约：list / listContent 纳入 isComplete，模板克隆只切 active
  check(/public list: Node \| null = null/.test(body) && /public listContent: Node \| null = null/.test(body), "Body 声明 list / listContent");
  check(/this\.list && this\.listContent/.test(body), "Body.isComplete 校验两个新字段");
  check(!/listSlot/.test(body), "旧 listSlot 槽位已删除");
  check(/(?:instantiate|mountPrefab)\(this\.itemTemplate\)/.test(body) && /item\.active = true/.test(body), "模板克隆只切 active，不写几何");
  check(!/setPosition\(/.test(body), "Body 不再 setPosition 归位克隆体");

  // 6. 生成器幂等 patch 与静态样例登记迁移
  check(/function main\(\)/.test(generator) && /patch\.load\(REL\)/.test(generator) && /patch\.commit\(ctx\)/.test(generator), "生成器在既有 prefab 上做幂等 patch");
  check(/addMask\(b, slot\)/.test(generator) && /addScrollView\(b, slot, content\)/.test(generator), "Mask / ScrollView 烘进列表槽位");
  check(/b\.layout\(content, \{ spacingY: ITEM_GAP \}\)/.test(generator), "内容 Layout 间距烘进 prefab");
  check(/body\.list = \{ __id__: slot \}/.test(generator) && /body\.listContent = \{ __id__: content \}/.test(generator) && /delete body\.listSlot/.test(generator), "Body 两个新引用写进 prefab");
  check(/announcement_notice_item_static_sample/.test(generator), "prefab 里保留一枚 _static_ 样例条目");
  check(!/AnnouncementNoticeDialog\.prefab/.test(staticPreviews) && !/notice_static_grid/.test(staticPreviews), "gen-static-previews 不再烘本弹窗旧内联样例");

  if (failures === 0) {
    console.log("PASS：公告提醒 prefab 化逻辑守点（滚动区烘死 / fail-fast / 模板克隆 / 输入拦截 / 生成器幂等）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
