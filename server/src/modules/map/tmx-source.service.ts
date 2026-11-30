import { Injectable } from "@nestjs/common";
import { existsSync, copyFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BizCode } from "../../common/constants/biz-code";
import { BizException } from "../../common/errors/biz.exception";
import { parseTmxLayers, readAttribute } from "./tmx-parse.util";

/** 单张 TMX 解析结果（maps 行的几何六列 + content JSON 原文） */
export interface TmxGeometry {
  grid_cols: number;
  grid_rows: number;
  tile_width: number;
  tile_height: number;
  pixel_width: number;
  pixel_height: number;
  content: string;
}

/** map 目录清单项（管理端 TMX / 预览图下拉的数据源） */
export interface MapResourceItem {
  id: string;
  hasPreview: boolean;
  width: number;
  height: number;
}

/**
 * map 目录 TMX 资源扫描与解析（#1446）
 *
 * 管理端新建 / 修改地图时选「TMX 文件 + 预览图」，默认地址必须是资源根下的 **`map/`**
 * 子目录（用户 2026-11-29 拍板）。资源根与 #1439 传送动画、装备外观扫盘同一口径：
 * `EQUIPMENT_APPEARANCE_RES_DIR`（compose 把 `game/resources` 挂进容器，本地缺省取隔壁
 * `client/assets/resources`）；另给 `MAP_RESOURCES_DIR` 一个单独覆盖口（e2e 用临时
 * fixture 目录，不污染真实资源）。
 *
 * TMX 解析与 `tools/import-map-resources.cjs` **同口径**（正则读原文，不用引擎解析 ——
 * 引擎会丢对象类并翻转 y）：`<map>` 头出几何六列，`<layer>` / `<imagelayer>` 出图层结构
 * （`content = { layers, groups: [] }`，#676 起对象组恒空）。两边都要改时一起改，防漂移。
 *
 * 预览图取图口径在客户端 `images.ts` 的 `mapPreviewImage`：固定 `map/<id>/preview.jpg`，
 * 所以「选预览图」= 把选中的 `map/<from>/preview.jpg` 复制覆盖到目标目录（不做上传，
 * map 目录由部署侧放置）。
 */
@Injectable()
export class TmxSourceService {
  /** map 资源根目录（`MAP_RESOURCES_DIR` > `EQUIPMENT_APPEARANCE_RES_DIR` > 本地缺省） */
  private mapRoot(): string {
    const root =
      process.env.MAP_RESOURCES_DIR?.trim() ||
      process.env.EQUIPMENT_APPEARANCE_RES_DIR?.trim() ||
      join(process.cwd(), "..", "client", "assets", "resources");
    return join(root, "map");
  }

  private requireRoot(): string {
    const root = this.mapRoot();
    if (!existsSync(root)) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `地图资源目录读不到：${root} —— 用环境变量 MAP_RESOURCES_DIR（或 EQUIPMENT_APPEARANCE_RES_DIR）` +
          `把它指到带 map/ 子目录的资源根（本地开发缺省就是 ../client/assets/resources；线上由 compose 把 game/resources 挂进容器）`,
      );
    }
    return root;
  }

  /**
   * map 目录下的可选 TMX 清单（纯数字目录 + `<id>.tmx`，与导入工具同一过滤口径）
   *
   * 每次现扫现读 —— 目录由部署侧放置，起服后再放进去的 TMX 也要能被看到。
   */
  listTmx(): { root: string; list: MapResourceItem[] } {
    const root = this.requireRoot();
    let dirs: string[];
    try {
      dirs = readdirSync(root, { withFileTypes: true })
        .filter((item) => item.isDirectory())
        .map((item) => item.name)
        .filter((name) => /^\d+$/.test(name))
        .sort((a, b) => Number(a) - Number(b));
    } catch {
      throw new BizException(BizCode.PARAM_INVALID, `地图资源目录读不到：${root}（可能被移走或权限不足）`);
    }
    const list: MapResourceItem[] = [];
    for (const id of dirs) {
      const parsed = this.tryParse(root, id);
      if (!parsed) continue; // 没有 <id>.tmx 的目录（prefab / icon 之类的资源子目录）不进清单
      list.push({
        id,
        hasPreview: existsSync(join(root, id, "preview.jpg")),
        width: parsed.pixel_width,
        height: parsed.pixel_height,
      });
    }
    return { root, list };
  }

  /** 要求 tmxId 在清单里（给 createMap / changeResources 用，中文点名缺什么） */
  requireTmxId(tmxId: string): TmxGeometry {
    const root = this.requireRoot();
    const parsed = this.tryParse(root, tmxId);
    if (!parsed) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `map 目录里没有可解析的 TMX：${root}/${tmxId}/${tmxId}.tmx —— 只能选资源清单（GET /admin/maps/resources）里列出的目录`,
      );
    }
    return parsed;
  }

  /** 解析一张 TMX（找不到 / 头部不完整返回 null，清单扫描容忍坏文件） */
  parse(tmxId: string): TmxGeometry | null {
    return this.tryParse(this.requireRoot(), tmxId);
  }

  /**
   * 换预览图：把 `map/<fromId>/preview.jpg` 复制覆盖到 `map/<targetId>/preview.jpg`
   *
   * 覆盖会影响共用该目录的其它派生图 —— 调用方负责在日志里说明。
   */
  copyPreview(fromId: string, targetId: string): void {
    const root = this.requireRoot();
    const from = join(root, fromId, "preview.jpg");
    if (!existsSync(from)) {
      throw new BizException(BizCode.PARAM_INVALID, `预览图不存在：${from} —— 只能选资源清单里带预览图的目录`);
    }
    mkdirSync(join(root, targetId), { recursive: true });
    copyFileSync(from, join(root, targetId, "preview.jpg"));
  }

  /** 单张解析（容忍坏文件：跳过而不是 500，清单要能把健康的 TMX 列出来） */
  private tryParse(root: string, id: string): TmxGeometry | null {
    const tmxPath = join(root, id, `${id}.tmx`);
    let xml: string;
    try {
      xml = readFileSync(tmxPath, "utf8");
    } catch {
      return null;
    }
    const mapTag = /<map\b([^>]*)>/.exec(xml);
    if (!mapTag) return null;
    const cols = Number(readAttribute(mapTag[1], "width")) || 0;
    const rows = Number(readAttribute(mapTag[1], "height")) || 0;
    const tileW = Number(readAttribute(mapTag[1], "tilewidth")) || 0;
    const tileH = Number(readAttribute(mapTag[1], "tileheight")) || 0;
    if (cols <= 0 || rows <= 0 || tileW <= 0 || tileH <= 0) return null;
    // 与 tools/import-map-resources.cjs 同口径：只收图层结构，groups 恒空（#676）
    return {
      grid_cols: cols,
      grid_rows: rows,
      tile_width: tileW,
      tile_height: tileH,
      pixel_width: cols * tileW,
      pixel_height: rows * tileH,
      content: JSON.stringify({ layers: parseTmxLayers(xml), groups: [] }),
    };
  }
}
