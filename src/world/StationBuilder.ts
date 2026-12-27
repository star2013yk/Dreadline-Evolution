import * as THREE from 'three';
import { LootNode } from './LootNode';

export interface ColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Station 01 废弃站点建筑群
 * - 停车/探索态时激活并从雾效远处停靠到位
 * - 包含 4 栋低模废弃建筑（便利店残骸、维修棚、断墙仓库、值班哨亭）
 * - 每栋建筑留有宽敞门洞与简单 AABB 碰撞体，内部布置 LootNode 搜刮点
 */
export class StationBuilder {
  public readonly group = new THREE.Group();
  public readonly lootNodes: LootNode[] = [];
  public readonly colliders: ColliderBox[] = [];
  public readonly spawnPoints: Array<{ x: number; z: number }> = [];

  // 探索态允许移动的世界边界
  public readonly worldBounds: ColliderBox = {
    minX: -12.5,
    maxX: 16.5,
    minZ: -11.5,
    maxZ: 12.5,
  };

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly concreteMat: THREE.MeshStandardMaterial;
  private readonly wallMat: THREE.MeshStandardMaterial;
  private readonly rustMetalMat: THREE.MeshStandardMaterial;
  private readonly darkFloorMat: THREE.MeshStandardMaterial;
  private readonly awningMat: THREE.MeshStandardMaterial;
  private readonly signMat: THREE.MeshStandardMaterial;
  private readonly unitBox = new THREE.BoxGeometry(1, 1, 1);
  private readonly crateGeo = new THREE.BoxGeometry(0.92, 0.72, 0.72);
  private readonly lidGeo = new THREE.BoxGeometry(0.96, 0.12, 0.76);
  private readonly beaconGeo = new THREE.OctahedronGeometry(0.18, 0);

  private active = false;
  private visitCount = 0;

  constructor() {
    this.group.name = 'Station01';
    this.group.visible = false;

    this.concreteMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#474b52', roughness: 0.94, metalness: 0.05 }));
    this.wallMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#58534c', roughness: 0.92, metalness: 0.06 }));
    this.rustMetalMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#5e4334', roughness: 0.82, metalness: 0.36 }));
    this.darkFloorMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#31343a', roughness: 0.96, metalness: 0.04 }));
    this.awningMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#7a4a32', roughness: 0.88, metalness: 0.14 }));
    this.signMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#c9a66b',
        emissive: '#8f6224',
        emissiveIntensity: 0.35,
        roughness: 0.65,
      }),
    );

    this.geometries.push(this.unitBox, this.crateGeo, this.lidGeo, this.beaconGeo);

    this.buildPlatform();
    this.buildConvenienceStore();
    this.buildMaintenanceShed();
    this.buildCargoWarehouse();
    this.buildSignalBooth();
    this.initZombieSpawnPoints();
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private addWall(cx: number, cz: number, w: number, h: number, d: number, mat: THREE.Material, solid = true): void {
    const m = new THREE.Mesh(this.unitBox, mat);
    m.scale.set(w, h, d);
    m.position.set(cx, h * 0.5, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    this.group.add(m);
    if (solid) {
      this.colliders.push({
        minX: cx - w * 0.5,
        maxX: cx + w * 0.5,
        minZ: cz - d * 0.5,
        maxZ: cz + d * 0.5,
      });
    }
  }

  private addLoot(id: string, label: string, x: number, z: number, food: number, materials: number): void {
    const node = new LootNode(
      id,
      label,
      x,
      z,
      food,
      materials,
      this.crateGeo,
      this.lidGeo,
      this.beaconGeo,
    );
    this.lootNodes.push(node);
    this.group.add(node.group);
  }

  private buildPlatform(): void {
    // 站台主混凝土台面（紧贴列车右侧车门）
    const platform = new THREE.Mesh(this.unitBox, this.concreteMat);
    platform.scale.set(3.4, 0.24, 15.5);
    platform.position.set(3.65, 0.12, 1.5);
    platform.receiveShadow = true;
    this.group.add(platform);

    // 站台边缘警示条
    const stripe = new THREE.Mesh(this.unitBox, this.signMat);
    stripe.scale.set(0.18, 0.04, 15.2);
    stripe.position.set(2.05, 0.25, 1.5);
    this.group.add(stripe);

    // 站台雨棚立柱与指示牌（只覆盖北半段站台，不遮挡车门踏板与镜头视线）
    for (const z of [-4.2, -0.4]) {
      this.addWall(4.85, z, 0.26, 3.1, 0.26, this.rustMetalMat, false);
    }
    const canopy = new THREE.Mesh(this.unitBox, this.rustMetalMat);
    canopy.scale.set(2.6, 0.18, 5.2);
    canopy.position.set(4.1, 3.15, -2.3);
    canopy.castShadow = true;
    this.group.add(canopy);

    const sign = new THREE.Mesh(this.unitBox, this.signMat);
    sign.scale.set(0.18, 0.62, 2.2);
    sign.position.set(2.82, 2.68, -3.1);
    this.group.add(sign);
  }

  /**
   * 建筑 1：便利店残骸（+X 右前方，宽敞门洞朝向站台）
   */
  private buildConvenienceStore(): void {
    const floor = new THREE.Mesh(this.unitBox, this.darkFloorMat);
    floor.scale.set(5.4, 0.16, 5.2);
    floor.position.set(11.4, 0.08, -2.6);
    floor.receiveShadow = true;
    this.group.add(floor);

    // 后墙 + 侧墙 + 带门洞前墙
    this.addWall(14.0, -2.6, 0.4, 3.0, 5.2, this.wallMat);
    this.addWall(11.4, -5.1, 5.4, 2.8, 0.4, this.wallMat);
    this.addWall(11.4, -0.1, 5.4, 1.6, 0.4, this.wallMat); // 半塌南墙
    this.addWall(8.8, -4.15, 0.4, 2.6, 2.1, this.wallMat); // 前墙北段
    this.addWall(8.8, -0.75, 0.4, 2.3, 1.3, this.wallMat); // 前墙南段

    // 破损雨棚
    const awning = new THREE.Mesh(this.unitBox, this.awningMat);
    awning.scale.set(1.4, 0.16, 4.6);
    awning.position.set(8.2, 2.55, -2.6);
    awning.rotation.z = 0.18;
    awning.castShadow = true;
    this.group.add(awning);

    this.addLoot('store_food', '便利店货架（食物/素材）', 12.6, -3.7, 2, 12);
    this.addLoot('store_mat', '收银台铁箱（素材）', 12.5, -1.5, 0, 18);
  }

  /**
   * 建筑 2：机务维修棚（+X 右后方，三面墙敞开）
   */
  private buildMaintenanceShed(): void {
    const floor = new THREE.Mesh(this.unitBox, this.darkFloorMat);
    floor.scale.set(5.6, 0.16, 4.8);
    floor.position.set(11.2, 0.08, 6.2);
    floor.receiveShadow = true;
    this.group.add(floor);

    this.addWall(13.9, 6.2, 0.4, 2.9, 4.8, this.rustMetalMat);
    this.addWall(11.2, 8.5, 5.6, 2.4, 0.4, this.wallMat);
    this.addWall(8.5, 7.6, 0.4, 2.2, 1.8, this.rustMetalMat);

    // 倾斜铁皮棚顶（半敞开不遮视野）
    const roof = new THREE.Mesh(this.unitBox, this.rustMetalMat);
    roof.scale.set(5.8, 0.16, 2.6);
    roof.position.set(11.2, 3.0, 7.3);
    roof.rotation.x = 0.12;
    this.group.add(roof);

    this.addLoot('shed_mat', '维修工具箱（素材）', 12.6, 7.1, 0, 24);
    this.addLoot('shed_food', '工人补给袋（食物）', 10.6, 5.1, 1, 8);
  }

  /**
   * 建筑 3：断墙货运仓库（-X 轨道左侧，跨过铁轨可搜刮）
   */
  private buildCargoWarehouse(): void {
    const floor = new THREE.Mesh(this.unitBox, this.darkFloorMat);
    floor.scale.set(5.8, 0.16, 6.2);
    floor.position.set(-7.6, 0.08, 2.8);
    floor.receiveShadow = true;
    this.group.add(floor);

    this.addWall(-10.4, 2.8, 0.45, 3.3, 6.2, this.wallMat);
    this.addWall(-7.6, 5.8, 5.8, 2.9, 0.45, this.wallMat);
    this.addWall(-7.6, -0.2, 5.8, 1.8, 0.45, this.wallMat);

    this.addLoot('warehouse_both', '货运补给箱（食物/素材）', -8.8, 3.5, 2, 22);
  }

  /**
   * 建筑 4：值班哨亭（+X 前方靠近轨道）
   */
  private buildSignalBooth(): void {
    const floor = new THREE.Mesh(this.unitBox, this.darkFloorMat);
    floor.scale.set(2.8, 0.16, 2.8);
    floor.position.set(6.8, 0.08, -7.8);
    floor.receiveShadow = true;
    this.group.add(floor);

    this.addWall(8.1, -7.8, 0.35, 2.6, 2.8, this.wallMat);
    this.addWall(6.8, -9.1, 2.8, 2.6, 0.35, this.wallMat);

    this.addLoot('booth_food', '值班室罐头箱（食物）', 7.1, -7.9, 2, 6);
  }

  private initZombieSpawnPoints(): void {
    this.spawnPoints.push(
      { x: 10.5, z: -6.8 },
      { x: 13.8, z: 2.2 },
      { x: 12.2, z: 9.8 },
      { x: 7.5, z: 10.2 },
      { x: -5.8, z: 4.5 },
      { x: -6.2, z: -4.2 },
      { x: 9.2, z: -2.6 },
      { x: 10.8, z: 5.5 },
    );
  }

  public activate(resetLoot: boolean): void {
    if (!this.active) {
      this.active = true;
      this.group.visible = true;
      this.visitCount += 1;
      if (resetLoot || this.visitCount > 1) {
        for (const node of this.lootNodes) {
          node.resetVisual();
        }
      }
    }
  }

  public deactivate(): void {
    this.active = false;
    this.group.visible = false;
  }

  public isActive(): boolean {
    return this.active;
  }

  public findNearestLoot(x: number, z: number, maxRange = 2.0): LootNode | null {
    let best: LootNode | null = null;
    let bestDist = maxRange;
    for (const node of this.lootNodes) {
      if (node.looted) continue;
      const d = node.distanceTo(x, z);
      if (d <= bestDist) {
        best = node;
        bestDist = d;
      }
    }
    return best;
  }

  public update(elapsed: number): void {
    if (!this.active) return;
    for (const node of this.lootNodes) {
      node.update(elapsed);
    }
  }

  public dispose(): void {
    for (const node of this.lootNodes) node.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
