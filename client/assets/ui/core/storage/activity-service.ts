import { RoleApi } from "../../utils/net/Api";
import type { ActivityEntryView } from "../../utils/net/ApiModels";
import RoleCache from "./role-cache";

/**
 * 客户端活动入口服务
 *
 * 配置（有哪些活动、固定 key、是否开启）全在服务端，客户端只读接口；
 * 失败返回 null（入口宁可全部隐藏，也不凭客户端缓存显示无效按钮）。
 */
export default class ActivityService {
  /** 开启中的活动入口（失败返回 null；调用方据此隐藏所有活动按钮） */
  static async loadActivities(): Promise<ActivityEntryView[] | null> {
    const role = RoleCache.findOnlineRole();
    if (!role) return null;
    try {
      const result = await RoleApi.activities(role.id);
      return result.activities ?? [];
    } catch {
      return null;
    }
  }
}
