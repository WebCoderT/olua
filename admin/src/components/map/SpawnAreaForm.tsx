import { useEffect, useState } from "react";
import type { MapDetail, MapSpawnArea } from "../../api";
import { mapsApi, PERMISSION } from "../../api";
import { hasPermission } from "../../store/session";
import { toastSuccess } from "../../store/toast";
import { ConfirmDialog } from "../ConfirmDialog";
import { EntityPickButton } from "../entity/EntityPickButton";
import { entityOptions } from "../entity/catalog";
import { Modal } from "../Modal";
import { anyPickerOpen } from "../pickerStack";
import { Button, Field, Input, Notice } from "../ui";
import { tiledBoxOf, worldBoxOf, type DrawBox } from "./MapCanvas";

/**
 * 刷怪区表单（#667：管理端画完框就填它 / #852：加投放密度）
 *
 * ## 两种打开方式，同一份表单
 *
 * - **新建**：画布上拖完框 → 传 `draft`（Tiled 口径的矩形）；
 * - **编辑**：点图上已有的区域 → 传 `area`（服务端返回的世界坐标）。
 *
 * 两者的矩形都在这里被摊平成同一份「四至」显示，提交时统一换回世界坐标 —— 页面上不出现
 * 「这个框是刚画的、那个框是读库的」这种需要用户自己记住的差别。
 *
 * ## 数量与间隔（#1559）
 *
 * `min` / `max` / `刷新间隔` 三个数就是全部口径：每 N 秒（按**自然时间**对齐，30 秒 =
 * 每分钟 :00/:30，3600 秒 = 每个整点）检查一次 —— 存活数在 `min~max` 之间跳过，
 * 低于 `min` 就随机补到区间内；死掉的怪等下一个检查点清掉重刷。
 * 不再有峰谷 / 人数系数（用户 2026-11-30 拍板去掉），`min` / `max` 就是绝对值。
 *
 * ## 区域名
 *
 * 同图唯一（服务端 409）。新建时默认给一个没用过的「刷怪区 N」—— 让用户先从「名字」这道
 * 手续里解放出来，想改再改；重名不让提交，但**不偷偷改名**（偷偷改名会让人以为自己起的名字生效了）。
 */
export function SpawnAreaFormDialog({
  open,
  mapId,
  detail,
  area,
  draft,
  onClose,
  onSaved,
}: {
  open: boolean;
  mapId: string;
  detail: MapDetail;
  /** 编辑态：服务端已有的那一行 */
  area: MapSpawnArea | null;
  /** 新建态：画布上拖出来的框（Tiled 口径） */
  draft: DrawBox | null;
  onClose: () => void;
  /** 保存 / 删除成功后回调（上层据此刷新详情并提示） */
  onSaved: (message: string) => void;
}) {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  // 安全地图（类型 = 安全地图）不刷怪（#1157）：服务端建 / 改都会拒，这里先把「保存」锁住并说清原因
  const safeMap = detail.type === "0";
  const monsterOptions = entityOptions("monster");
  const [name, setName] = useState("");
  const [monsterKey, setMonsterKey] = useState("");
  const [minCount, setMinCount] = useState("0");
  const [count, setCount] = useState("1");
  const [refreshSec, setRefreshSec] = useState("30");
  const [saving, setSaving] = useState(false);
  const [askingDelete, setAskingDelete] = useState(false);

  /** 打开时按当前形态重置：名字给个没用过的默认值，怪物跟上次选的一样（连着画几个区多半是同一只怪） */
  useEffect(() => {
    if (!open) return;
    setName(area ? area.name : freeName(detail));
    setMonsterKey((previous) => area?.monsterKey ?? previous);
    setMinCount(String(area ? area.min : 0));
    setCount(String(area ? area.max : 1));
    setRefreshSec(String(area ? area.refreshSec : 30));
    setAskingDelete(false);
    // 只跟开合与目标区域走：把 name / detail 放进依赖会让「用户正在输入」被自己覆盖
  }, [open, area?.id, draft]);

  /** 当前矩形：编辑读库（世界坐标反算），新建用画布草稿 */
  const box = area ? tiledBoxOf(area) : draft;
  if (!open || !box) return null;
  const world = area ? { cx: area.cx, cy: area.cy, w: area.w, h: area.h } : worldBoxOf(box);

  const trimmed = name.trim();
  const minValue = Number(minCount);
  const countValue = Number(count);
  const refreshValue = Number(refreshSec);
  const minOk = Number.isInteger(minValue) && minValue >= 0 && minValue <= 200;
  const countOk = Number.isInteger(countValue) && countValue >= 1 && countValue <= 200;
  const refreshOk = Number.isInteger(refreshValue) && refreshValue >= 5 && refreshValue <= 86400;
  const rangeOk = minOk && countOk && minValue <= countValue;
  const nameTaken =
    !!detail.spawnAreas.find((item) => item.name.trim() === trimmed && item.id !== (area?.id ?? -1)) && trimmed !== "";
  const valid = trimmed !== "" && monsterKey !== "" && rangeOk && refreshOk && !nameTaken;

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      const body = {
        name: trimmed,
        monsterKey,
        min: Math.floor(minValue),
        count: Math.floor(countValue),
        refreshSec: Math.floor(refreshValue),
        ...world,
      };
      const saved = area
        ? await mapsApi.updateSpawnArea(mapId, String(area.id), body)
        : await mapsApi.createSpawnArea(mapId, body);
      const summary = `${saved.monsterLabel} ${saved.min}~${saved.max} 只 / ${saved.refreshSec} 秒`;
      toastSuccess(`刷怪区「${saved.name}」已${area ? "更新" : "新建"}：${summary}`);
      onSaved(`${area ? "已更新" : "已新建"}刷怪区「${saved.name}」—— ${summary}`);
    } catch {
      /* 错误已由请求层统一提示（越界 / 重名 / 怪不存在都有中文文案） */
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!area || saving) return;
    setSaving(true);
    try {
      await mapsApi.deleteSpawnArea(mapId, String(area.id));
      toastSuccess(`刷怪区「${area.name}」已删除`);
      onSaved(`已删除刷怪区「${area.name}」`);
    } catch {
      /* 同上 */
    } finally {
      setSaving(false);
      setAskingDelete(false);
    }
  };

  return (
    <>
      <Modal
        open
        title={area ? `刷怪区 #${area.id}「${area.name}」` : "新建刷怪区"}
        hint={
          area
            ? "整份覆盖：名字 / 怪物 / 数量 / 刷新间隔 / 位置尺寸一次提交。上限改小 1 秒内裁到位；下限与间隔在下一个检查点生效。"
            : "画布上拖出来的框已经带上位置与尺寸，这里只填「刷什么、几只、多久刷一次」。"
        }
        size="md"
        onClose={() => {
          // 怪物选择器叠在本弹窗上：关选择器不该顺手把关了一半的表单一起关掉
          if (!anyPickerOpen()) onClose();
        }}
        footer={
          <>
            {area ? (
              <Button variant="ghost" className="mr-auto text-ember-hi" disabled={saving} onClick={() => setAskingDelete(true)}>
                删除这个区
              </Button>
            ) : null}
            <Button variant="outline" disabled={saving} onClick={onClose}>
              取消
            </Button>
            <Button disabled={!valid || saving || !canWrite || safeMap} loading={saving} onClick={() => void submit()}>
              {area ? "保存改动" : "创建"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {safeMap ? (
            <Notice tone="warn" title="这张图是安全地图，不刷怪">
              类型是<b>安全地图</b>的图不允许配置怪物（服务端会拒），所以这里只能看、能删，不能保存。
              要在这张图上加怪，先到上面的「玩法配置」把<b>类型</b>改成野外 / Boss 地图再回来。
            </Notice>
          ) : null}
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface-2/40 px-3 py-2 text-[11px] text-ink-4 sm:grid-cols-4">
            <Info label="左上角（Tiled）" value={`${round(box.x)}, ${round(box.y)}`} />
            <Info label="尺寸（像素）" value={`${round(box.width)} × ${round(box.height)}`} />
            <Info label="世界中心" value={`${round(world.cx)}, ${round(world.cy)}`} />
            <Info
              label={area ? "当前配置" : "格数"}
              value={
                area
                  ? `${area.min}~${area.max} 只 / ${area.refreshSec}s`
                  : `约 ${Math.max(1, Math.round(box.width / (detail.tileWidth || 1)))} × ${Math.max(1, Math.round(box.height / (detail.tileHeight || 1)))}`
              }
            />
          </div>

          <Field label="区域名（同一张图内唯一）">
            <Input value={name} maxLength={24} placeholder="如：1号刷怪区" onChange={(event) => setName(event.target.value)} />
          </Field>
          {nameTaken ? <p className="-mt-1.5 text-[11px] text-ember-hi">这张图里已经有同名区域了，换一个名字</p> : null}

          <Field label="怪物">
            <EntityPickButton
              kind="monster"
              value={monsterKey}
              options={monsterOptions}
              pickerTitle="选择怪物"
              placeholder="点这里挑一只怪"
              hint="候选来自服务端 monsters 表（管理端可改数值，清单与客户端种子同源）"
              onChange={setMonsterKey}
            />
          </Field>

          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="最少几只（0 = 不保底）">
              <Input type="number" min={0} max={200} value={minCount} onChange={(event) => setMinCount(event.target.value)} />
            </Field>
            <Field label="最多几只（1~200）">
              <Input type="number" min={1} max={200} value={count} onChange={(event) => setCount(event.target.value)} />
            </Field>
            <Field label="刷新间隔（秒）">
              <Input
                type="number"
                min={5}
                max={86400}
                step={1}
                value={refreshSec}
                onChange={(event) => setRefreshSec(event.target.value)}
              />
            </Field>
          </div>
          {!minOk || !countOk ? (
            <p className="-mt-1.5 text-[11px] text-ember-hi">只数要是 0~200 的整数，最多至少 1 只</p>
          ) : !rangeOk ? (
            <p className="-mt-1.5 text-[11px] text-ember-hi">最少只数不能大于最多只数</p>
          ) : null}
          {!refreshOk ? (
            <p className="-mt-1.5 text-[11px] text-ember-hi">刷新间隔要是 5~86400 秒之间的整数（30 = 半分钟，3600 = 1 小时）</p>
          ) : null}

          <Notice tone="warn" title="怎么刷">
            每 <b>{refreshOk ? refreshValue : "N"}</b> 秒对齐检查一次（30 秒 = 每分钟 <b>:00 / :30</b>，
            3600 秒 = 每个<b>整点</b>；9:40 启动也是 10:00 才查）。到点时：存活数在{" "}
            <b>
              {minOk ? minValue : "min"}~{countOk ? countValue : "max"}
            </b>{" "}
            之间就跳过；低于下限就随机补到区间内；死掉的怪等这一拍清掉重刷。上限改小 1 秒内裁到位，
            下限与间隔在下一个检查点生效。
          </Notice>
        </div>
      </Modal>

      <ConfirmDialog
        open={askingDelete}
        title="删除这个刷怪区？"
        description={`「${area?.name ?? ""}」会立刻从库里删掉。场上这一区多出来的怪会在 1 秒内被裁掉（正在被打的会留到脱手），之后不再刷新。`}
        confirmText="删除"
        loading={saving}
        onConfirm={() => void remove()}
        onCancel={() => setAskingDelete(false)}
      />
    </>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-ink-5">{label}</p>
      <p className="mt-0.5 font-mono text-ink-3">{value}</p>
    </div>
  );
}

/**
 * 一个这张图还没用过的默认区域名（`刷怪区 1` / `刷怪区 2` …）
 */
function freeName(detail: MapDetail): string {
  const used = new Set(detail.spawnAreas.map((item) => item.name));
  for (let index = detail.spawnAreas.length + 1; index < detail.spawnAreas.length + 100; index += 1) {
    const candidate = `刷怪区 ${index}`;
    if (!used.has(candidate)) return candidate;
  }
  return `刷怪区 ${Date.now() % 1000}`;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
