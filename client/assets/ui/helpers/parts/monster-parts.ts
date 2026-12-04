/**
 * 怪物与 NPC 零件：怪物身体/头顶/NPC 节点/碰撞与刷怪区调试
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 */


import { Animation, BoxCollider2D, CircleCollider2D, Color, Graphics, Node, PolygonCollider2D, Size, Sprite, UITransform, Vec2 } from "cc";
import UiHelper from ".././UiHelper";
import AnimationHelper from ".././AnimationHelper";
import { debugConfig } from "../../../configs/debug";
import { getAnimationName } from "../../../configs/animation";
import { ACTION, DIRECTION } from "../../../types/animation";
import { Monster } from "../../../types/monster";
import { NPC, MapTeleportPoint } from "../../../types/map";
import { SkillId } from "../../../types/skill";
import { skills } from "../../../configs/skill";
import LayerManager from "../../core/LayerManager";
import { T } from "../../../configs/hudLayout";

/**
 * 怪物信息面板动态零件样式（#1861 内联，原 hud 布局的 monster 段）。
 * 静态骨架在 `ui/prefabs/hud/MonsterInfoPanel.prefab`（宿主尺寸取 prefab 实例）；
 * 头像 / 技能行 / legacy 兜底底板是运行时生成，样式没有 prefab 载体。
 * 导出给 MonsterInfoPanel 复用（legacy 路径的 size/border/fill）。
 */
export const MONSTER_PANEL = {
  size: new Size(276, 80),
  border: new Color(198, 58, 32, 128),
  fill: T.surface.glass,
  avatar: { position: new Vec2(-104, 0), size: new Size(56, 64), border: new Color(224, 86, 47, 153) },
  name: { position: new Vec2(14, 22), size: new Size(150, 18), fontSize: T.fontSize.f14, color: T.text[1] },
  level: { position: new Vec2(112, 22), size: new Size(60, 14), fontSize: T.fontSize.f10, color: T.ember[4] },
  hpBar: { position: new Vec2(34, 2), size: new Size(190, 14) },
  hpText: { position: new Vec2(34, 2), size: new Size(120, 12), fontSize: T.fontSize.f10 },
  skillRow: { position: new Vec2(62, -24), slotSize: 18, spacing: 3 },
};
import { createHpBar } from "./role-parts";

/** 范围标注样式（线宽/填充透明度/名称字号与尺寸 + 三套配色，见 configs/debug 的 rangeStyle） */
const rangeStyle = debugConfig.rangeStyle;

/** 碰撞范围显示类别（决定配色：静态障碍 / 角色自身） */
export type ColliderRangeKind = "obstacle" | "role";

  /**
   * 身体中心相对脚下锚点的高度（#1758）
   *
   * 怪物节点锚点在**脚底**（见 createMonsterBody），所以凡是「贴身体」的东西都要从这里取高度：
   * 名称（身体正中心）、头顶血条（身体上缘 + 间距）。写成写死的数字就等于把「怪物多高」
   * 抄了第二份 —— 换素材（contentSize 跟着变）时全错，而且错得没有报错。
   */
export function monsterBodyLift(monster: Monster): number {
    return monster.contentSize.height / 2;
  }

  /** 创建怪物节点主体（身体 + 待机动画），碰撞体与点击事件由调用方处理 */
export function createMonsterBody(monster: Monster): { node: Node; animate: Animation } {
    const node = UiHelper.createNode("monster", new Vec2(), monster.contentSize);
    // 锚点在脚下（#1758，与角色 `RoleDisplay` / NPC `createNpcNode` / 传送点逐字同口径）：
    // 服务端下发的落点就是**地面点**，节点原点落在脚底才对得上地图与其它实体。
    // 默认锚点（0.5/0.5）会把身体中心压在落点上 —— 越高的怪陷得越深。
    node.getComponent(UITransform).setAnchorPoint(0.5, 0);
    const animationNode = UiHelper.createNode("monster_animation");
    animationNode.addComponent(Sprite);
    // 外观偏移：画布中心默认落在外观节点原点，身体在画布里不居中 → 按 outOffset 回摆，
    // 再把可见身体中心抬到脚下之上半高 —— 身体**底边**正好落在脚下 y=0
    animationNode.setPosition(monster.outOffset.x, monster.outOffset.y + monsterBodyLift(monster), 0);
    const animate = AnimationHelper.useMonsterAnimation(getAnimationName(ACTION.STAND, DIRECTION.DOWN), animationNode, monster.out, monster.speedRate);
    node.addChild(animationNode);
    return { node, animate };
  }

  /**
   * 创建怪物头顶信息栏（只有血条与血量文字；名称单独显示在身体正中心，见 createMonsterName）
   * 位置在怪物上缘之外一点：锚点在脚下（#1758），所以按**整高** + 间距上移
   * （原来是「锚点居中 + 半高」，锚点改到脚下时一并改，别拿半高去凑）
   * 结构固定：children[0]=血条 children[1]=血量文字（MonsterManager.updateHead 按此刷新）
   */
export function createMonsterHead(monster: Monster) {
    const head = UiHelper.createFlexCol("monster_head", 3, new Vec2(0, monster.contentSize.height + 14), new Size(100, 0));
    head.getComponent(UITransform).setAnchorPoint(0.5, 0);
    const hpBar = createHpBar("monster_hp_bar", monster.hp / monster.maxHp, new Vec2(), new Size(80, 4));
    head.addChild(hpBar);
    const hpText = UiHelper.createLabel("monster_hp_text", `${monster.hp} / ${monster.maxHp}`, Color.WHITE, 8, new Vec2(), new Size(100, 8));
    head.addChild(hpText);
    return head;
  }

  /**
   * 创建怪物名称（显示在怪物正中心：锚点在脚底（#1758），所以名称要抬半高）
   * 主动攻击的怪物红色、不主动攻击的黄色（aggressive，见 types/monster）
   */
export function createMonsterName(monster: Monster) {
    const color = monster.aggressive ? Color.RED : Color.YELLOW;
    return UiHelper.createLabel("monster_name", monster.label, color, 12, new Vec2(0, monsterBodyLift(monster)), new Size(120, 14));
  }

  /** 创建NPC节点主体（名字 + 外观动画），位置与点击事件由调用方处理 */
export function createNpcNode(npc: NPC) {
    const npcNode = UiHelper.createFlexCol("npc_node", 0, new Vec2(), new Size(100, 170));
    // 锚点在脚下：地图点位 = NPC 脚底（与角色节点「锚点在脚底」同口径，见 configs/game-config 挂点注释），
    // 碰撞盒底边、头顶任务标记、交互测距、A* 占位盒都以脚下为基准
    npcNode.getComponent(UITransform).setAnchorPoint(0.5, 0);
    npcNode.addChild(UiHelper.createLabel("npc_label", npc.label, Color.WHITE, 12, new Vec2(), new Size(100, 20)));
    const npcSpriteNode = UiHelper.createSprite("npc_sprite_node", "", new Vec2(), new Size(100, 150));
    const npcSprite = UiHelper.createSprite("npc_sprite", "");
    npc.scale && npcSprite.setScale(npc.scale);
    npc.position && npcSprite.setPosition(npc.position);
    AnimationHelper.playLoopWithDir("npc", npcSprite, npc.src);
    npcSpriteNode.addChild(npcSprite);
    npcNode.addChild(npcSpriteNode);
    return npcNode;
  }

  /**
   * 创建传送点节点（#1502 引入；#1535 起与 NPC 同构）
   *
   * 结构与 `createNpcNode` 逐项相同，两边才能共用一套几何与同一个对齐工作台：
   * - 容器 `flexCol` 100×170，锚点 0.5/0 —— **容器底边中心 = 快照里的 (x, y) = 门脚下**
   *   （`MapObjectSpawner` 对它 `setWorldPosition`，与角色 / NPC 同口径）；
   * - 竖排：名字条 100×20 在顶（中心在脚下上方 160），精灵区 100×150 在下（中心在脚下上方 75）；
   * - 精灵锚点居中，`posX / posY` 相对**精灵区中心**、`scaleX / scaleY` 是缩放（与 NPC 同义）。
   *
   * 名字条画放置行的 `label`（服务端留空时已回落到模板名，见 `MapService.createTeleport`），
   * 与 NPC 头上那行字同一个口径 —— 玩家据此认门。
   * 模板的 `posX / posY` 只挪外观，触发点仍是点位本身。
   *
   * **挡位与 NPC 完全一致**（#1545）：碰撞盒 / 寻路障碍登记都在 `MapObjectSpawner.spawnTeleports`
   * 里加（与 `spawnNpc` 同一套常量与方法），本函数只负责外观 —— 门不再「谁都能站进去」。
   * 光效挂在精灵区里（不是容器的直接子节点），不参与竖排布局，门不会因此被挤歪。
   */
  export function createTeleportNode(point: MapTeleportPoint) {
    const teleportNode = UiHelper.createFlexCol("teleport_node", 0, new Vec2(), new Size(100, 170));
    // 锚点在脚下：容器底边中心 = 地图点位（与 NPC 逐字同口径，别单独改一边）
    teleportNode.getComponent(UITransform).setAnchorPoint(0.5, 0);
    teleportNode.addChild(UiHelper.createLabel("teleport_label", point.label, Color.WHITE, 12, new Vec2(), new Size(100, 20)));
    const artArea = UiHelper.createSprite("teleport_sprite_node", "", new Vec2(), new Size(100, 150));
    const art = UiHelper.createSprite("teleport_sprite", "");
    art.setScale(point.scaleX, point.scaleY, 1);
    art.setPosition(point.posX, point.posY);
    AnimationHelper.playLoopWithDir("teleport", art, point.src);
    artArea.addChild(art);
    if (point.effect) {
      // 光效跟着门一起挪（同一套 posX / posY），挂在精灵区里所以不占竖排位
      const effect = UiHelper.createSprite("teleport_effect", "");
      effect.setPosition(point.posX, point.posY);
      AnimationHelper.playLoopAtlasWithDuration("teleport_effect", effect, point.effect);
      artArea.addChild(effect);
    }
    teleportNode.addChild(artArea);
    return teleportNode;
  }



  /**
   * 创建碰撞区域节点（节点尺寸即碰撞范围，本体不含任何显示元素）
   * 用于把 Tiled collision 对象组里的矩形实例化成游戏内的碰撞范围，
   * 碰撞体由调用方（CollisionAreaSpawner）通过 addObstacleCollider 添加
   * @param name 对象名称（仅用于命名节点，便于在层级中定位）
   * @param size 区域尺寸
   */
export function createCollisionAreaNode(name: string, size: Size) {
    return UiHelper.createNode(`collision_${name}`, new Vec2(), size);
  }



  /**
   * 创建刷怪区域节点（节点尺寸即区域范围，本体不含任何显示元素）
   * 用于把 Tiled monster 对象组里的矩形实例化成怪物落点范围，
   * 怪物本身的生成由 MonsterManager 按区域完成，区域范围显示见 showAreaRange
   * @param label 区域名称（用于命名节点与调试显示）
   * @param size 区域尺寸
   */
export function createMonsterAreaNode(label: string, size: Size) {
    return UiHelper.createNode(`monster_area_${label}`, new Vec2(), size);
  }



  /**
   * 显示节点的碰撞范围：范围框 + 名称 + 尺寸，用于核对游戏内实际的碰撞范围
   * 直接读取节点上 BoxCollider2D 的 size 与 offset 绘制，因此显示范围与引擎实际判定范围永远一致
   * （角色碰撞体相对脚下原点有偏移，范围框与名称都按该偏移摆放）
   * 所有碰撞体（Tiled 碰撞区 / NPC / 怪物 / 角色）统一走本方法，由 debugConfig.colliderRange 一个开关控制
   * @param node 已挂载 BoxCollider2D 的节点（没有碰撞体则不做任何事）
   * @param name 显示名称（缺省取节点名；传空串则只画范围框）
   * @param kind 类别（role 使用另一种配色，便于与静态障碍区分）
   * @return 显示节点（无碰撞体或开关关闭时为 null）
   */
export function showColliderRange(node: Node, name?: string, kind: ColliderRangeKind = "obstacle") {
    if (!debugConfig.colliderRange) return null;
    const color = kind === "role" ? rangeStyle.roleColor : rangeStyle.obstacleColor;
    // #1190：碰撞多边形（PolygonCollider2D）优先 —— 顶点是相对量，按顶点画多边形轮廓
    const polygon = node.getComponent(PolygonCollider2D);
    if (polygon) return drawPolygonRange(node, polygon.points, color, name ?? node.name);
    // #1583：角色的碰撞体是圆（圆也有 offset，位置按 offset 摆）
    const circle = node.getComponent(CircleCollider2D);
    if (circle) return drawCircleRange(node, circle.radius, circle.offset, color, name ?? node.name);
    const collider = node.getComponent(BoxCollider2D);
    if (!collider) return null;
    return drawRange(node, collider.size, collider.offset, color, name ?? node.name);
  }

  /**
   * 显示区域的范围（范围框 + 名称 + 尺寸），用于没有碰撞体的区域（如怪物刷怪区域）
   * 取节点 UITransform 的尺寸绘制，尺寸即区域的落点范围
   * 由 debugConfig.areaRange 一个开关控制
   * @param node 区域节点（带 UITransform，其尺寸即区域尺寸）
   * @param name 显示名称（缺省取节点名）
   * @return 显示节点（开关关闭或无 UITransform 时为 null）
   */
export function showAreaRange(node: Node, name?: string) {
    if (!debugConfig.areaRange) return null;
    const uiTransform = node.getComponent(UITransform);
    if (!uiTransform) return null;
    return drawRange(node, uiTransform.contentSize, new Vec2(), rangeStyle.areaColor, name ?? node.name);
  }

  /**
   * 在节点上绘制范围框与名称尺寸（碰撞范围显示与区域范围显示共用的绘制实现）
   * 直接绘制在目标节点自身，因此显示范围与节点的实际尺寸/碰撞体偏移永远一致
   * @param node 目标节点
   * @param size 范围尺寸
   * @param offset 范围相对节点原点的偏移（碰撞体偏移，无偏移传 Vec2.ZERO）
   * @param color 范围框与名称颜色
   * @param label 名称（空串则只画范围框）
   * @return 承载名称的显示节点
   */
export function drawRange(node: Node, size: Size, offset: Vec2, color: Color, label: string) {
    /** 范围框：按偏移换算矩形左下角（组件绘制在节点自身，不受子节点布局影响） */
    const graphics = node.addComponent(Graphics);
    graphics.lineWidth = rangeStyle.lineWidth;
    graphics.strokeColor = color;
    graphics.fillColor = new Color(color.r, color.g, color.b, rangeStyle.fillAlpha);
    graphics.rect(offset.x - size.width / 2, offset.y - size.height / 2, size.width, size.height);
    graphics.fill();
    graphics.stroke();

    /** 名称与尺寸：挂在纯分组节点上，避免目标节点是布局容器（如 NPC 节点）时子节点被 Layout 重排 */
    const view = UiHelper.createGroupNode("collider_range_view", offset);
    node.addChild(view);
    // 图层挂载完成后再创建显示节点时也要跟随所在图层，否则会留在默认图层而不可见
    LayerManager.setNodeToLayer(view, node.layer);
    if (label)
      view.addChild(
        UiHelper.createLabel(
          "collider_range_name",
          `${label} ${Math.round(size.width)}×${Math.round(size.height)}`,
          color,
          rangeStyle.nameFontSize,
          new Vec2(),
          rangeStyle.nameSize,
        ),
      );
    return view;
  }

  /**
   * 绘制多边形碰撞范围（#1190：`showColliderRange` 的多边形分支用）
   *
   * 与 `drawRange` 同一套样式（线宽 / 填充透明度 / 名称字号），差别只在形状：
   * Graphics 按 `points`（相对节点原点的顶点序列）moveTo / lineTo / close 画轮廓；
   * 名称标注按顶点包围盒的尺寸显示。
   * @param node 已挂载 PolygonCollider2D 的节点
   * @param points 碰撞体顶点（相对节点原点，首尾自动闭合）
   * @param color 范围框与名称颜色
   * @param label 名称（空串则只画范围框）
   */
export function drawPolygonRange(node: Node, points: Vec2[], color: Color, label: string) {
    if (points.length < 3) return null;
    const graphics = node.addComponent(Graphics);
    graphics.lineWidth = rangeStyle.lineWidth;
    graphics.strokeColor = color;
    graphics.fillColor = new Color(color.r, color.g, color.b, rangeStyle.fillAlpha);
    graphics.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) graphics.lineTo(points[i].x, points[i].y);
    graphics.close();
    graphics.fill();
    graphics.stroke();

    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    const view = UiHelper.createGroupNode("collider_range_view", new Vec2());
    node.addChild(view);
    LayerManager.setNodeToLayer(view, node.layer);
    if (label)
      view.addChild(
        UiHelper.createLabel(
          "collider_range_name",
          `${label} ${Math.round(width)}×${Math.round(height)}`,
          color,
          rangeStyle.nameFontSize,
          new Vec2(),
          rangeStyle.nameSize,
        ),
      );
    return view;
  }



  /**
   * 绘制圆形碰撞范围（#1583：`showColliderRange` 的圆形分支用）
   *
   * 与 `drawRange` 同一套样式，差别只在形状：Graphics 按 `radius` 画圆、圆心按 `offset` 摆；
   * 名称标注成 `r=18` 而不是宽高比 —— 圆只有一个数。
   * @param node 已挂载 CircleCollider2D 的节点
   * @param radius 碰撞圆半径（节点空间）
   * @param offset 圆心相对节点原点的偏移
   * @param color 范围框与名称颜色
   * @param label 名称（空串则只画范围框）
   */
export function drawCircleRange(node: Node, radius: number, offset: Vec2, color: Color, label: string) {
    if (radius <= 0) return null;
    const graphics = node.addComponent(Graphics);
    graphics.lineWidth = rangeStyle.lineWidth;
    graphics.strokeColor = color;
    graphics.fillColor = new Color(color.r, color.g, color.b, rangeStyle.fillAlpha);
    graphics.circle(offset.x, offset.y, radius);
    graphics.fill();
    graphics.stroke();

    const view = UiHelper.createGroupNode("collider_range_view", offset);
    node.addChild(view);
    LayerManager.setNodeToLayer(view, node.layer);
    if (label)
      view.addChild(
        UiHelper.createLabel(
          "collider_range_name",
          `${label} r=${Math.round(radius)}`,
          color,
          rangeStyle.nameFontSize,
          new Vec2(),
          rangeStyle.nameSize,
        ),
      );
    return view;
  }


  /** 创建怪物头像（左侧，取怪物图标；位置与尺寸见 MONSTER_PANEL.avatar） */
export function createMonsterAvatar(monster: Monster, position: Vec2 = MONSTER_PANEL.avatar.position, size: Size = MONSTER_PANEL.avatar.size) {
    const layout = MONSTER_PANEL.avatar;
    const frame = UiHelper.createNode("monster_avatar", position, size);
    const graphics = frame.addComponent(Graphics);
    // 稿 `.monster .face`：1px 朱红半透明边 + 径向深褐底（1px 描边用填两块画）
    graphics.fillColor = layout.border;
    graphics.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, T.radius.r2);
    graphics.fill();
    graphics.fillColor = T.surface[2];
    graphics.roundRect(-size.width / 2 + 1, -size.height / 2 + 1, size.width - 2, size.height - 2, Math.max(0, T.radius.r2 - 1));
    graphics.fill();
    frame.addChild(UiHelper.createSprite("monster_face", monster.icon, new Vec2(), new Size(size.width - 4, size.height - 4)));
    return frame;
  }

  /**
   * 创建怪物技能行（怪物技能图标，未配置技能则不渲染）
   * @param monster 怪物数据
   * @param position 行位置（缺省取 MONSTER_PANEL.skillRow）
   * @param slotSize 单个技能图标尺寸
   * @param spacing 图标间距
   */
export function createMonsterSkillRow(
    skillIds: SkillId[],
    position: Vec2 = MONSTER_PANEL.skillRow.position,
    slotSize: number = MONSTER_PANEL.skillRow.slotSize,
    spacing: number = MONSTER_PANEL.skillRow.spacing,
  ) {
    const row = UiHelper.createNode("monster_skills", position, new Size(MONSTER_PANEL.size.width, slotSize));
    // #588：Monster 实例不再带 skills 字段（旧字段从未被赋过值，本行一直是空的）；
    // 怪物技能挂载映射在服务端（monster_skills 表），要下发时从这里接上
    skillIds.forEach((skillId, index) => {
      const skillConfig = skills.get(skillId);
      if (!skillConfig) return;
      const slot = UiHelper.createSprite(skillId, skillConfig.icon, new Vec2((index - (skillIds.length - 1) / 2) * (slotSize + spacing), 0), new Size(slotSize, slotSize));
      row.addChild(slot);
    });
    return row;
  }
