/**
 * TMX 原文解析（正则读，不用引擎 —— 引擎会丢对象类并翻转 y）
 *
 * 与 `tools/import-map-resources.cjs` **同口径**（#1446）：函数体逐行照搬自该工具的
 * `readXmlAttribute` / `parseLayers`，两边都要改时一起改，防漂移。工具只在本机跑
 * （写 `config-sync.sql`），这份在服务端跑（管理端选 TMX 即时解析）。
 */

/** 读取 XML 标签的属性值（属性名前要求空白或开头，避免命中 xxxname 这类后缀同名的属性） */
export function readAttribute(attributes: string, name: string): string {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(attributes);
  return match ? match[1] : "";
}

/**
 * 图层结构（管理端地图页的只读视图）
 *
 * - 瓦片图层 `<layer>`：只取结构（名字 / 格数），`<data>` 里的几万个 gid 对管理端没有意义；
 * - 图像图层 `<imagelayer>`（#1150）：真彩地图的底图是分页大图，取名字 / 像素尺寸 / 偏移。
 *   带上 `type: "image"` 让读方知道 `width/height` 是像素不是格数。
 */
export function parseTmxLayers(xml: string): Record<string, unknown>[] {
  const layers: Record<string, unknown>[] = [];
  const pattern = /<layer\b([^>]*)>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) {
    const attributes = match[1];
    if (/\/\s*$/.test(attributes)) continue;
    layers.push({
      name: readAttribute(attributes, "name"),
      width: Number(readAttribute(attributes, "width")) || 0,
      height: Number(readAttribute(attributes, "height")) || 0,
    });
  }
  const imagePattern = /<imagelayer\b([^>]*)>([\s\S]*?)<\/imagelayer>/g;
  while ((match = imagePattern.exec(xml))) {
    const attributes = match[1];
    const imageTag = /<image\b([^>]*)\/?>/.exec(match[2]);
    if (!imageTag) continue;
    layers.push({
      name: readAttribute(attributes, "name"),
      type: "image",
      width: Number(readAttribute(imageTag[1], "width")) || 0,
      height: Number(readAttribute(imageTag[1], "height")) || 0,
      offsetX: Number(readAttribute(attributes, "offsetx")) || 0,
      offsetY: Number(readAttribute(attributes, "offsety")) || 0,
      source: readAttribute(imageTag[1], "source"),
    });
  }
  return layers;
}
