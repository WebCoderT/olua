import { useEffect, useRef, useState } from "react";
import type { EquipmentListItem } from "../api";
import {
  cachedImage,
  drawInLayer,
  IN_SLOT_HEIGHT,
  IN_SLOT_WIDTH,
  inGeometryOf,
  loadSavedInAligns,
  roleOf,
  type SavedAligns,
} from "./equipmentPreview";
import { Modal } from "./Modal";
import { Button, Notice } from "./ui";

/**
 * 装备内观预览弹窗（装备配置列表「内观」按钮）
 *
 * 按角色弹窗 `in_show_slot`（200×260，原点 = 框底中点、y 向上）的真实坐标把
 * **裸模 + 装备内观静态图**叠起来画，几何取自 `equip_in_aligns` 覆写（没有则装备行出厂值），
 * 与客户端 `RoleInShowView` /「内观对齐」工作台同一口径 —— 看到的就是游戏内观。
 * 几何、帧序与绘制全部复用 `equipmentPreview.ts`（卡片与外观弹窗共用一份）。
 */
const CANVAS_SCALE = 1.5;

export function EquipmentInShowPreview({
  item,
  onClose,
}: {
  item: EquipmentListItem | null;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [saved, setSaved] = useState<SavedAligns>({ in: {}, out: {} });
  const [bodyImage, setBodyImage] = useState<HTMLImageElement | null>(null);
  const [clothImage, setClothImage] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState("");
  const [showBody, setShowBody] = useState(true);

  const role = item ? roleOf(item.sex) : null;
  const geo = item && role ? inGeometryOf(item, saved, role) : null;

  /** 已保存的对齐覆写（含 role:1 / role:2 裸模）：与客户端快照同源 */
  useEffect(() => {
    if (!item) return;
    let cancelled = false;
    loadSavedInAligns()
      .then((savedIn) => {
        if (!cancelled) setSaved({ in: savedIn, out: {} });
      })
      .catch(() => {
        /* 读不到覆写就退回装备行出厂几何；错误已由请求层统一提示 */
      });
    return () => {
      cancelled = true;
    };
  }, [item]);

  /** 加载裸模与本件内观静态图 */
  useEffect(() => {
    setError("");
    setBodyImage(null);
    setClothImage(null);
    if (!item || !role) return;
    let cancelled = false;
    void Promise.all([cachedImage(role.in), cachedImage(item.inAtlas)]).then(([body, cloth]) => {
      if (cancelled) return;
      setBodyImage(body);
      setClothImage(cloth);
      setError(item.inAtlas && !cloth ? `读取内观图片失败：${item.inAtlas}.png` : "");
    });
    return () => {
      cancelled = true;
    };
  }, [item, role?.in]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !geo) return;
    canvas.width = IN_SLOT_WIDTH * CANVAS_SCALE;
    canvas.height = IN_SLOT_HEIGHT * CANVAS_SCALE;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (showBody && bodyImage) drawInLayer(ctx, bodyImage, geo.roleGeo, CANVAS_SCALE);
    if (clothImage) drawInLayer(ctx, clothImage, geo.itemGeo, CANVAS_SCALE);
  }, [bodyImage, clothImage, geo, showBody]);

  if (!item || !role || !geo) return null;

  return (
    <Modal
      open
      title={<>内观预览 · {item.label}</>}
      hint="按角色弹窗 200×260 显示区与当前内观几何绘制（含后台对齐覆写）；几何可在「内观对齐」工作台调整。"
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => setShowBody((current) => !current)}
            disabled={!bodyImage}
          >
            {showBody ? "隐藏裸模" : "显示裸模"}
          </Button>
          <Button onClick={onClose}>关闭</Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-3">
        {!item.inAtlas ? (
          <Notice tone="warn">这件装备没有配置内观图片（inAtlas 为空）。</Notice>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={`${item.label} 内观预览`}
              className="rounded border border-line-strong bg-surface-0"
              style={{ width: IN_SLOT_WIDTH * CANVAS_SCALE, height: IN_SLOT_HEIGHT * CANVAS_SCALE, imageRendering: "pixelated" }}
            />
            {error ? <Notice tone="ember">{error}</Notice> : null}
          </>
        )}
        <div className="w-full text-center text-xs text-ink-4">
          <div className="font-mono text-ink-3">{item.inAtlas ? `${item.inAtlas}.png` : "—"}</div>
          <div className="mt-1">
            缩放 {geo.itemGeo.inScaleX} × {geo.itemGeo.inScaleY} · 位置 ({geo.itemGeo.inPosition[0]}, {geo.itemGeo.inPosition[1]}) · 对照{role.id === "2" ? "女" : "男"}裸模
          </div>
        </div>
      </div>
    </Modal>
  );
}
