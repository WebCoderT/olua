import { useEffect } from "react";
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { PERMISSION } from "./api";
import { setErrorObserver, setReloginHandler } from "./api/http";
import { Layout } from "./components/Layout";
import { ToastHost } from "./components/ToastHost";
import { EmptyState } from "./components/ui";
import { AccountDetailPage } from "./pages/AccountDetailPage";
import { AccountsPage } from "./pages/AccountsPage";
import { AdminsPage } from "./pages/AdminsPage";
import { AnnouncementsPage } from "./pages/AnnouncementsPage";
import { TitlesPage } from "./pages/TitlesPage";
import { SoulsPage } from "./pages/SoulsPage";
import { RanksPage } from "./pages/RanksPage";
import { EquipmentsPage } from "./pages/EquipmentsPage";
import { EquipmentSettingsPage } from "./pages/EquipmentSettingsPage";
import { RuntimeParamsPage } from "./pages/RuntimeParamsPage";
import { SpeedSettingsPage } from "./pages/SpeedSettingsPage";
import { CombatWeightsPage } from "./pages/CombatWeightsPage";
import { ConfigRevisionsPage } from "./pages/ConfigRevisionsPage";
import { GuideStepsPage } from "./pages/GuideStepsPage";
import { EquipmentBordersPage, EquipmentBackgroundPage } from "./pages/EquipmentAppearanceKindPage";
import { EquipmentTiersPage } from "./pages/EquipmentTiersPage";
import { EquipAlignPage } from "./pages/EquipAlignPage";
import { EquipInAlignPage } from "./pages/EquipInAlignPage";
import { MonsterAlignPage } from "./pages/MonsterAlignPage";
import { DrugsPage } from "./pages/DrugsPage";
import { MoneyItemsPage } from "./pages/MoneyItemsPage";
import { GiftPacksPage } from "./pages/GiftPacksPage";
import { TeleportsPage } from "./pages/TeleportsPage";
import { WorldMapPage } from "./pages/WorldMapPage";
import { LevelScrollsPage } from "./pages/LevelScrollsPage";
import { SkillBooksPage } from "./pages/SkillBooksPage";
import { RedPacketsPage } from "./pages/RedPacketsPage";
import { LotteryPoolsPage } from "./pages/LotteryPoolsPage";
import { SamsaraPathsPage } from "./pages/SamsaraPathsPage";
import { NoblesPage } from "./pages/NoblesPage";
import { ExchangeRatePage } from "./pages/ExchangeRatePage";
import { RebirthsPage } from "./pages/RebirthsPage";
import { MonsterCardsPage } from "./pages/MonsterCardsPage";
import { ReturnStonesPage } from "./pages/ReturnStonesPage";
import { DungeonsPage } from "./pages/DungeonsPage";
import { ChatCommandsPage } from "./pages/ChatCommandsPage";
import { ItemsPage } from "./pages/ItemsPage";
import { MonstersPage } from "./pages/MonstersPage";
import { NpcsPage } from "./pages/NpcsPage";
import { MapsPage } from "./pages/MapsPage";
import { MapDetailPage } from "./pages/MapDetailPage";
import { UiEffectsPage } from "./pages/UiEffectsPage";
import { AudioSettingsPage } from "./pages/AudioSettingsPage";
import { SkillsPage } from "./pages/SkillsPage";
import { EffectsPage } from "./pages/EffectsPage";
import { StatusesPage } from "./pages/StatusesPage";
import { QuestsPage } from "./pages/QuestsPage";
import { QuestChainsPage } from "./pages/QuestChainsPage";
import { AchievementsPage } from "./pages/AchievementsPage";
import { ReportsPage } from "./pages/ReportsPage";
import { MallPricingPage } from "./pages/MallPricingPage";
import { FashionsPage } from "./pages/FashionsPage";
import { DropConfigPage } from "./pages/DropConfigPage";
import { DropMonitorPage } from "./pages/DropMonitorPage";
import { DropRecordsPage } from "./pages/DropRecordsPage";
import { MonsterDropsPage } from "./pages/MonsterDropsPage";
import { GrowthPage } from "./pages/GrowthPage";
import { AuditPage } from "./pages/AuditPage";
import { EventLogsPage } from "./pages/EventLogsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { LegendPreviewPage } from "./pages/LegendPreviewPage";
import { MailsPage } from "./pages/MailsPage";
import { MailBroadcastPage } from "./pages/MailBroadcastPage";
import { RoleCreateMailPage } from "./pages/RoleCreateMailPage";
import { MailSendPage } from "./pages/MailSendPage";
import { MyAccountPage } from "./pages/MyAccountPage";
import { RegisterPage } from "./pages/RegisterPage";
import { RoleDetailPage } from "./pages/RoleDetailPage";
import { RolesPage } from "./pages/RolesPage";
import { SystemPage } from "./pages/SystemPage";
import { ZonesPage } from "./pages/ZonesPage";
import { GuildsPage } from "./pages/GuildsPage";
import { clearSession, hasPermission, isLoggedIn } from "./store/session";
import { toastError } from "./store/toast";

/** 需要登录的页面外壳（未登录直接弹回登录页） */
function RequireAuth({ children }: { children: ReactNode }) {
  if (!isLoggedIn()) return <Navigate to="/login" replace />;
  return children;
}

/**
 * 需要某权限点的页面外壳
 *
 * 只是体验层：真正的判定在服务端（权限守卫返回 403 / 30006）。
 * 直接改地址栏闯进来时，这里就地给出提示而不是白屏。
 */
function RequirePermission({ permission, children }: { permission: string; children: ReactNode }) {
  if (!hasPermission(permission)) {
    return <EmptyState title="没有访问权限" description="当前管理员角色无法查看这个页面，请联系超级管理员。" />;
  }
  return children;
}

/**
 * 应用根：路由表 + 两处全局接线
 *
 * 1. 请求层「需要重新登录」→ 清会话 + 回登录页（http 层不认识路由，所以由这里接）
 * 2. 请求层「出错」→ 统一弹提示（silent 的请求除外，如登录表单自己就地展示）
 */
export function App() {
  const navigate = useNavigate();

  useEffect(() => {
    setReloginHandler(() => {
      clearSession();
      navigate("/login", { replace: true });
    });
    setErrorObserver((error) => toastError(error.message));
  }, [navigate]);

  return (
    <>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        {/* #946：组件试衣间，免登录（验收期间临时路由，是否转正待定） */}
        <Route path="/legend-preview" element={<LegendPreviewPage />} />
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route
            index
            element={
              <RequirePermission permission={PERMISSION.STATS_READ}>
                <DashboardPage />
              </RequirePermission>
            }
          />
          <Route
            path="accounts"
            element={
              <RequirePermission permission={PERMISSION.ACCOUNT_READ}>
                <AccountsPage />
              </RequirePermission>
            }
          />
          <Route
            path="accounts/:id"
            element={
              <RequirePermission permission={PERMISSION.ACCOUNT_READ}>
                <AccountDetailPage />
              </RequirePermission>
            }
          />
          <Route
            path="roles"
            element={
              <RequirePermission permission={PERMISSION.ROLE_READ}>
                <RolesPage />
              </RequirePermission>
            }
          />
          <Route
            path="roles/:id"
            element={
              <RequirePermission permission={PERMISSION.ROLE_READ}>
                <RoleDetailPage />
              </RequirePermission>
            }
          />
          <Route
            path="announcements"
            element={
              <RequirePermission permission={PERMISSION.ANNOUNCEMENT_READ}>
                <AnnouncementsPage />
              </RequirePermission>
            }
          />
          <Route
            path="titles"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <TitlesPage />
              </RequirePermission>
            }
          />
          <Route
            path="souls"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <SoulsPage />
              </RequirePermission>
            }
          />
          <Route
            path="ranks"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <RanksPage />
              </RequirePermission>
            }
          />
          <Route
            path="equipments"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <EquipmentsPage />
              </RequirePermission>
            }
          />
          <Route
            path="equipment-settings"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <EquipmentSettingsPage />
              </RequirePermission>
            }
          />
          <Route
            path="runtime-params"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <RuntimeParamsPage />
              </RequirePermission>
            }
          />
          <Route
            path="speed-settings"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <SpeedSettingsPage />
              </RequirePermission>
            }
          />
          <Route
            path="combat-weights"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <CombatWeightsPage />
              </RequirePermission>
            }
          />
          <Route
            path="guide-steps"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <GuideStepsPage />
              </RequirePermission>
            }
          />
          <Route
            path="equipment-tiers"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <EquipmentTiersPage />
              </RequirePermission>
            }
          />
          <Route
            path="equipment-borders"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <EquipmentBordersPage />
              </RequirePermission>
            }
          />
          <Route
            path="equipment-backgrounds"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <EquipmentBackgroundPage />
              </RequirePermission>
            }
          />
          <Route
            path="equip-align"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <EquipAlignPage />
              </RequirePermission>
            }
          />
          <Route
            path="equip-in-align"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <EquipInAlignPage />
              </RequirePermission>
            }
          />
          <Route
            path="monster-align"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <MonsterAlignPage />
              </RequirePermission>
            }
          />
          <Route
            path="drugs"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <DrugsPage />
              </RequirePermission>
            }
          />
          <Route
            path="items"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <ItemsPage />
              </RequirePermission>
            }
          />
          <Route
            path="teleports"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <TeleportsPage />
              </RequirePermission>
            }
          />
          <Route
            path="world-map"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <WorldMapPage />
              </RequirePermission>
            }
          />
          <Route
            path="money-items"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <MoneyItemsPage />
              </RequirePermission>
            }
          />
          <Route
            path="gift-packs"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <GiftPacksPage />
              </RequirePermission>
            }
          />
          <Route
            path="level-scrolls"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <LevelScrollsPage />
              </RequirePermission>
            }
          />
          <Route
            path="skill-books"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <SkillBooksPage />
              </RequirePermission>
            }
          />
          <Route
            path="red-packets"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <RedPacketsPage />
              </RequirePermission>
            }
          />
          <Route
            path="lottery-pools"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <LotteryPoolsPage />
              </RequirePermission>
            }
          />
          <Route
            path="samsara-paths"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <SamsaraPathsPage />
              </RequirePermission>
            }
          />
          <Route
            path="nobles"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <NoblesPage />
              </RequirePermission>
            }
          />
          <Route
            path="exchange-rate"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <ExchangeRatePage />
              </RequirePermission>
            }
          />
          <Route
            path="rebirths"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <RebirthsPage />
              </RequirePermission>
            }
          />
          <Route
            path="monster-cards"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <MonsterCardsPage />
              </RequirePermission>
            }
          />
          <Route
            path="return-stones"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <ReturnStonesPage />
              </RequirePermission>
            }
          />
          <Route
            path="dungeons"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <DungeonsPage />
              </RequirePermission>
            }
          />
          <Route
            path="chat-commands"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <ChatCommandsPage />
              </RequirePermission>
            }
          />
          <Route
            path="monsters"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <MonstersPage />
              </RequirePermission>
            }
          />
          <Route
            path="npcs"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <NpcsPage />
              </RequirePermission>
            }
          />
          <Route
            path="skills"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <SkillsPage />
              </RequirePermission>
            }
          />
          <Route
            path="effects"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <EffectsPage />
              </RequirePermission>
            }
          />
          <Route
            path="statuses"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <StatusesPage />
              </RequirePermission>
            }
          />
          <Route
            path="quests"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <QuestsPage />
              </RequirePermission>
            }
          />
          <Route
            path="quest-chains"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <QuestChainsPage />
              </RequirePermission>
            }
          />
          <Route
            path="achievements"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <AchievementsPage />
              </RequirePermission>
            }
          />
          <Route
            path="mall"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <MallPricingPage />
              </RequirePermission>
            }
          />
          <Route
            path="fashions"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <FashionsPage />
              </RequirePermission>
            }
          />
          <Route
            path="drops"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <DropConfigPage />
              </RequirePermission>
            }
          />
          {/* #805：掉落的另三个面 —— 反查（配置）/ 监控（投影）/ 流水（终态）。都只要 drop:read */}
          <Route
            path="monster-drops"
            element={
              <RequirePermission permission={PERMISSION.DROP_READ}>
                <MonsterDropsPage />
              </RequirePermission>
            }
          />
          <Route
            path="drop-monitor"
            element={
              <RequirePermission permission={PERMISSION.DROP_READ}>
                <DropMonitorPage />
              </RequirePermission>
            }
          />
          <Route
            path="drop-records"
            element={
              <RequirePermission permission={PERMISSION.DROP_READ}>
                <DropRecordsPage />
              </RequirePermission>
            }
          />
          <Route
            path="growth"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <GrowthPage />
              </RequirePermission>
            }
          />
          <Route
            path="maps"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <MapsPage />
              </RequirePermission>
            }
          />
          <Route
            path="maps/:id"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <MapDetailPage />
              </RequirePermission>
            }
          />
          <Route
            path="ui-effects"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <UiEffectsPage />
              </RequirePermission>
            }
          />
          <Route
            path="audio"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <AudioSettingsPage />
              </RequirePermission>
            }
          />
          <Route
            path="zones"
            element={
              <RequirePermission permission={PERMISSION.ZONE_READ}>
                <ZonesPage />
              </RequirePermission>
            }
          />
          <Route
            path="guilds"
            element={
              <RequirePermission permission={PERMISSION.GUILD_READ}>
                <GuildsPage />
              </RequirePermission>
            }
          />
          <Route
            path="mails"
            element={
              <RequirePermission permission={PERMISSION.MAIL_READ}>
                <MailsPage />
              </RequirePermission>
            }
          />
          {/* 发消息（#437）：游戏内消息补发，与上面 SMTP 投递记录不是同一件事 */}
          <Route
            path="mail-send"
            element={
              <RequirePermission permission={PERMISSION.GAME_MAIL_SEND}>
                <MailSendPage />
              </RequirePermission>
            }
          />
          {/* 消息群发（#438）：一批影响成千上万个角色，权限点与单发分开 */}
          <Route
            path="mail-broadcast"
            element={
              <RequirePermission permission={PERMISSION.GAME_MAIL_BROADCAST}>
                <MailBroadcastPage />
              </RequirePermission>
            }
          />
          {/* 建号欢迎邮件（全服单行配置，随新角色自动投递） */}
          <Route
            path="role-create-mail"
            element={
              <RequirePermission permission={PERMISSION.GAME_CONFIG_READ}>
                <RoleCreateMailPage />
              </RequirePermission>
            }
          />
          <Route
            path="reports"
            element={
              <RequirePermission permission={PERMISSION.REPORT_READ}>
                <ReportsPage />
              </RequirePermission>
            }
          />
          <Route
            path="admins"
            element={
              <RequirePermission permission={PERMISSION.ADMIN_READ}>
                <AdminsPage />
              </RequirePermission>
            }
          />
          <Route
            path="audit-logs"
            element={
              <RequirePermission permission={PERMISSION.AUDIT_READ}>
                <AuditPage />
              </RequirePermission>
            }
          />
          <Route
            path="event-logs"
            element={
              <RequirePermission permission={PERMISSION.EVENT_READ}>
                <EventLogsPage />
              </RequirePermission>
            }
          />
          <Route
            path="system"
            element={
              <RequirePermission permission={PERMISSION.SYSTEM_READ}>
                <SystemPage />
              </RequirePermission>
            }
          />
          <Route
            path="config-versions"
            element={
              <RequirePermission permission={PERMISSION.CONFIG_READ}>
                <ConfigRevisionsPage />
              </RequirePermission>
            }
          />
          {/* 我的账号：任何已登录管理员都能进，不需要权限点 */}
          <Route path="me" element={<MyAccountPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ToastHost />
    </>
  );
}
