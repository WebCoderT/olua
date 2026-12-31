import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  GAIN_BROADCAST_SOURCE,
  gainBroadcastPathLabel,
  gainBroadcastTemplateConfigOf,
  renderGainBroadcastTemplate,
} from "../../common/constants/announcement-template";
import { itemLabelOf, broadcastOnGainOf } from "../../common/runtime-config-cache";
import { AnnouncementPlaybackRepository } from "../../database/repositories/announcement-playback.repository";
import { AnnouncementTemplateRepository } from "../../database/repositories/announcement-template.repository";

/**
 * 物品获取播报（统一入包算子的唯一出口）
 *
 * 任何物品、任何途径入包成功后都会调 `enqueue`；三道闸全过才播：
 * 1. 该物品配置里勾了「获取时播报」（`broadcast_on_gain = 1`）；
 * 2. 本次途径对应的模板启用（库里没配过则按默认模板启用）；
 * 3. 渲染后的文本非空。
 *
 * 只写一条播放指令（`source = gain_broadcast`），不直接接触 WS：
 * 实时进程轮询到后广播 `announcementMarquee`（跑马灯滚一遍）并补一条系统 `chat` 帧
 * （左下角聊天框留一条「系统」发的记录）。与后台手动 / 定时播放走同一张指令表，
 * 两条路径互不干扰。
 */
@Injectable()
export class GainBroadcastService {
  constructor(
    private readonly templates: AnnouncementTemplateRepository,
    private readonly playbacks: AnnouncementPlaybackRepository,
  ) {}

  enqueue(vars: { roleName: string; goodId: string; count: number; path: string; monsterName?: string }): void {
    if (!broadcastOnGainOf(vars.goodId)) return;
    const template = gainBroadcastTemplateConfigOf(this.templates.findByPath(vars.path), vars.path);
    if (!template.enabled) return;
    const text = renderGainBroadcastTemplate(template.content, {
      role: vars.roleName,
      way: gainBroadcastPathLabel(vars.path),
      item: itemLabelOf(vars.goodId) ?? vars.goodId,
      count: vars.count,
      monster: vars.monsterName,
    }).trim();
    if (!text) return;
    this.playbacks.enqueue({
      announcement_id: `gain:${vars.path}`,
      text,
      zone_id: null,
      source: GAIN_BROADCAST_SOURCE,
      dedupe_key: `gain:${randomUUID()}`,
      created_at: Date.now(),
    });
  }
}
