import { useCallback, useEffect, useRef, useState } from "react";
import { titlesApi } from "../api";
import { Modal } from "./Modal";
import { Button, EmptyState, Spinner, tableClass, tdClass, thClass, theadClass } from "./ui";
import { toastSuccess } from "../store/toast";

/**
 * 称号成长列表一行
 *
 * `key` 是行 `id`（#1727 起称号没有等级号，id 只是身份）。
 * 表格里**不展示**它 —— 顺序由「顺序」列（拖动后的位置）说，编号对运营没有意义。
 */
interface GrowthItem {
  key: number;
  label: string;
}

/**
 * 称号成长列表弹窗（#239；战魂 起与军衔同口径不再有成长列表）
 *
 * 独立于主列表的「升级链」视图：**只负责拖动整行调顺序**（顺序只由 `upgrade_order` 决定）。
 * 升级消耗（绑定元宝 + 所需物品道具）自 #2379 起统一在称号编辑弹窗里配置
 * （`GameConfigDialog`），这里不重复改价 —— 一处显示一处改，免得两边不同步。
 * 数据在**每次打开时**现拉，弹窗自己管自己的状态，页面只负责开关。
 *
 * 权限：无 `gameConfig:write` 的观察员可以看顺序，拖动被禁用。
 */
export function GameGrowthListDialog({
  open,
  canWrite,
  onClose,
}: {
  open: boolean;
  canWrite: boolean;
  onClose: () => void;
}) {
  const [items, setItems] = useState<GrowthItem[]>([]);
  const [loading, setLoading] = useState(true);
  /** 正在拖动的行下标（dragstart 记下、drop 消费） */
  const dragFrom = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems((await titlesApi.upgradeList()).map((row) => ({ key: row.id, label: row.label })));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  // 每次打开都现拉一份（顺序可能在主列表编辑或上次弹窗后被改过）
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  /** 拖动落位：本地先换好顺序（乐观更新），再把整串顺序提交服务端；失败回滚重拉 */
  const handleDrop = async (to: number) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    if (from === null || from === to || !canWrite) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setItems(next);
    try {
      await titlesApi.reorderUpgradeList({ ids: next.map((item) => item.key) });
      toastSuccess("成长列表顺序已保存");
    } catch {
      await load();
    }
  };

  if (!open) return null;

  return (
    <Modal
      open
      size="lg"
      title="称号成长列表"
      hint={
        canWrite
          ? "拖动整行调整升级顺序；升级消耗（绑定元宝 + 所需道具）在称号编辑弹窗里配置。"
          : "当前角色没有「修改养成配置」权限：可以看顺序，不能拖动。"
      }
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onClose}>
          关闭
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {loading ? <Spinner /> : null}

        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>顺序</th>
                <th className={thClass}>名称</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr
                  key={item.key}
                  draggable={canWrite}
                  onDragStart={() => {
                    dragFrom.current = index;
                  }}
                  onDragOver={(event) => {
                    if (canWrite) event.preventDefault();
                  }}
                  onDrop={() => void handleDrop(index)}
                  className={`transition hover:bg-surface-4/30 ${canWrite ? "cursor-grab active:cursor-grabbing" : ""}`}
                >
                  <td className={`${tdClass} tabular-nums text-ink-4`}>{index + 1}</td>
                  <td className={tdClass}>
                    <span className="font-medium text-ink-1">{item.label}</span>
                  </td>
                  <td className={`${tdClass} text-right text-xs text-ink-6`}>
                    {canWrite ? "拖动整行调整顺序" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loading && items.length === 0 ? (
          <EmptyState
            title="成长列表还是空的"
            description="在称号列表里把某个称号的获得渠道改为「称号升级」，它就会出现在这里"
          />
        ) : null}
      </div>
    </Modal>
  );
}
