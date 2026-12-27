import * as THREE from 'three';

export type LootKind = 'food' | 'materials' | 'both';

/**
 * 废弃建筑内的搜刮点（LootNode）
 * - 靠近按 E 搜刮，产出 food 与 materials
 * - 拾取后标记为 looted，视觉暗淡并下沉盖板，防止重复刷取
 */
export class LootNode {
  public readonly group = new THREE.Group();
  public readonly worldPos = new THREE.Vector3();
  public looted = false;

  private readonly beacon: THREE.Mesh;
  private readonly boxMat: THREE.MeshStandardMaterial;
  private readonly beaconMat: THREE.MeshBasicMaterial;
  private readonly lid: THREE.Mesh;

  constructor(
    public readonly id: string,
    public readonly label: string,
    public readonly x: number,
    public readonly z: number,
    public readonly foodAmount: number,
    public readonly materialsAmount: number,
    sharedCrateGeo: THREE.BoxGeometry,
    sharedLidGeo: THREE.BoxGeometry,
    sharedBeaconGeo: THREE.OctahedronGeometry,
  ) {
    this.group.name = `loot_${id}`;
    this.group.position.set(x, 0, z);
    this.worldPos.set(x, 0.5, z);

    const kind = this.getKind();
    const crateColor = kind === 'food' ? '#7a5934' : kind === 'materials' ? '#4f5d6b' : '#6c5a44';
    const beaconColor = kind === 'food' ? '#7be088' : kind === 'materials' ? '#72c5ff' : '#ffd166';

    this.boxMat = new THREE.MeshStandardMaterial({
      color: crateColor,
      roughness: 0.85,
      metalness: 0.16,
    });
    const crate = new THREE.Mesh(sharedCrateGeo, this.boxMat);
    crate.position.y = 0.36;
    crate.castShadow = true;
    crate.receiveShadow = true;
    this.group.add(crate);

    this.lid = new THREE.Mesh(sharedLidGeo, this.boxMat);
    this.lid.position.y = 0.74;
    this.lid.castShadow = true;
    this.group.add(this.lid);

    this.beaconMat = new THREE.MeshBasicMaterial({
      color: beaconColor,
      transparent: true,
      opacity: 0.9,
    });
    this.beacon = new THREE.Mesh(sharedBeaconGeo, this.beaconMat);
    this.beacon.position.y = 1.45;
    this.group.add(this.beacon);
  }

  public getKind(): LootKind {
    if (this.foodAmount > 0 && this.materialsAmount > 0) return 'both';
    return this.foodAmount > 0 ? 'food' : 'materials';
  }

  public distanceTo(x: number, z: number): number {
    return Math.hypot(this.x - x, this.z - z);
  }

  public loot(): { food: number; materials: number; kind: LootKind } | null {
    if (this.looted) return null;
    this.looted = true;
    this.beacon.visible = false;
    this.lid.rotation.x = -0.85;
    this.lid.position.set(0, 0.88, -0.28);
    this.boxMat.color.set('#33363c');
    return {
      food: this.foodAmount,
      materials: this.materialsAmount,
      kind: this.getKind(),
    };
  }

  public resetVisual(): void {
    this.looted = false;
    this.beacon.visible = true;
    this.lid.rotation.x = 0;
    this.lid.position.set(0, 0.74, 0);
    const kind = this.getKind();
    this.boxMat.color.set(kind === 'food' ? '#7a5934' : kind === 'materials' ? '#4f5d6b' : '#6c5a44');
  }

  public update(elapsed: number): void {
    if (this.looted) return;
    this.beacon.position.y = 1.38 + Math.sin(elapsed * 3.8 + this.x) * 0.14;
    this.beacon.rotation.y = elapsed * 2.1;
  }

  public dispose(): void {
    this.boxMat.dispose();
    this.beaconMat.dispose();
  }
}
