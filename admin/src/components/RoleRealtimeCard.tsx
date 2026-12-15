import { useEffect, useMemo, useState } from "react";
import type { AdminRoleRealtime, AdminSnapshot } from "../api/realtimeMonitor";
import { realtimeMonitor } from "../api/realtimeMonitor";
import { Badge, Card, EmptyState, Spinner } from "./ui";

/**
 * 角色详情里的「实时状态」卡（2026-12-16）
 *
 * 数据来自实时进程推的 adminSnapshot（含状态倍率后的最终属性 + 技能状态到期时间），
 * 页面按 roleId 挑自己那条显示，前端零计算。倒计时用服务端 serverTime 校准时钟偏差，
 * 到期时间显示绝对时刻（本地时区）—— 两者并列，既能看紧迫度也能对时间。
 */

const ATTR_ROWS: Array<{ key: keyof AdminRoleRealtime["attributes"]; label: string; range?: boolean }> = [
  { key: "maxHp", label: "最大生命" },
  { key: "hpRecover", label: "生命回复" },
  { key: "maxMp", label: "最大法力" },
  { key: "physicalAttack", label: "物理攻击", range: true },
  { key: "magicAttack", label: "魔法攻击", range: true },
  { key: "taoistAttack", label: "道术攻击", range: true },
  { key: "physicalDefense", label: "物理防御", range: true },
  { key: "magicDefense", label: "魔法防御", range: true },
  { key: "taoistDefense", label: "道术防御", range: true },
  { key: "critRate", label: "暴击率" },
  { key: "critDamage", label: "暴击倍率" },
];

function formatAttr(value: AdminRoleRealtime["attributes"][keyof AdminRoleRealtime["attributes"]], range?: boolean): string {
  if (range && Array.isArray(value)) return `${value[0]} – ${value[1]}`;
  return String(value);
}

/** 剩余时间 → mm:ss；永久状态返回「永久」 */
function formatRemaining(status: AdminRoleRealtime["statuses"][number], now: number): string {
  if (status.permanent) return "永久";
  const ms = Math.max(0, status.expireAt - now);
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** 绝对到期时刻（本地时区） */
function formatExpireAt(ms: number): string {
  if (ms <= 0) return "—";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function RoleRealtimeCard({ roleId, online }: { roleId: string; online: boolean }) {
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => realtimeMonitor.onSnapshot(setSnapshot), []);
  useEffect(() => realtimeMonitor.onConnection(setConnected), []);
  // 每 1 秒刷一次倒计时（只驱动显示，不重新拉数据）
  useEffect(() => {
    const timer = window.setInterval(() => setTick((v) => v + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  // 该角色在线才订阅 WS（离线不连，省一条连接）
  useEffect(() => {
    if (online) realtimeMonitor.start();
    return () => {
      // 不在组件卸载时 stop：切到另一个在线角色详情时可复用连接。
      // 真正离开需要 stop 的场景由会话退出处理。
    };
  }, [online]);

  // 服务端时间校准：客户端本地时刻 + (快照里的 serverTime 与捕获时刻的差)
  // 简化为直接用 expireAt - (Date.now() - skew)，skew 在每次快照到达时重算
  const [skew, setSkew] = useState(0);
  useEffect(() => {
    if (snapshot) setSkew(snapshot.serverTime - Date.now());
  }, [snapshot]);
  void tick; // 依赖 tick 让 now 每秒更新

  const entry = useMemo(() => snapshot?.roles.find((r) => r.roleId === roleId) ?? null, [snapshot, roleId]);
  const now = Date.now() + skew;

  return (
    <Card title="实时状态" description="服务端现算 · WebSocket 推送">
      <div className="flex items-center gap-2 text-xs text-ink-4">
        {online ? (
          connected ? (
            <Badge tone="jade">实时连接中</Badge>
          ) : (
            <Badge tone="warn">连接中…</Badge>
          )
        ) : (
          <Badge>角色离线</Badge>
        )}
      </div>

      {!online ? (
        <EmptyState title="角色离线，无实时数据" />
      ) : !entry ? (
        connected ? (
          <div className="mt-2 text-xs text-ink-4">等待该角色进入实时快照…</div>
        ) : (
          <Spinner />
        )
      ) : (
        <div className="mt-3 flex flex-col gap-4">
          {/* 血蓝 */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              生命 <span className="font-medium text-ink-1">{entry.hp} / {entry.maxHp}</span>
            </div>
            <div>
              法力 <span className="font-medium text-ink-1">{entry.mp} / {entry.maxMp}</span>
            </div>
          </div>

          {/* 最终属性（含状态加成） */}
          <div>
            <div className="mb-1 text-xs font-medium text-ink-3">最终属性（含状态加成）</div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
              {ATTR_ROWS.map((row) => (
                <div key={row.key} className="flex justify-between gap-2">
                  <span className="text-ink-4">{row.label}</span>
                  <span className="text-ink-1">{formatAttr(entry.attributes[row.key], row.range)}</span>
                </div>
              ))}
            </div>
          </div>

          {/* 技能状态 */}
          <div>
            <div className="mb-1 text-xs font-medium text-ink-3">
              技能状态 {entry.statuses.length > 0 ? `（${entry.statuses.length}）` : ""}
            </div>
            {entry.statuses.length === 0 ? (
              <div className="text-xs text-ink-5">当前无状态</div>
            ) : (
              <table className="w-full text-xs">
                <thead className="text-ink-4">
                  <tr>
                    <th className="text-left font-normal">状态</th>
                    <th className="text-left font-normal">剩余</th>
                    <th className="text-left font-normal">到期</th>
                    <th className="text-left font-normal">技能</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.statuses.map((s) => (
                    <tr key={s.id}>
                      <td className="text-ink-1">
                        {s.label}
                        {s.stacks > 1 ? <span className="text-ink-5"> ×{s.stacks}</span> : null}
                      </td>
                      <td className="text-ink-2">{formatRemaining(s, now)}</td>
                      <td className="text-ink-3">{s.permanent ? "—" : formatExpireAt(s.expireAt)}</td>
                      <td className="text-ink-3">
                        {s.sourceSkill || "—"}
                        {s.skillLevel > 0 ? <span className="text-ink-5"> Lv{s.skillLevel}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
