#!/usr/bin/env node
/**
 * 药品配置删除（#2359）三端接线守点
 *
 * 只校验逻辑接线，不锁具体数值 / 文案外观：
 * 1. 服务端：repository.remove、service.removeDrug（requireDrug + touchRuntime）、controller @Delete(":id") + 审计 + 权限；
 * 2. 管理端：DrugsPage 有删除按钮、二次确认与 drugsApi.remove；
 * 3. 生成物：openapi 与双端 6 个生成物已同步 adminDrug.remove。
 *
 * 用法：node client/tools/test-drug-delete.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8").replace(/\r\n/g, "\n");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

try {
  const repo = read("server/src/database/repositories/drug.repository.ts");
  check(/remove\(id: string\): \{ changes: number \}/.test(repo) && /DELETE FROM drugs WHERE id = \?/.test(repo), "药品仓储有删除方法");

  const service = read("server/src/modules/game-config/game-config.service.ts");
  check(/removeDrug\(id: string\): RemoveDrugResultDto/.test(service), "配置服务有 removeDrug");
  const removeBlock = service.slice(service.indexOf("removeDrug(id: string)"));
  check(/this\.requireDrug\(id\)/.test(removeBlock.slice(0, 400)) && /this\.drugs\.remove\(id\)/.test(removeBlock.slice(0, 400)) && /this\.touchRuntime\(\)/.test(removeBlock.slice(0, 400)), "删除走 requireDrug → remove → touchRuntime");

  const controller = read("server/src/modules/game-config/admin-drug.controller.ts");
  check(/@Delete\(":id"\)/.test(controller) && /@AuditTarget\("drug"\)/.test(controller), "控制器有删除路由与审计");
  check(/operationId: "adminDrug\.remove"/.test(controller) && /Permission\.GAME_CONFIG_WRITE/.test(controller), "删除接口有 operationId 与写权限");
  check(/remove\(@Param\("id"\) id: string\): RemoveDrugResultDto/.test(controller), "控制器调用 removeDrug");

  const page = read("admin/src/pages/DrugsPage.tsx");
  check(/drugsApi\.remove\(item\.id\)/.test(page) && /删除/.test(page), "药品配置页有删除入口");
  check(/window\.confirm\(/.test(page), "删除前有二次确认");

  const openapi = read("server/openapi.json");
  check(/"adminDrug\.remove"/.test(openapi), "openapi 含 adminDrug.remove");
  const models = read("admin/src/api/models.ts");
  check(/export type RemoveDrugResult =/.test(models), "管理端生成类型含 RemoveDrugResult");
  const endpoints = read("admin/src/api/endpoints.ts");
  check(/remove: \(id: string/.test(endpoints), "管理端生成接口含 drugsApi.remove");
  const routes = read("admin/src/api/routes.ts");
  check(/remove: \(id: string\) => `\/admin\/drugs\//.test(routes), "管理端生成路由含 DELETE /admin/drugs/{id}");

  if (failures === 0) {
    console.log("PASS：药品配置删除三端接线全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
