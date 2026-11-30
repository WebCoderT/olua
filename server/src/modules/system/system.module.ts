import { Module } from "@nestjs/common";
import { AdminSystemController } from "./admin-system.controller";
import { ConfigSnapshotService } from "./config-snapshot.service";
import { SystemService } from "./system.service";

/**
 * 系统信息模块
 *
 * 只有管理端一个只读接口（`GET /admin/system`）—— 运维自查用，不参与任何业务流程。
 * 配置快照的导出 / 导入（#1266）也挂在这里：导出是只读备份，导入继承 config-import
 * 脚本的同一份实现与安全语义。依赖 DatabaseModule 拿只读的行数统计（表名从 `sqlite_master` 动态枚举）。
 *
 * #1518：自动备份整条链路（服务 / 调度 / 脚本 / 配置项）已移除 —— 配置数据的保存与恢复
 * 只走管理端的配置快照导出 / 导入，不再有进程内的自动备份。
 */
@Module({
  // SystemRepository 由全局 DatabaseModule 提供（全部仓储统一装配，模块内不再本地注册）
  controllers: [AdminSystemController],
  providers: [SystemService, ConfigSnapshotService],
})
export class SystemModule {}
