#!/usr/bin/env node
/**
 * 弹窗宿主根节点（#2202）：所有标准弹窗统一「本体 prefab 自带 DialogFrame」后，
 * 运行时不再实例化 DialogFrame.prefab 当外壳，只实例化这份空宿主承载本体。
 *
 * 宿主只带 UITransform：摆位 / 尺寸由 createDialog 按弹窗配置写入，
 * 外观零像素 —— 深色底板、标题、关闭键全在本体 prefab 内嵌的 DialogFrame 里。
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder } = require("./lib/prefab-builder.cjs");

const NAME = "DialogHost";
const UUID = "d3f41c2e-7a6b-4c8d-9e21-0b5a6f7c8d90";
const ASSETS = path.resolve(__dirname, "../assets");
const PREFAB_REL = "ui/prefabs/dialogs/DialogHost.prefab";

const b = new PrefabBuilder(NAME);
const root = b.group(NAME, null, { w: 600, h: 460 });
// 静态 body 槽（#2298）：运行时只取此节点并往里挂内容，不再 new Node 拼节点树。
b.group("dialog_body", root, { w: 0, h: 0 });
b.finish(path.dirname(PREFAB_REL));

const metaPath = path.join(ASSETS, `${PREFAB_REL}.meta`);
if (!fs.existsSync(metaPath)) {
  fs.writeFileSync(
    metaPath,
    JSON.stringify(
      {
        ver: "1.1.50",
        importer: "prefab",
        imported: true,
        uuid: UUID,
        files: [".json"],
        subMetas: {},
        userData: { syncNodeName: NAME },
      },
      null,
      2,
    ) + "\n",
  );
}
console.log(`生成 ${PREFAB_REL}（meta uuid ${UUID}）`);
