#!/usr/bin/env node
/**
 * 公告板卡片 prefab 化的逻辑守点（#2223 / #2213）
 *
 * 只校验源码里的逻辑接线，不读 prefab / 场景 / meta 的外观数据：
 * 卡片由 prefab 实例化并池化，运行时只填动态文本 / 切 active / 绑事件；
 * 正文只写 Label.string；缺 prefab / 缺件 fail-fast，不再保留手拼兜底。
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
  const dialog = code(read("assets/ui/components/dialogs/AnnouncementBoardDialog.ts"));
  const item = code(read("assets/ui/components/dialogs/AnnouncementItem.ts"));
  const body = code(read("assets/ui/components/dialogs/AnnouncementBoardBody.ts"));
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = read("tools/lib/prefab-content.cjs");
  const generator = read("tools/gen-announcement-row-prefabs.cjs");
  const staticPreviews = read("tools/gen-static-previews.cjs");

  // 1. 运行时零手拼 UI / 零静态几何写入
  const uiBuild = /UiHelper\.createNode|UiHelper\.createLabel|UiHelper\.createWrappedLabel|UiHelper\.paintRoundedPanel|GameUiHelper\.create|addComponent\((Graphics|UIOpacity|UITransform|Label|Button)|setContentSize\(|setPosition\(|setAnchor|fontSize\s*=|\.color\s*=/;
  check(!uiBuild.test(dialog), "AnnouncementBoardDialog 无手拼 UI / 静态几何写入");
  check(!uiBuild.test(item), "AnnouncementItem 无手拼 UI / 静态几何写入");
  check(!uiBuild.test(body), "AnnouncementBoardBody 无手拼 UI / 静态几何写入");
  check(!/private createItem\(|private createWrappedLabel\(/.test(dialog), "createItem / createWrappedLabel 已删除");
  check(!/clearChildren\(/.test(dialog), "列表与正文都不再 clearChildren 重建");

  // 2. prefab 实例化 + apply + 条目池
  check(/(?:instantiate|mountPrefab)\(prefab\)/.test(dialog), "条目走 instantiate(prefab)");
  check(/getComponent\(AnnouncementItem\)/.test(dialog), "实例化后取 AnnouncementItem");
  check(/item\.apply\(/.test(dialog), "条目只调 apply 写动态数据");
  check(/this\.items\.push\(item\)/.test(dialog), "条目进入池子");
  check(/this\.items\.forEach/.test(dialog) && /item\.node\.active = false/.test(dialog), "切公告只换数据与显隐");
  check(/this\.items\s*=\s*\[\]/.test(dialog), "关闭只清引用，不逐条 destroy");
  check(!/item\.node\.destroy\(|\.destroy\(\);\s*this\.items/.test(dialog), "条目池不逐条销毁");

  // 3. 正文只写 .string，保留排版与滚顶
  check(/public setBody\(text: string\): void \{[\s\S]{0,120}this\.bodyLabel\.string = text;/.test(body), "Body.setBody 只写 .string");
  check(/this\.view\?\.setBody\(view\.content\)/.test(dialog), "正文通过 Body.setBody 写入");
  check(/updateLayout\(true\)/.test(dialog) && /scrollToTop\(0\)/.test(dialog), "保留强制排版与滚回顶部");

  // 4. 标题 / 元信息走 Body.setDetail，不再自己持有节点
  check(/private view: AnnouncementBoardBody \| null/.test(dialog), "Dialog 持有 Body 组件");
  check(/this\.view\?\.setDetail\(/.test(dialog), "标题 / 元信息走 Body.setDetail");
  check(!/private detailTitle|private detailMeta/.test(dialog), "Dialog 不再持有 detailTitle / detailMeta");

  // 5. 选中切 prefab 两态 active；点击只绑一次
  check(/this\.bgNode\.active = !selected/.test(item) && /this\.bgSelectedNode\.active = selected/.test(item), "选中态只切 prefab 两态底板");
  check(/this\.titleReadNode\.active = !data\.unread/.test(item) && /this\.titleUnreadNode\.active = data\.unread/.test(item), "已读 / 未读两档标题只切 active");
  check(/this\.dotNode\.active = data\.unread/.test(item), "未读圆点只切 active");
  check(/if \(this\.bound\) return/.test(item) && /this\.node\.on\(Node\.EventType\.TOUCH_END/.test(item), "TOUCH_END 只绑一次");
  check(/this\.tapHandler\?\.\(\)/.test(item), "点击回调按当前槽位取，不闭包旧 id");
  check(/SoundManager\.bindClick\(this\.node\)/.test(item) && /blockClickThrough\(this\.node\)/.test(item), "点击音与拦穿透在组件里接一次");

  // 6. fail-fast：缺 prefab / 缺件直接抛错，无手拼兜底
  check(/throw new Error\("\[announcement-board\] AnnouncementBoardDialog\.prefab 未注入/.test(dialog), "本体 prefab 未注入直接抛错");
  check(/throw new Error\("\[announcement-board\] AnnouncementItem @property 引用不全/.test(dialog), "卡片缺件直接抛错");
  check(!/console\.warn\([\s\S]{0,160}退回/.test(dialog), "没有退回手拼的 warn 分支");
  check(/createStaticDialogHost\(DIALOG_NAME\)/.test(dialog) && /mountShellBody\(node, host\)/.test(dialog), "空宿主 + 内嵌壳，不写标题尺寸");

  // 7. 服务端权威口径不变
  check(/AnnouncementApi\.mine\(\{ silent: true \}\)/.test(dialog), "列表来自 AnnouncementApi.mine({ silent: true })");
  check(/buildAnnouncementViews\(/.test(dialog), "展示数据仍由 buildAnnouncementViews 组装");
  check(/AnnouncementReadStore\.markRead\(/.test(dialog) && /AnnouncementReadStore\.getReadIds\(\)/.test(dialog), "已读仍走 AnnouncementReadStore");

  // 8. Body 契约 / 登记 / 生成器
  check(/public itemPrefab: Prefab \| null/.test(body) && /public bodyLabelNode: Node \| null/.test(body), "Body 声明 itemPrefab / bodyLabelNode");
  check(/this\.itemPrefab\s*&&[\s\S]{0,200}this\.bodyLabelNode/.test(body), "Body.isComplete 校验两个新字段");
  check(/AnnouncementItem: "system"/.test(catalog), "prefab 分类登记");
  check(/"dialogs\/AnnouncementItem\.prefab": 0/.test(baseline), "prefab 组合基线登记");
  check(/prefab: "AnnouncementBoardDialog\.prefab"[\s\S]{0,200}content: "announcement_list_content"[\s\S]{0,200}sample: "announcement_item_static_sample"/.test(content), "prefab-content 样例登记");
  check(/buildItemPrefab\(\)/.test(generator) && /patchDialogPrefab\(\)/.test(generator), "生成器一次生成卡片并 patch 本体");
  check(!/sample:\s*"board_static_grid"|sample:\s*"board_static_body"/.test(staticPreviews), "静态预览生成器不再烘公告板两条内联样例");

  if (failures === 0) {
    console.log("PASS：公告板卡片 prefab 化逻辑守点（实例化 / 池化 / apply / fail-fast / 正文只写 string / 登记）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
