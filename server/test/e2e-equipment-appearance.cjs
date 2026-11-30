#!/usr/bin/env node
/**
 * 装备边框 / 详情背景专项 e2e（server/test/e2e-equipment-appearance.cjs，issue #1605）
 *
 * 盯的不变量（改这两页的读写、删「从文件夹同步」、动 equipment_appearance 时全绿）：
 * 一、空库就是空：`GET /admin/equipment-borders` / `.../equipment-backgrounds` 的
 *    `items` / `assignments` / `customs` 全是空数组，`updatedAt = 0`
 *    —— 老实现会回落出厂映射（border-30135… / bg-16000…），页面显示 15 条看不懂的编号
 * 二、空表能写进第一笔：`assignments: []` 允许保存（这半边还没配），先加清单条目即可；
 *    **行缺失也写得住**（仓储是 upsert，不是纯 UPDATE 影响 0 行还回 200）
 * 三、稀疏棋盘（#1621）：只配 1 格能存、清空能存、填满能存；
 *    同一组合重复 / 序号越界仍 40000（放宽覆盖度，别把形态校验也放掉）
 * 四、扫盘接口还在（「新增」弹窗要用），响应只有 `dir` / `keys`；
 *    `POST .../sync` 已删（404）—— 防止「从文件夹同步」被顺手加回来
 *
 * 为什么用 `:memory:`：这套盯的正是「空库」这个形态。素材目录用临时 fixture
 * （`EQUIPMENT_APPEARANCE_RES_DIR`），不依赖仓库里那份可能没拉下来的客户端资源。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-equipment-appearance.cjs`
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "test-secret";
process.env.LOG_REQUESTS = "false";
process.env.CORS_ORIGINS = "*";

// 素材目录要在起服前定好：扫盘接口现读 env，但 fixture 必须先存在
const RES_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "olua-appearance-"));
for (const [subdir, key] of [
  ["effect/border", "border-30135"],
  ["effect/background", "bg-16000"],
]) {
  fs.mkdirSync(path.join(RES_ROOT, subdir), { recursive: true });
  fs.writeFileSync(path.join(RES_ROOT, subdir, `${key}.plist`), "");
  fs.writeFileSync(path.join(RES_ROOT, subdir, `${key}.png`), "");
}
process.env.EQUIPMENT_APPEARANCE_RES_DIR = RES_ROOT;

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { setupSwagger } = require("../dist/swagger/setup");
const { DatabaseService } = require("../dist/database/database.service");

//#region 断言小工具（与 e2e-equipment-slots 同款口径）

let passed = 0;
const failures = [];

function check(condition, label, extra) {
  if (condition) {
    passed += 1;
    return true;
  }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  return false;
}

function finish(message) {
  console.log("");
  if (failures.length === 0) {
    console.log(`${message}（共 ${passed} 条断言）`);
    process.exit(0);
  }
  console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
  process.exit(1);
}

//#endregion

let baseUrl = "";

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
const ADMIN_ZONE = 1;

async function api(method, path, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const envelope = await response.json().catch(() => null);
  return {
    status: response.status,
    code: envelope ? envelope.code : -1,
    message: envelope ? envelope.message : "",
    data: envelope ? envelope.data : null,
  };
}

/** 两页共用的空读数断言 */
function checkEmpty(label, result) {
  const data = result.data || {};
  return check(
    result.code === 0 &&
      Array.isArray(data.items) &&
      data.items.length === 0 &&
      Array.isArray(data.assignments) &&
      data.assignments.length === 0 &&
      Array.isArray(data.customs) &&
      data.customs.length === 0 &&
      data.updatedAt === 0,
    `${label}：空库读出来就是空（items / assignments / customs 全 []，updatedAt = 0）`,
    JSON.stringify({ items: (data.items || []).length, assignments: (data.assignments || []).length, customs: (data.customs || []).length, updatedAt: data.updatedAt }),
  );
}

(async () => {
  const app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  setupSwagger(app);
  await app.listen(0);
  baseUrl = `${await app.getUrl()}/api`;
  const db = app.get(DatabaseService);

  try {
    //#region 准备

    console.log("— 准备：超管 —");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_appearance", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "准备：注册超管拿到令牌", superAdmin.message);

    //#endregion

    //#region 一、空库就是空（不回退出厂映射）

    console.log("— 一、空库读出来就是空 —");

    const border0 = await api("GET", "admin/equipment-borders", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEmpty("边框页", border0);
    check(
      (border0.data && border0.data.items || []).every((item) => !/^border-30135$/.test(item.key)),
      "边框页没有冒出出厂映射 border-30135（老实现回落 15 条）",
      JSON.stringify((border0.data && border0.data.items) || []),
    );

    const background0 = await api("GET", "admin/equipment-backgrounds", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEmpty("背景页", background0);

    //#endregion

    //#region 二、扫盘还在、同步已删

    console.log("— 二、扫盘接口保留（新增弹窗用）、同步接口已删 —");

    const scan = await api("GET", "admin/equipment-borders/resources", { token: adminToken, zoneId: ADMIN_ZONE });
    const scanData = scan.data || {};
    check(scan.code === 0 && typeof scanData.dir === "string" && scanData.dir.startsWith(RES_ROOT), "扫盘返回实际目录", `${scan.status}/${scanData.dir}`);
    check(Array.isArray(scanData.keys) && scanData.keys.join(",") === "border-30135", "扫盘只列 plist + 同名 png 成对的 key", JSON.stringify(scanData.keys));
    check(!("added" in scanData) && !("removed" in scanData) && !("removedReferenced" in scanData), "扫盘响应已收敛成 dir + keys（差集字段随同步一起删）", JSON.stringify(Object.keys(scanData)));

    const syncGone = await api("POST", "admin/equipment-borders/sync", { token: adminToken, zoneId: ADMIN_ZONE, body: {} });
    check(syncGone.status === 404, "POST /admin/equipment-borders/sync 已不存在（「从文件夹同步」删除）", `${syncGone.status}/${syncGone.message}`);
    const syncBgGone = await api("POST", "admin/equipment-backgrounds/sync", { token: adminToken, zoneId: ADMIN_ZONE, body: {} });
    check(syncBgGone.status === 404, "POST /admin/equipment-backgrounds/sync 已不存在", `${syncBgGone.status}/${syncBgGone.message}`);

    //#endregion

    //#region 三、空表能写进第一笔（空 assignments 放行）

    console.log("— 三、空表能写进第一笔：先加清单，棋盘可以还空着 —");

    const saved = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [], items: [{ key: "border-30135" }] },
    });
    check(saved.code === 0, "空 assignments 允许保存（这半边还没配，不该被「缺 15 个组合」拦）", `${saved.status}/${saved.message}`);
    check(saved.data && saved.data.items && saved.data.items.length === 1 && saved.data.items[0].key === "border-30135", "保存后回读清单 1 条", JSON.stringify(saved.data && saved.data.items));
    check(saved.data && Array.isArray(saved.data.assignments) && saved.data.assignments.length === 0, "回读 assignments 仍是空（没替人补出厂映射）", JSON.stringify(saved.data && saved.data.assignments));

    // #1619：别名 / 分组已从契约里删掉 —— 老调用方仍带这两个字段时 whitelist 静默丢弃（不 400），
    // 回读也不再返回它们（老库 JSON 里残留的同名字段同样被忽略）
    const legacyLabels = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [], items: [{ key: "border-30135", name: "旧别名", group: "旧分组" }] },
    });
    const legacyItem = legacyLabels.data && legacyLabels.data.items && legacyLabels.data.items[0];
    check(legacyLabels.code === 0, "老调用方带 name / group 仍能保存（whitelist 静默丢弃）", `${legacyLabels.status}/${legacyLabels.message}`);
    check(!!legacyItem && legacyItem.key === "border-30135" && !("name" in legacyItem) && !("group" in legacyItem), "清单条目不再返回 name / group", JSON.stringify(legacyItem));

    const border1 = await api("GET", "admin/equipment-borders", { token: adminToken, zoneId: ADMIN_ZONE });
    check(border1.data && border1.data.items && border1.data.items.length === 1, "刷新后清单还在（仓储 upsert / UPDATE 都走得通）", JSON.stringify(border1.data && border1.data.items));
    check(border1.data && border1.data.updatedAt > 0, "updatedAt 已更新", border1.data && border1.data.updatedAt);

    // 行被删掉也写得住：老仓储是纯 UPDATE，影响 0 行照样 200（#1600 同款坑）
    db.run("DELETE FROM equipment_appearance");
    const afterDelete = await api("GET", "admin/equipment-borders", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEmpty("删行后", afterDelete);
    const recreated = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [], items: [{ key: "border-30135" }] },
    });
    check(recreated.code === 0 && recreated.data && recreated.data.items.length === 1, "行缺失时保存会插回这一行（upsert，不是静默 0 行）", `${recreated.status}/${recreated.message}`);
    const rowCount = db.get("SELECT COUNT(*) AS n FROM equipment_appearance");
    check(rowCount && rowCount.n === 1, "equipment_appearance 仍是单行（id = 1）", JSON.stringify(rowCount));

    //#endregion

    //#region 四、稀疏棋盘：只配一部分 / 清空都能存（#1621）

    console.log("— 四、稀疏棋盘：留空与清除都允许，形态仍然拦 —");

    // #1604 起服务端启动不补 `equipment_meta`，空库是 0 档 —— 这一段要「当前档数 > 0」，
    // 所以由测试自己建 2×2 档（PATCH 是 upsert：没有行也能写进第一行）
    const prepared = await api("PATCH", "admin/equipment-meta", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        prefixRates: [1, 1.5],
        prefixLabels: ["精良", "传说"],
        prefixColors: [],
        suffixRates: [1, 1.5],
        suffixLabels: ["之力", "之魂"],
        suffixColors: [],
      },
    });
    check(prepared.code === 0, "准备：空库直接建出 2×2 档前后缀（PATCH = upsert）", `${prepared.status}/${prepared.message}`);

    const meta = await api("GET", "admin/equipment-meta", { token: adminToken, zoneId: ADMIN_ZONE });
    const prefixCount = ((meta.data && meta.data.prefixLabels) || []).length;
    const suffixCount = ((meta.data && meta.data.suffixLabels) || []).length;
    check(prefixCount > 0 && suffixCount > 0, "拿到当前档数（equipment_meta 有文案）", `${prefixCount}×${suffixCount}`);

    const combos = [];
    for (let suffix = 0; suffix < suffixCount; suffix++) {
      for (let prefix = 0; prefix < prefixCount; prefix++) combos.push({ prefix, suffix, key: "border-30135" });
    }

    // ① 只配 1 格：#1621 之前这里会被「缺了 N 个组合」拦住
    const oneCell = [{ prefix: 0, suffix: 0, key: "border-30135" }];
    const sparse = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: oneCell, customs: [], items: [{ key: "border-30135" }] },
    });
    check(sparse.code === 0 && sparse.data && sparse.data.assignments.length === 1, "只配 1 格也能保存（没配的组合 = 不显示边框）", `${sparse.status}/${sparse.message}`);
    const sparseRow = (sparse.data && sparse.data.assignments && sparse.data.assignments[0]) || {};
    check(sparseRow.prefix === 0 && sparseRow.suffix === 0 && sparseRow.key === "border-30135", "回读就是那一条（没替人补格、也没丢格）", JSON.stringify(sparse.data && sparse.data.assignments));

    // ② 把最后一格也清掉 = assignments 空数组（#1605 的「还没配」同一形态）
    const cleared = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [], items: [{ key: "border-30135" }] },
    });
    check(cleared.code === 0 && cleared.data && Array.isArray(cleared.data.assignments) && cleared.data.assignments.length === 0, "清除最后一格（空数组）能保存", `${cleared.status}/${cleared.message}`);

    // ③ 填满仍能存：稀疏是放宽，不是把整表弄坏
    const full = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: combos, customs: [], items: [{ key: "border-30135" }] },
    });
    check(full.code === 0 && full.data && full.data.assignments.length === combos.length, "棋盘填满后照样保存成功（引用 key 在清单里）", `${full.status}/${full.message}`);

    // ④ 形态仍然拦：同一组合重复 / 序号越界
    const duplicated = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [oneCell[0], oneCell[0]], customs: [], items: [{ key: "border-30135" }] },
    });
    check(duplicated.code !== 0 && /重复/.test(duplicated.message), "同一组合重复仍被拒", `${duplicated.status}/${duplicated.message}`);

    const outOfRange = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [{ prefix: prefixCount, suffix: 0, key: "border-30135" }], customs: [], items: [{ key: "border-30135" }] },
    });
    check(outOfRange.code !== 0 && /超出当前档数/.test(outOfRange.message), "越界组合仍被拒（档位缩了之后的老数据写不回去）", `${outOfRange.status}/${outOfRange.message}`);

    //#endregion

    //#region 五、另一页同一套口径

    console.log("— 五、详情背景页同一套口径 —");

    const bgSaved = await api("PATCH", "admin/equipment-backgrounds", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [], items: [{ key: "bg-16000" }] },
    });
    check(bgSaved.code === 0 && bgSaved.data && bgSaved.data.items.length === 1, "背景页空 assignments 也能保存", `${bgSaved.status}/${bgSaved.message}`);

    const bgSnap = await api("PATCH", "admin/equipment-backgrounds", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [{ equipment: "weapon_20", key: "bg-16000" }], items: [{ key: "bg-16000" }] },
    });
    check(bgSnap.code === 0 && bgSnap.data && bgSnap.data.customs.length === 1, "特殊装备绑定照常可写（引用已并入清单）", `${bgSnap.status}/${bgSnap.message}`);

    //#endregion

    finish("装备外观 e2e 全绿");
  } catch (error) {
    failures.push(`未捕获异常：${error && error.stack ? error.stack : error}`);
    finish("装备外观 e2e 失败");
  } finally {
    await app.close();
    fs.rmSync(RES_ROOT, { recursive: true, force: true });
  }
})();
