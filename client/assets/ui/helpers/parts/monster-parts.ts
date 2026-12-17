/**
 * 怪物与 NPC 零件：怪物身体/头顶/NPC 节点/碰撞与刷怪区调试
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 */


import { Animation, BoxCollider2D, CircleCollider2D, Color, Graphics, isValid, Node, PolygonCollider2D, Prefab, Size, Sprite, UITransform, Vec2 } from "cc";
import { instantiate } from "cc";
import MapEntity from "../../components/map/MapEntity";
import UiHelper from ".././UiHelper";
import AnimationHelper from ".././AnimationHelper";
import { debugConfig } from "../../../configs/debug";
import { getAnimationName } from "../../../configs/animation";
import { ACTION, DIRECTION } from "../../../types/animation";
import { Monster } from "../../../types/monster";
import { NPC, MapTeleportPoint } from "../../../types/map";
import LayerManager from "../../core/LayerManager";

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
    // 只装待机片段：attack/injured/die 等由 MonsterAI 切动作前按需补装，
    // 避免进图一帧内为几百只怪各造 40 个动画状态（见 AnimationHelper.useMonsterAnimationPartial）
    const animate = AnimationHelper.useMonsterAnimationPartial(getAnimationName(ACTION.STAND, DIRECTION.DOWN), animationNode, monster.out, monster.speedRate);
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

/**
 * 地图实体 prefab 注入（#2166）：Game 场景把两份 prefab 静态注入，缺注入时创建实体直接抛错
 *
 * 不放 resources.load —— 与 npcDialogPrefab / mapTeleportDialogPrefab 同款静态注入口径；
 * 也不在缺注入时退回代码拼（#2142 硬规则，fail-fast 才不会被静默降级蒙混过关）。
 */
const entityPrefabs: { npc: Prefab | null; teleport: Prefab | null } = { npc: null, teleport: null };
export function setMapEntityPrefabs(npc: Prefab | null, teleport: Prefab | null): void {
  entityPrefabs.npc = npc;
  entityPrefabs.teleport = teleport;
}

/** 实例化一份地图实体 prefab，取回根组件（缺 prefab / 缺组件都 fail-fast） */
function instantiateEntity(prefab: Prefab | null, kind: string): { root: Node; view: MapEntity } {
  if (!prefab) throw new Error(`[map-entity] ${kind} prefab 未注入：请确认 Game 场景的 npcEntityPrefab / teleportEntityPrefab 已绑定`);
  const root = instantiate(prefab) as Node;
  const view = root.getComponent(MapEntity);
  if (!view) throw new Error(`[map-entity] ${kind} prefab 根上缺 MapEntity 组件`);
  return { root, view };
}

  /** 创建NPC节点主体（名字 + 外观动画），位置与点击事件由调用方处理 */
export function createNpcNode(npc: NPC) {
    const { root, view } = instantiateEntity(entityPrefabs.npc, "NPC");
    root.name = "npc_node"; // 层级里保持旧名（调用方不按名取，仅便于定位）
    // 名字 / 缩放 / 偏移都是后端快照数据；外观几何（100×170 / 名字条 100×20 / 精灵区 100×150）全在 prefab
    view.setName(npc.label);
    if (npc.scale) view.setArtScale(npc.scale.x, npc.scale.y);
    if (npc.position) view.setArtPosition(npc.position.x, npc.position.y);
    if (view.artNode && isValid(view.artNode, true)) AnimationHelper.playLoopWithDir("npc", view.artNode, npc.src);
    return root;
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
    const { root, view } = instantiateEntity(entityPrefabs.teleport, "传送点");
    root.name = "teleport_node";
    // 名字 / 缩放 / 偏移 / 光效都是后端快照数据；几何全在 prefab（与 NPC 逐项同构）
    view.setName(point.label);
    view.setArtScale(point.scaleX, point.scaleY);
    view.setArtPosition(point.posX, point.posY);
    if (view.artNode && isValid(view.artNode, true)) AnimationHelper.playLoopWithDir("teleport", view.artNode, point.src);
    if (point.effect && view.effectNode && isValid(view.effectNode, true)) {
      view.effectNode.active = true;
      view.setEffectPosition(point.posX, point.posY);
      AnimationHelper.playLoopAtlasWithDuration("teleport_effect", view.effectNode, point.effect);
    }
    return root;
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


