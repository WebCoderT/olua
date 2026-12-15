#!/usr/bin/env node
/**
 * 拆分第一批 · Redis Streams 通道 I/O 测试（不依赖真 Redis）
 *
 * 本地 Redis 3.x 不支持 Streams（XADD/XREADGROUP 是 5.0+），生产用 redis:7。
 * 这里 mock ioredis 客户端，验证 transport 的**消息格式与路由逻辑**：
 * A. publishFrame 写到 push:<channel>:<instanceId>，消息含 accountIds/json/seq
 * B. 不同实例/频道写到不同 key（区隔离的基础）
 * C. publishCommand 写 cmd:core，含 op/instanceId/accountId/channel/zoneId
 * D. consumeCommands 的 join/leave 维护 acct:instance 映射、消费后 ack
 * E. consumeFrames 按帧里 accountIds 回调、消费后 ack
 *
 * 用法：node server/test/test-push-transport-io.cjs（前置 npm run build）
 */
const { PushTransportService } = require("../dist/modules/realtime/push-transport.service");

let passed = 0;
let failed = 0;
function check(ok, label, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}`);
  } else {
    failed += 1;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}

/** 构造一个 mock ConfigService + mock Redis，注入到 service */
function makeService() {
  const config = {
    get: (key) => ({ realtimeSplit: true, redisUrl: "" })[key],
  };
  const service = new PushTransportService(config);
  const calls = { xadd: [], xack: [], hset: [], hdel: [], xreadgroup: [] };
  const hash = new Map();
  const mockRedis = {
    xgroup: async () => undefined,
    xadd: async (...args) => {
      calls.xadd.push(args);
      return "1-0";
    },
    xack: async (...args) => {
      calls.xack.push(args);
      return 1;
    },
    hset: async (key, field, value) => {
      calls.hset.push([key, field, value]);
      hash.set(field, value);
      return 1;
    },
    hdel: async (key, field) => {
      calls.hdel.push([key, field]);
      hash.delete(field);
      return 1;
    },
    xreadgroup: async (...args) => {
      calls.xreadgroup.push(args);
      return null;
    },
    on: () => undefined,
    quit: async () => undefined,
  };
  service.redis = mockRedis;
  createdServices.push(service);
  return { service, calls, hash, mockRedis };
}
const createdServices = [];

(async () => {
  try {
    console.log("— A/B. publishFrame 路由与格式 —");
    {
      const { service, calls } = makeService();
      await service.publishFrame("map", "z1-map-1", ["accA", "accB"], '{"type":"world"}');
      check(calls.xadd.length === 1, "写了一条 stream 消息");
      const [key, id, field, json] = calls.xadd[0];
      check(key === "push:map:z1-map-1", `key = push:map:z1-map-1（实际 ${key}）`);
      check(id === "*" && field === "msg", "xadd 用 * 与 msg 字段");
      const msg = JSON.parse(json);
      check(JSON.stringify(msg.accountIds) === '["accA","accB"]', "消息含 accountIds");
      check(msg.json === '{"type":"world"}' && msg.seq === 1, "消息含 json + seq");
    }
    {
      const { service, calls } = makeService();
      await service.publishFrame("map", "z1-map-1", ["a"], "{}");
      await service.publishFrame("combat", "z1-combat-1", ["a"], "{}");
      await service.publishFrame("map", "z2-map-1", ["a"], "{}");
      const keys = calls.xadd.map((c) => c[0]);
      check(new Set(keys).size === 3, "不同频道/实例/区写到不同 key（区隔离基础）", keys.join(","));
    }

    console.log("— C. publishCommand 格式 —");
    {
      const { service, calls } = makeService();
      await service.publishCommand({ op: "join", instanceId: "z1-self-1", accountId: "accA", channel: "self", zoneId: 1 });
      const [key, , , json] = calls.xadd[0];
      check(key === "cmd:core", "上行写 cmd:core");
      const msg = JSON.parse(json);
      check(msg.op === "join" && msg.zoneId === 1 && msg.channel === "self", "命令含 op/zoneId/channel");
    }

    console.log("— D. consumeCommands 映射维护与 ack —");
    {
      const { service, calls, hash, mockRedis } = makeService();
      const seen = [];
      // 让 xreadgroup 第一次返回两条命令，之后返回 null（停止循环用 setTimeout 打断）
      let served = false;
      mockRedis.xreadgroup = async () => {
        if (served) return null;
        served = true;
        return [
          [
            "cmd:core",
            [
              ["100-0", ["msg", JSON.stringify({ op: "join", instanceId: "z1-self-1", accountId: "accA", channel: "self", zoneId: 1 })]],
              ["101-0", ["msg", JSON.stringify({ op: "leave", instanceId: "z1-self-1", accountId: "accA", channel: "self" })]],
            ],
          ],
        ];
      };
      service.consumeCommands((cmd) => seen.push(cmd.op));
      await new Promise((r) => setTimeout(r, 100));
      check(seen.join(",") === "join,leave", "两条命令都交给 handler", seen.join(","));
      check(calls.xack.length === 2, "每条命令消费后 ack");
      check(!hash.has("accA"), "join 后 leave，账号→实例映射已清除");
    }

    console.log("— E. consumeFrames 按账号回调与 ack —");
    {
      const { service, calls, mockRedis } = makeService();
      const delivered = [];
      let served = false;
      mockRedis.xreadgroup = async () => {
        if (served) return null;
        served = true;
        return [["push:map:z1-map-1", [["200-0", ["msg", JSON.stringify({ accountIds: ["a", "b"], json: "{}", seq: 1 })]]]]];
      };
      service.consumeFrames("map", "z1-map-1", (msg) => delivered.push(msg));
      await new Promise((r) => setTimeout(r, 100));
      check(delivered.length === 1 && delivered[0].accountIds.join(",") === "a,b", "下行帧按 accountIds 回调");
      check(calls.xack.length === 1, "下行帧消费后 ack");
    }

    console.log("— F. kick 控制通道 —");
    {
      const { service, calls, mockRedis } = makeService();
      await service.publishControl("map", "z1-map-1", { op: "kick", accountId: "accX", code: 4003, reason: "被踢下线" });
      const [key, , , json] = calls.xadd[0];
      check(key === "ctrl:map:z1-map-1", "kick 写 ctrl:<channel>:<instance>");
      check(JSON.parse(json).op === "kick" && JSON.parse(json).code === 4003, "kick 消息含 op/code");

      const kicked = [];
      let served = false;
      mockRedis.xreadgroup = async () => {
        if (served) return null;
        served = true;
        return [["ctrl:map:z1-map-1", [["300-0", ["msg", JSON.stringify({ op: "kick", accountId: "accX", code: 4003, reason: "" })]]]]];
      };
      service.consumeControls("map", "z1-map-1", (ctrl) => kicked.push(ctrl));
      await new Promise((r) => setTimeout(r, 100));
      check(kicked.length === 1 && kicked[0].accountId === "accX", "推送进程收到 kick 回调");
      check(calls.xack.some((a) => a[0] === "ctrl:map:z1-map-1"), "kick 消费后 ack");
    }

    // 停掉所有消费循环（否则 setImmediate 空转，进程不退出）
    for (const service of createdServices) await service.onModuleDestroy();

    if (failed === 0) console.log(`\nPASS：Streams 通道 I/O（路由/格式/映射/ack/投递）全部通过（${passed} 项）。`);
    else console.log(`\n失败 ${failed} 项 / 通过 ${passed} 项`);
  } catch (error) {
    failed += 1;
    console.error("\n[ERROR]", error && error.stack ? error.stack : error);
  }
  if (failed > 0) process.exitCode = 1;
})();
