/**
 * 状态来源的「三端字典同步」守点（#1800）
 *
 * 跑法：`node --experimental-strip-types tools/test-status-source.ts`
 * （由 `make admin-test` / `make ci-static` 自动收编）
 *
 * 状态来源是四处**独立手写**的字典：
 *   - 服务端 `STATUS_SOURCE_VALUES`（DTO 校验的取值域）
 *   - 服务端 / 管理端 `STATUS_SOURCE_LABELS`（中文名）
 *   - 客户端 `StatusSource` enum
 *   - 两端生成物 `ApiModels.ts` / `models.ts` 的联合类型（swagger → gen-api）
 *
 * 漏改任何一处都不会让编译失败（客户端把来源只当标记，没有穷尽 switch），
 * 于是「管理端下拉能选 noble，但服务端 400 拒收」这类漂移能一路溜到线上。
 * 这里只锁形状 / 映射 / 存在性：三端集合一致 + noble 入列 + 生成物跟上。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

function source(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

const serverConstants = source("server/src/common/constants/game-config.ts");
const adminTypes = source("admin/src/api/types.ts");
const clientEnum = source("client/assets/types/status.ts");
const clientModel = source("client/assets/ui/utils/net/ApiModels.ts");
const adminModel = source("admin/src/api/models.ts");

/** 从 `export const X = [...]` 里抠出字符串字面量（不求值、不 import，纯文本守形状） */
function valuesOf(src: string, name: string): string[] {
  const match = src.match(new RegExp(`export const ${name}\\s*=\\s*\\[([^\\]]*)\\]`));
  assert.ok(match, `找不到 ${name} 的数组定义`);
  return [...match![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

/** 从 `export const LABELS: Record<string,string> = {...}` 里抠 key */
function labelKeysOf(src: string, name: string): string[] {
  const match = src.match(new RegExp(`export const ${name}[^=]*=\\s*\\{([^}]*)\\}`));
  assert.ok(match, `找不到 ${name} 的对象定义`);
  return [...match![1].matchAll(/^\s*(\w+)\s*:/gm)].map((m) => m[1]);
}

/** 从 enum 里抠成员值（= 号右边的字符串字面量） */
function enumValuesOf(src: string, name: string): string[] {
  const match = src.match(new RegExp(`export enum ${name}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `找不到 enum ${name}`);
  return [...match![1].matchAll(/=\s*"([^"]+)"/g)].map((m) => m[1]);
}

//#region 1. 三端集合一致

const serverValues = valuesOf(serverConstants, "STATUS_SOURCE_VALUES");
const serverLabels = labelKeysOf(serverConstants, "STATUS_SOURCE_LABELS");
const adminLabels = labelKeysOf(adminTypes, "STATUS_SOURCE_LABELS");
const clientValues = enumValuesOf(clientEnum, "StatusSource");

ok("服务端取值域 = 服务端标签键集", () => {
  assert.deepEqual([...serverValues].sort(), [...serverLabels].sort());
});

ok("服务端取值域 = 管理端标签键集（下拉能选的都能过校验）", () => {
  assert.deepEqual([...serverValues].sort(), [...adminLabels].sort());
});

ok("服务端取值域 = 客户端枚举值集", () => {
  assert.deepEqual([...serverValues].sort(), [...clientValues].sort());
});

//#endregion

//#region 2. noble 入列（本次 #1800 的改动点）

ok("贵族等级 noble 在三端字典里都在", () => {
  for (const [name, list] of [
    ["服务端 VALUES", serverValues],
    ["服务端 LABELS", serverLabels],
    ["管理端 LABELS", adminLabels],
    ["客户端 enum", clientValues],
  ] as const) {
    assert.ok(list.includes("noble"), `${name} 缺 noble`);
  }
});

ok("中文标签是「贵族等级」", () => {
  assert.match(serverConstants, /noble:\s*"贵族等级"/);
  assert.match(adminTypes, /noble:\s*"贵族等级"/);
});

//#endregion

//#region 3. 生成物跟上（swagger → gen-api）

ok("两端生成物联合类型都含 noble", () => {
  for (const [name, src] of [
    ["客户端 ApiModels", clientModel],
    ["管理端 models", adminModel],
  ] as const) {
    // 只挑状态来源那一组（以 "skill" 打头），别处的同名字段不算
    const unions = [...src.matchAll(/source\??:\s*("[^"]+"(?:\s*\|\s*"[^"]+")+)/g)]
      .map((m) => m[1])
      .filter((union) => union.startsWith('"skill"'));
    assert.ok(unions.length >= 3, `${name} 的状态来源联合类型不足 3 处`);
    for (const union of unions) {
      assert.match(union, /"noble"/, `${name} 有一处 source 联合类型没跟上 noble：${union}`);
    }
  }
});

//#endregion

console.log(`\n状态来源三端字典同步：共 ${passed} 组断言全部通过`);
