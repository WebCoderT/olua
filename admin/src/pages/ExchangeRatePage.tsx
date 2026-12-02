import { useEffect, useState } from "react";
import { exchangeRateApi, PERMISSION } from "../api";
import type { ExchangeRate } from "../api";
import { PageHeader } from "../components/PageHeader";
import { Button, Card, Field, Input, Spinner } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastError, toastSuccess } from "../store/toast";

/** 兑换比例上限（与服务端 `EXCHANGE_RATE_MAX` 对齐，只做输入框提示） */
const RATE_MAX = 1_000_000;

/**
 * 人民币 → 绑定元宝兑换比例（#1798）
 *
 * 全服单行设置：`1 元 = N 绑定元宝`。红包使用结算**现读库**（不进运行时缓存），
 * 所以这里保存成功的下一发红包立刻按新比例到账 —— 没有「生效时间」可言。
 *
 * 空表（`configured = false`）是合法状态：红包接口会明确报 20044
 * 「兑换比例还没配置」，而不是静默按 1:1 兜底 —— 资金路径不许有隐含默认值。
 */
export function ExchangeRatePage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState<ExchangeRate | null>(null);
  /** 输入框用字符串承载：空输入 = 还没想好，提交时统一校验 */
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await exchangeRateApi.get();
        if (cancelled) return;
        setCurrent(data);
        setDraft(data.configured ? String(data.bindGoldPerYuan) : "");
      } catch {
        /* 错误已由请求层统一提示 */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const parsed = Math.floor(Number(draft) || 0);
  /** 与服务端同一套判据：正整数、不超上限；未改动时也允许保存（幂等） */
  const invalid = parsed < 1 || parsed > RATE_MAX;

  const submit = async () => {
    if (invalid) {
      toastError(`比例必须是 1 ~ ${RATE_MAX.toLocaleString("zh-CN")} 的整数`);
      return;
    }
    setSaving(true);
    try {
      const next = await exchangeRateApi.update({ bindGoldPerYuan: parsed });
      setCurrent(next);
      setDraft(String(next.bindGoldPerYuan));
      toastSuccess(`兑换比例已设为 1 元 = ${next.bindGoldPerYuan.toLocaleString("zh-CN")} 绑定元宝（下一发红包立刻按新比例到账）`);
    } catch {
      /* 失败由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="兑换比例"
        description={
          <>
            红包额度按「元」配置，到手的绑定元宝 = 额度 × 这里的比例（1 元 = N 绑定元宝）。
            全服一条设置，改完**下一发红包立刻按新比例结算** —— 使用路径读库，不读快照。
            比例还没配置时红包一律不可使用（20044），不会按任何隐含比例兜底。
          </>
        }
      />

      <Card title="当前设置" actions={loading ? <Spinner /> : null}>
        {loading ? (
          <p className="text-sm text-ink-5">正在读取…</p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <Field
              label="1 元可兑换的绑定元宝"
              hint={invalid ? "必须是 1 ~ 1,000,000 的整数" : "正整数；改完即时生效"}
            >
              <Input
                type="number"
                min={1}
                max={RATE_MAX}
                value={draft}
                placeholder="如 100"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && canWrite) void submit();
                }}
              />
            </Field>
            <Button disabled={!canWrite || invalid} loading={saving} onClick={() => void submit()}>
              保存
            </Button>
            {current?.configured ? (
              <p className="text-xs text-ink-5">
                当前：1 元 = {current.bindGoldPerYuan.toLocaleString("zh-CN")} 绑定元宝
                （最近更新 {current.updatedAt > 0 ? new Date(current.updatedAt).toLocaleString("zh-CN") : "—"}）
              </p>
            ) : (
              <p className="text-xs text-ember-hi">还没有配置过 —— 红包现在全部不可使用（20044）。</p>
            )}
          </div>
        )}
      </Card>

      <Card title="示例" description="按当前比例（或输入框里的草稿值）换算几个常用额度，给运营一个直觉：">
        <div className="flex flex-wrap gap-2 text-sm">
          {[6, 30, 98, 198, 328, 648].map((yuan) => {
            const rate = parsed >= 1 ? parsed : current?.configured ? current.bindGoldPerYuan : 0;
            return (
              <span key={yuan} className="rounded border border-surface-4 px-3 py-1.5 text-ink-2">
                {yuan} 元 →{" "}
                <strong className="text-ink-1">{rate > 0 ? (yuan * rate).toLocaleString("zh-CN") : "—"}</strong> 绑定元宝
              </span>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
