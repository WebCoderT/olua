#!/usr/bin/env node
/**
 * 弹窗骨架 prefab 化单测（#1386 第一期 DialogFrame；#1669 页脚并入外壳；#1673 页脚整体退役）
 *
 * A. prefab 结构：节点契约齐全（DialogFrame.ts 的 dialogFramePrefab.nodes 为单一真相，**只剩头部五件**）、
 *    组件在位（VectorPlate / DialogFrame / Draggable / FillRect / cc.Button）、引用完整；
 *    —— 注意**不锁**颜色/字号/位置精确值：外观归 prefab，编辑器里随便改（#1359 口径）
 * B. 接线：Game 的 dialogFramePrefab @property + 场景 uuid == prefab meta；createDialog 只写
 *    文案 / 尺寸（零样式覆写），行为接线在 DialogFrame.start()
 * C. 反证：节点名/组件 uuid 写错必须拿到空匹配（空串一律判失败）
 *
 * 用法：node client/tools/test-dialog-frame-prefab.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

try {
  const sceneText = read("assets/scenes/Game.scene");
  const game = read("assets/ui/Game.ts");
  const builder = read("assets/ui/helpers/parts/dialog-builder.ts");
  const frameComponent = read("assets/ui/components/dialogs/DialogFrame.ts");
  // #1857 批 4：几何重排 / onLoad 收进 DialogFrameBase，断言作用域随之扩到基类
  const frameBase = read("assets/ui/components/dialogs/DialogFrameBase.ts");

  // 契约节点名从 DialogFrame.ts 组件源码解析（#1895 自 configs/layout/dialogs/frame.ts 迁入；单一真相，测试不手抄节点名）
  const contractOf = (name) => {
    const m = new RegExp(`export const ${name} = \\{[\\s\\S]*?nodes: \\{([\\s\\S]*?)\\n  \\},`).exec(frameComponent);
    if (!m) throw new Error(`DialogFrame.ts 缺 ${name} 契约`);
    const entries = [...m[1].matchAll(/(\w+): ("[^"]+")/g)];
    return Object.fromEntries(entries.map(([_, k, v]) => [k, JSON.parse(v)]));
  };
  const dialogFrameContract = contractOf("dialogFramePrefab");
  // 只剩下头部四件（#1673 页脚整体退役；#1852 眉题按 design 铁律 2 删除）
  check(
    "dialogFramePrefab 契约四件",
    ["headDrag", "closeButton", "title", "titleRule"].every((k) => k in dialogFrameContract),
  );
  check(
    "dialogFramePrefab 契约不再含眉题（#1852）",
    !("eyebrow" in dialogFrameContract),
    "眉题回潮：design/olua-ui 32 份稿 0 处 .panel-eyebrow，铁律 2 要求整段删",
  );
  check(
    "dialogFramePrefab 契约不再含页脚四件（#1673）",
    !["foot", "footRule", "footLeft", "footRight"].some((k) => k in dialogFrameContract),
    "契约里还留着页脚键 = 生成器会重新长出 Foot 子树",
  );
  check("DialogFoot 组件与 prefab 都已删除（#1669）", !fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/DialogFoot.ts")) && !fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/prefabs/dialogs/DialogFoot.prefab")));

  const TYPES = {
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    draggable: compressUuid(JSON.parse(read("assets/ui/components/input/Draggable.ts.meta")).uuid),
    dialogFrame: compressUuid(JSON.parse(read("assets/ui/components/dialogs/DialogFrame.ts.meta")).uuid),
  };

  const loadPrefab = (name) => {
    const objs = flattenText(read(`assets/ui/prefabs/dialogs/${name}.prefab`));
    const meta = JSON.parse(read(`assets/ui/prefabs/dialogs/${name}.prefab.meta`));
    return { objs, meta };
  };

  // #1391：prefab 接线契约 —— 节点必有 PrefabInfo（_prefab）、组件必有 CompPrefabInfo（__prefab），
  // 且每个 Info 恰好被一个宿主引用。漏接线编辑器里打开看不出问题，一运行 instantiate 就崩 isChildOf；
  // 节点误带 __prefab / 一物二主（node 与组件共享 CompPrefabInfo）会让克隆错乱、组件 node 字段挂上非 Node 对象，同样崩。
  const checkWiring = (name, objs) => {
    const indegree = {};
    for (const [idx, o] of objs.entries()) {
      // flattenText 展开出来的文字节点来自 TextLabel.prefab（Info 在那边），不参与接线统计
      if (o.__textInstanceOf) continue;
      if (o.__type__ === "cc.Node") {
        check(`${name} 节点 ${o._name || idx} 无 __prefab`, !("__prefab" in o), "cc.Node 不该有 __prefab（那是组件专属，出现即引用错乱）");
        const info = o._prefab && objs[o._prefab.__id__];
        check(`${name} 节点 ${o._name || idx} 有 PrefabInfo`, !!info && info.__type__ === "cc.PrefabInfo" && !!info.fileId && info.root && info.asset, "节点缺 _prefab 接线（编辑器实例化会崩）");
        // #1398：children 只能指节点、components 只能指组件 —— 错位会让引擎把组件当子节点、节点当组件
        for (const c of o._children || []) {
          check(`${name} 节点 ${o._name || idx} children[${c.__id__}] 指向节点`, objs[c.__id__] && objs[c.__id__].__type__ === "cc.Node", "children 引用了非节点对象（克隆期错乱）");
        }
        for (const c of o._components || []) {
          const comp = objs[c.__id__];
          check(`${name} 节点 ${o._name || idx} components[${c.__id__}] 指向组件`, !!comp && comp.__type__ !== "cc.Node" && comp.__type__ !== "cc.Prefab" && comp.__type__ !== "cc.PrefabInfo" && comp.__type__ !== "cc.CompPrefabInfo" && "node" in comp, "components 引用了非组件对象（克隆期错乱）");
        }
        if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
      } else if (o.__type__ !== "cc.Prefab" && o.__type__ !== "cc.PrefabInfo" && o.__type__ !== "cc.CompPrefabInfo" && "node" in o) {
        // #1396：组件误带 _prefab（→PrefabInfo）会让 PrefabInfo 被节点与组件双重引用，
        // 克隆期把 PrefabInfo 当组件处理 → `obj.node.isChildOf is not a function`（DialogFoot 实测）
        check(`${name} 组件 ${o.__type__} 无 _prefab`, !("_prefab" in o), "cc.Component 不该有 _prefab（那是节点专属，出现即 PrefabInfo 双引用）");
        // #1398：组件的 node 只能指 cc.Node —— 指到组件自己（UITransform 也是 Component）
        // 会进引擎 isChildOf 分支 → `obj.node.isChildOf is not a function`（DialogFoot 实测）
        check(`${name} 组件 ${o.__type__} node 指向节点`, o.node && objs[o.node.__id__] && objs[o.node.__id__].__type__ === "cc.Node", "组件 node 引用了非节点对象（克隆期崩 isChildOf）");
        const info = o.__prefab && objs[o.__prefab.__id__];
        check(`${name} 组件 ${o.__type__} 有 CompPrefabInfo`, !!info && info.__type__ === "cc.CompPrefabInfo" && !!info.fileId, "组件缺 __prefab 接线（编辑器实例化会崩）");
        if (o.__prefab) indegree[o.__prefab.__id__] = (indegree[o.__prefab.__id__] || 0) + 1;
        if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
      }
    }
    for (const [idx, o] of objs.entries()) {
      // 嵌套实例（含文字实例）的 Info 归属由 `cc.PrefabInstance` 表达，展开后节点上已没有 `_prefab`
      if (o.__type__ === "cc.PrefabInfo" && o.instance) continue;
      if (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") {
        check(`${name} ${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用（必须恰好 1 个）`);
      }
    }
  };

  //#region A. prefab 结构

  console.log("\n— A. prefab 结构 —");

  {
    const { objs, meta } = loadPrefab("DialogFrame");
    const nodes = objs.filter((o) => o.__type__ === "cc.Node");
    const byName = (n) => nodes.find((x) => x._name === n);
    check("DialogFrame 有根节点", !!byName("DialogFrame") && !byName("DialogFrame")._parent);
    let bad = 0;
    for (const o of objs) {
      const walk = (v) => {
        if (!v || typeof v !== "object") return;
        if (Array.isArray(v)) return v.forEach(walk);
        if ("__id__" in v && typeof v.__id__ === "number" && (v.__id__ < 0 || v.__id__ >= objs.length)) bad++;
        Object.keys(v).forEach((k) => walk(v[k]));
      };
      walk(o);
    }
    check("DialogFrame 引用完整", bad === 0, `非法引用 ${bad} 处`);
    for (const [_, nodeName] of Object.entries(dialogFrameContract)) {
      check(`DialogFrame 子件 ${nodeName} 在位`, !!byName(nodeName), "契约节点缺失（prefab 改层级要同步 frame.ts）");
    }
    const types = objs.map((o) => o.__type__);
    check("DialogFrame 底板 = VectorPlate", types.includes(TYPES.vectorPlate));
    check("DialogFrame 编排组件在位", types.includes(TYPES.dialogFrame));
    check("DialogFrame 拖拽柄 = Draggable", types.includes(TYPES.draggable));
    check("DialogFrame 短金线 = FillRect", types.includes(TYPES.fillRect));
    check("DialogFrame 关闭键 = cc.Button", types.includes("cc.Button"));
    // @property 引用绑定齐全（引用字段非空 —— 走序列化绑定，不做名字查找）
    const comp = objs.find((o) => o.__type__ === TYPES.dialogFrame);
    check(
      "DialogFrame 组件四件引用已绑定（头部四件）",
      ["headDrag", "closeButtonNode", "titleLabel", "titleRule"].every(
        (k) => comp[k] && typeof comp[k].__id__ === "number",
      ),
      "组件引用字段缺失（prefab 里没绑上）",
    );
    check("DialogFrame 已无眉题字段（#1852）", !("eyebrowLabel" in comp) && !objs.some((o) => o && o.__type__ === "cc.Node" && o._name === "Eyebrow"), "眉题节点 / 字段回潮");
    // #1673：页脚整块退役 —— 组件上不该再有 foot* 字段、prefab 里不该再有 Foot* 节点
    check(
      "DialogFrame 组件不再有 foot 字段（#1673）",
      !["foot", "footRule", "footLeftLabel", "footRightLabel", "footTextWidth"].some((k) => k in comp),
      "组件还留着页脚字段 = 页脚没退役干净",
    );
    check(
      "DialogFrame.prefab 不再有 Foot* 节点（#1673）",
      !nodes.some((n) => /^Foot/.test(n._name ?? "")),
      nodes.filter((n) => /^Foot/.test(n._name ?? "")).map((n) => n._name).join(" / "),
    );
    check("DialogFrame 组件无空引用", !JSON.stringify(comp).includes('"__id__": null'));
    // #1391：节点必须有 PrefabInfo、组件必须有 CompPrefabInfo（漏接线 = 编辑器一运行 instantiate 就崩 isChildOf）
    // 且每个 PrefabInfo/CompPrefabInfo 恰好被一个宿主引用（一物二主 = 克隆错乱，node/组件共享 CompPrefabInfo 同样崩）
    checkWiring("DialogFrame", objs, dialogFrameContract);
  }

  //#endregion

  //#region B. 接线

  console.log("\n— B. 接线（Game 注入 + 零样式覆写）—");

  check("Game 有 dialogFramePrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*dialogFramePrefab/.test(game));
  check("Game 有 dialogFootPrefab @property（已删，#1669）", !/dialogFootPrefab/.test(game), "页脚并入外壳后不该再单独注入");
  check("Game start 注入 DialogFrame.setPrefab", /DialogFrame\.setPrefab\(this\.dialogFramePrefab\)/.test(game));

  for (const [field, prefabName] of [["dialogFramePrefab", "DialogFrame"]]) {
    const sceneMatch = new RegExp(`"${field}": \\{\\s*\n\\s*"__uuid__": "([0-9a-f-]+)"`).exec(sceneText);
    check(`Game.scene 注入 ${field}`, !!sceneMatch, "场景里没绑 prefab 引用");
    if (sceneMatch) {
      const metaUuid = JSON.parse(read(`assets/ui/prefabs/dialogs/${prefabName}.prefab.meta`)).uuid;
      check(`${field} 场景 uuid == prefab meta`, sceneMatch[1] === metaUuid, `${sceneMatch[1]} ≠ ${metaUuid}`);
    }
  }

  // 零样式覆写（#1359 口径：prefab 为准，代码只写文案与尺寸）
  const createDialogBody = builder.split("export function createDialog(")[1]?.split("\n  }")[0] ?? "";
  check("createDialog 用 instantiate 实例化 prefab", /instantiate\(prefab\)/.test(createDialogBody), "骨架必须来自 prefab，不许再手拼节点");
  // #2202：统一内嵌壳后，createDialog 只建空宿主 + 写尺寸；标题与外观由内嵌 DialogFrame 承载
  check("createDialog 只写宿主尺寸", /setContentSize\(size\.width, size\.height\)/.test(createDialogBody));
  check("createDialog 不再写眉题（#1852）", !/setEyebrow|eyebrow/.test(createDialogBody), "眉题回潮");
  check("createDialog 不再碰样式", !/createLabel|addComponent\(Graphics\)|fillColor|fontSize/.test(createDialogBody), "工厂里出现样式调用 = 双路径回潮");
  check("createDialog 未注入空宿主时抛错", /getHostPrefab\(\)/.test(createDialogBody) && /throw new Error/.test(createDialogBody), "prefab 未注入必须当场暴露，不许静默兜底");
  check("createDialogFoot 已删（页脚并入外壳）", !/export function createDialogFoot/.test(builder));
  // #1673：页脚整体退役 —— createDialog 回到 5 参，不再有 footTexts 这第六个参数
  check(
    "createDialog 已无 footTexts 参数（#1673）",
    !/footTexts/.test(builder) && !/setFootTexts/.test(frameComponent),
    "工厂 / 外壳组件里还能搜到 footTexts = 页脚没退役干净",
  );
  check(
    "createDialog 签名为 4 参（#1852 去掉 eyebrow；#1863 缺省尺寸 = DIALOG_FRAME_SIZE）",
    /export function createDialog\(name: string, title: string, position: Vec2 = new Vec2\(\), size: Size = DIALOG_FRAME_SIZE\)/.test(
      builder,
    ),
    "签名里还有多余参数（或参数顺序变了）",
  );
  check("createDialogBg 已删（骨架工厂只剩 prefab 一条路径）", !/function createDialogBg/.test(builder));
  check("bindDialogRaiseOnPress 由 DialogBehavior re-export（无循环依赖）", /export \{ bindDialogRaiseOnPress \} from "\.\.\/\.\.\/utils\/input\/DialogBehavior"/.test(builder));
  // 行为接线在组件 start()（编辑器 executeInEditMode 不跑 start）
  check("DialogFrame 继承 DialogFrameBase（#1857 批 4）", /extends DialogFrameBase/.test(frameComponent));
  check("摆位在基类 onLoad、行为在子类 start", /protected onLoad\(\)[\s\S]*?relayout\(\)/.test(frameBase) && /protected start\(\)[\s\S]*?blockClickThrough/.test(frameComponent));

  //#endregion

  //#region C. 反证（断言写错必须红，防止假绿）

  console.log("\n— C. 反证 —");

  const prefabTypes = loadPrefab("DialogFrame").objs.map((o) => o.__type__);
  check("反证：不存在的组件 uuid 判不出（compressUuid 正确性）", !prefabTypes.includes(compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约解析写错拿不到节点", !(() => {
    const nodes = loadPrefab("DialogFrame").objs.filter((o) => o.__type__ === "cc.Node");
    return nodes.find((x) => x._name === "不存在的节点名");
  })());
  const badSplit = builder.split("export function createDialogNonexistent(")[1]?.split("\n  }")[0] ?? "";
  check("反证：源码切分写错拿到空串（空串一律判失败）", badSplit === "");

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：弹窗骨架 prefab 化（DialogFrame，头部五件、页脚已退役）结构、接线、反证全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
