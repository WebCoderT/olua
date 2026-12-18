#!/usr/bin/env node
/**
 * MonsterInfoPanel 头像框 prefab 化的守点（#2213 P0）
 *
 * 头像框几何 / 圆角 / 描边色 / 内缩底是静态件，必须烘进 prefab 的 GlassPanel 实例；
 * TS 只写动态文本 / 切 active / 绑数据，不 addComponent(Graphics) 现画框。
 * 血条填充宽随血量变，改由 prefab 上的 VectorBarFill 组件载体按 View 喂的比例重画（本守点反证它没被一起删掉）。
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
/** 只断言代码，剥掉注释，避免历史说明里的旧写法误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  const ts = code(read("assets/ui/components/hud/MonsterInfoPanelView.ts"));
  const objs = JSON.parse(read("assets/ui/prefabs/hud/MonsterInfoPanel.prefab"));
  const glassMeta = JSON.parse(read("assets/ui/prefabs/lib/GlassPanel.prefab.meta"));
  const generator = code(read("tools/gen-monster-info-panel-prefab.cjs"));

  // ── 1. 运行时零静态几何：Graphics / paintAvatarFrame / avatarBorder 全清零
  check(!/\bGraphics\b/.test(ts), "MonsterInfoPanelView 不再 import / 使用 Graphics");
  check(!/addComponent\(\s*Graphics\s*\)/.test(ts), "没有 addComponent(Graphics)");
  check(!/paintAvatarFrame/.test(ts), "paintAvatarFrame 已删除");
  check(!/avatarBorder/.test(ts), "avatarBorder 字段已从组件删除（真相源在 prefab）");
  check(!/roundRect\(|\.fillColor\s*=|\.color\s*=|setContentSize\(|setAnchor|fontSize\s*=/.test(ts), "TS 不写静态几何 / 颜色 / 字号");

  // 2. 动态血条绘制仍保留（白名单：填充宽随血量变，但几何/配色来自 prefab）
  check(!/createVectorBar|createHpBar/.test(ts), "血条不再走运行时拼装工厂");
  check(/VectorBarFill/.test(ts) && /this\.hpFill\?\.setFill\(rate\)/.test(ts) && /this\.pendingRate = rate/.test(ts), "setHp 仍驱动 VectorBarFill 液面");

  // 3. 业务接口与 @property 不变
  check(/public avatarFrameNode: Node \| null/.test(ts), "avatarFrameNode @property 保留");
  const isComplete = ts.match(/isComplete\(\): boolean \{[\s\S]*?\n  \}/);
  check(Boolean(isComplete) && /this\.avatarFrameNode/.test(isComplete[0]), "isComplete 仍校验头像框节点");
  check(/public setMonster\(/.test(ts) && /public setAvatar\(/.test(ts) && /public setHp\(/.test(ts), "setMonster / setAvatar / setHp 接口不变");

  // 4. prefab 静态件：头像框下有 GlassPanel 嵌套实例，圆角 / 描边色 / 内缩底全部序列化
  const frameId = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === "MonsterAvatarFrame");
  check(frameId >= 0, "prefab 有 MonsterAvatarFrame 节点");
  const view = objs.find((o) => o && "avatarFrameNode" in o && "hpFill" in o);
  check(Boolean(view) && view.avatarFrameNode.__id__ === frameId, "avatarFrameNode 仍指向头像框节点");
  check(Boolean(view) && !("avatarBorder" in view), "prefab 组件不再序列化 avatarBorder");

  const frame = objs[frameId];
  // Cocos 编辑器保存后，嵌套实例根节点的真名在 propertyOverrides 的 `_name`（节点自身 _name 缺省）
  const nameOf = (id) => {
    const node = objs[id];
    if (node?._name) return node._name;
    const info = node?._prefab && objs[node._prefab.__id__];
    const inst = info?.instance && objs[info.instance.__id__];
    return (inst?.propertyOverrides ?? [])
      .map((r) => objs[r.__id__])
      .find((o) => o?.propertyPath?.[0] === "_name")?.value;
  };
  const childIdOf = (name) => (frame?._children ?? []).map((r) => r.__id__).find((id) => nameOf(id) === name);
  const plateId = childIdOf("MonsterAvatarFramePlate");
  const picId = childIdOf("MonsterAvatarPic");
  check(plateId !== undefined, "头像框节点下有静态 GlassPanel 底板");
  check(plateId !== undefined && picId !== undefined && (frame?._children ?? [])[0]?.__id__ === plateId && frame._children[1]?.__id__ === picId,
    "底板先画、头像贴图叠在其上（子节点顺序 = 渲染顺序）");

  if (plateId !== undefined) {
    const info = objs[plateId]._prefab && objs[objs[plateId]._prefab.__id__];
    check(info?.asset?.__uuid__ === glassMeta.uuid, "底板是 lib/GlassPanel 嵌套实例");
    const inst = info?.instance && objs[info.instance.__id__];
    const overrides = (inst?.propertyOverrides ?? []).map((r) => objs[r.__id__]);
    const valueOf = (p) => overrides.find((o) => o && o.propertyPath?.join(".") === p)?.value;
    const size = valueOf("_contentSize");
    const fill = valueOf("fill");
    const border = valueOf("border");
    check(valueOf("_name") === "MonsterAvatarFramePlate", "底板实例名已序列化");
    check(size?.width === 56 && size?.height === 64, "底板尺寸 = 头像框尺寸（56×64）");
    check(fill?.r === 25 && fill?.g === 18 && fill?.b === 9 && fill?.a === 255, "内缩底已烘进 prefab（surface[2]）");
    check(border?.r === 198 && border?.g === 58 && border?.b === 32 && border?.a === 128, "描边色已烘进 prefab（半透明朱红）");
    check(valueOf("radius") === 4, "圆角已烘进 prefab（radius.r2）");

    const root = objs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const rootInfo = root && objs[root._prefab.__id__];
    check(rootInfo?.nestedPrefabInstanceRoots?.some((r) => r.__id__ === plateId), "底板登记在根 nestedPrefabInstanceRoots");
  }

  // 5. prefab 引用无 dangling
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < objs.length;
  let dangling = 0;
  objs.forEach((o) => {
    if (!o) return;
    Object.keys(o).forEach((k) => {
      const v = o[k];
      if (v && typeof v === "object" && "__id__" in v && !valid(v)) dangling += 1;
    });
    for (const k of ["_children", "_components"]) {
      (o[k] ?? []).forEach((r) => { if (!valid(r)) dangling += 1; });
    }
  });
  check(dangling === 0, "prefab 0 dangling 引用");

  // 6. 幂等生成器接线
  const gen = code(read("tools/gen-monster-info-panel-prefab.cjs"));
  check(/patch\.load\(PREFAB\)/.test(gen) && /patch\.hasChild\(/.test(gen), "生成器按节点判重，重跑不追加");
  check(/b\.instance\(frameId/.test(gen) && /index:\s*0/.test(gen), "生成器挂 GlassPanel 实例且底板排第一");
  check(/delete rootComp\.avatarBorder/.test(gen) && /patch\.commit\(ctx\)/.test(gen), "生成器删旧字段并落盘");

  if (failures === 0) {
    console.log("PASS：头像框静态件烘进 prefab / TS 零 Graphics 画框 / 血条动态绘制保留。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
