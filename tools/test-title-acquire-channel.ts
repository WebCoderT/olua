/**
 * 称号获取方式「贵族等级赠送」渠道（#1974）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-title-acquire-channel.ts`（`make admin-test` 会带上）
 *
 * 用户口径：贵族档已经在真关联自动称号（#1957 发放真实生效），但称号侧的获取方式
 * 还是没有这个标签 —— 渠道说 A、发放走 B，运营和玩家两边对不上。这里盯**不会报错、
 * 只会悄悄错**的几处：
 *
 * 1. **渠道与真关联必须双向一致**（服务端权威，点名不自动改行）：
 *    贵族挂 `titleId` 要求称号渠道已是 `noble`（409 `50169`）；
 *    称号从 `noble` 改走时若仍被引用，409 `50167` 点名贵族档。
 * 2. **无引用不能卡死**：`noble` 可作预备位先标后挂 —— 新建 / 无引用改走都不拦，
 *    双向都硬拦会出现「先有鸡还是先有蛋」的配置死锁。
 * 3. **三端取值域同批**：服务端常量是权威，管理端镜像与客户端类型漏了 `noble`
 *    就是「接口收得上、界面选不出」。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

/** 读仓库里的源文件（源码守点用；路径相对仓库根，与其它 tools/test-*.ts 同口径） */
function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

/** 切出一段函数 / 常量的函数体：参数列表括号配对定位函数体的 `{`（返回类型插在 `)` 与 `{` 之间也不怕） */
function bodyOf(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `找不到锚点：${marker}`);
  const parenOpen = source.indexOf("(", start);
  assert.ok(parenOpen >= 0, `锚点后面没有参数列表：${marker}`);
  let parenDepth = 0;
  let parenClose = -1;
  for (let index = parenOpen; index < source.length; index += 1) {
    if (source[index] === "(") parenDepth += 1;
    if (source[index] === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) {
        parenClose = index;
        break;
      }
    }
  }
  assert.ok(parenClose >= 0, `参数列表没有闭合：${marker}`);
  const open = source.indexOf("{", parenClose);
  assert.ok(open >= 0, `参数列表后面没有函数体：${marker}`);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.ok(false, `锚点函数体没有闭合：${marker}`);
}

//#region 一、服务端：渠道常量 / 错误码 / 双向校验

const gameConfig = read("server/src/common/constants/game-config.ts");
check(/NOBLE:\s*"noble"/.test(gameConfig), "AcquireChannel 有 noble 取值");
check(gameConfig.includes("贵族等级赠送"), "渠道中文名「贵族等级赠送」在标签表里");

const bizCode = read("server/src/common/constants/biz-code.ts");
check(/NOBLE_TITLE_CHANNEL_INVALID:\s*50169/.test(bizCode), "新错误码 NOBLE_TITLE_CHANNEL_INVALID（50169）");

const service = read("server/src/modules/game-config/game-config.service.ts");

/** 贵族挂称号的校验体：存在性 + 渠道两道都拦 */
const assertBody = bodyOf(service, "private assertNobleTitleId");
check(assertBody.includes("NOBLE_STATUS_INVALID"), "称号不存在 → 409（原有语义保留）");
check(assertBody.includes("AcquireChannel.NOBLE") && assertBody.includes("NOBLE_TITLE_CHANNEL_INVALID"), "渠道不是 noble → 409 50169（点名当前渠道）");

/** 称号渠道改走的拦截体：只在「被引用」时拦（无引用自由改走 = 预备位） */
const updateBody = bodyOf(service, "  updateTitle(id: string, dto: UpdateTitleDto)");
check(
  updateBody.includes("existing.acquire_channel === AcquireChannel.NOBLE") &&
    updateBody.includes("nextChannel !== AcquireChannel.NOBLE"),
  "只拦「从 noble 改走」这一种渠道变更",
);
check(updateBody.includes("this.nobles.findByTitleId(id).length > 0"), "仍被贵族档引用才拦（无引用不卡死）");
check(updateBody.includes("BizCode.TITLE_IN_USE_BY_NOBLE"), "拦截复用 50167 并点名贵族档");

//#endregion

//#region 二、三端取值域同批（管理端镜像 / 客户端类型）

const adminTypes = read("admin/src/api/types.ts");
check(/NOBLE:\s*"noble"/.test(adminTypes) && adminTypes.includes("贵族等级赠送"), "管理端渠道镜像有 noble（下拉 / 徽标自动跟上下拉）");

const clientTypes = read("client/assets/types/title.ts");
check(/"upgrade" \| "grant" \| "noble" \| "achievement" \| "unavailable"/.test(clientTypes), "客户端 TitleAcquireChannel 联合类型有 noble 与 achievement");

//#endregion

//#region 三、管理端界面：渠道色与贵族页提示

const titlesPage = read("admin/src/pages/TitlesPage.tsx");
check(/noble:\s*"warn"/.test(titlesPage), "称号页渠道徽标 noble 有专属色（与系统赠送区分）");

const noblesPage = read("admin/src/pages/NoblesPage.tsx");
check(noblesPage.includes("贵族等级赠送"), "贵族页称号字段提示点名渠道要求（409 先改渠道）");

const gameConfigDialog = read("admin/src/components/GameConfigDialog.tsx");
check(gameConfigDialog.includes("先标后挂"), "称号弹窗渠道提示说明预备位口径（新建不要求先有引用）");

//#endregion

console.log(`PASS test-title-acquire-channel.ts（${passed} checks）`);
