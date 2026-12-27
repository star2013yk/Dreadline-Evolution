import * as THREE from 'three';

/**
 * 铁轨与“零碎方路、断墙、残柱、断裂钢筋”区块池化滚动系统
 * - 12 个 Chunk 环形复用，按 trainSpeed 向 +Z 方向（列车前进方向为 -Z）滚动
 * - 交界处通过低矮碎石、积灰和指数雾效弱化拼接缝
 */
export class ChunkManager {
  public readonly group = new THREE.Group();
  private readonly chunks: THREE.Group[] = [];
  private readonly chunkLength = 12;
  private readonly chunkCount = 12;
  private readonly recyclZ = 34;

  // 共享几何体与材质，降低显存与 Draw Call
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly groundMat: THREE.MeshStandardMaterial;
  private readonly railMat: THREE.MeshStandardMaterial;
  private readonly sleeperMat: THREE.MeshStandardMaterial;
  private readonly slabMat: THREE.MeshStandardMaterial;
  private readonly ruinMat: THREE.MeshStandardMaterial;
  private readonly darkConcreteMat: THREE.MeshStandardMaterial;
  private readonly rebarMat: THREE.MeshStandardMaterial;
  private readonly dustMat: THREE.MeshStandardMaterial;

  private readonly railGeo: THREE.BoxGeometry;
  private readonly sleeperGeo: THREE.BoxGeometry;
  private readonly groundGeo: THREE.BoxGeometry;
  private readonly slabGeo: THREE.BoxGeometry;
  private readonly wallGeo: THREE.BoxGeometry;
  private readonly pillarGeo: THREE.BoxGeometry;
  private readonly rebarGeo: THREE.CylinderGeometry;
  private readonly rubbleGeo: THREE.DodecahedronGeometry;

  constructor() {
    this.group.name = 'ChunkWorld';

    this.groundMat = new THREE.MeshStandardMaterial({ color: '#2b2c2f', roughness: 0.96, metalness: 0.04 });
    this.railMat = new THREE.MeshStandardMaterial({ color: '#6b6f76', roughness: 0.48, metalness: 0.78 });
    this.sleeperMat = new THREE.MeshStandardMaterial({ color: '#3b2e24', roughness: 0.95, metalness: 0.05 });
    this.slabMat = new THREE.MeshStandardMaterial({ color: '#45484f', roughness: 0.92, metalness: 0.06 });
    this.ruinMat = new THREE.MeshStandardMaterial({ color: '#393c43', roughness: 0.94, metalness: 0.05 });
    this.darkConcreteMat = new THREE.MeshStandardMaterial({ color: '#2f3238', roughness: 0.97, metalness: 0.04 });
    this.rebarMat = new THREE.MeshStandardMaterial({ color: '#6e4532', roughness: 0.75, metalness: 0.55 });
    this.dustMat = new THREE.MeshStandardMaterial({ color: '#53514b', roughness: 1.0, metalness: 0.0 });

    this.materials.push(
      this.groundMat,
      this.railMat,
      this.sleeperMat,
      this.slabMat,
      this.ruinMat,
      this.darkConcreteMat,
      this.rebarMat,
      this.dustMat,
    );

    this.groundGeo = new THREE.BoxGeometry(64, 0.5, this.chunkLength + 0.08);
    this.railGeo = new THREE.BoxGeometry(0.16, 0.2, this.chunkLength + 0.08);
    this.sleeperGeo = new THREE.BoxGeometry(2.8, 0.14, 0.34);
    this.slabGeo = new THREE.BoxGeometry(1, 0.22, 1);
    this.wallGeo = new THREE.BoxGeometry(1, 1, 1);
    this.pillarGeo = new THREE.BoxGeometry(0.65, 1, 0.65);
    this.rebarGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.2, 5);
    this.rubbleGeo = new THREE.DodecahedronGeometry(0.35, 0);

    this.geometries.push(
      this.groundGeo,
      this.railGeo,
      this.sleeperGeo,
      this.slabGeo,
      this.wallGeo,
      this.pillarGeo,
      this.rebarGeo,
      this.rubbleGeo,
    );

    for (let i = 0; i < this.chunkCount; i++) {
      const chunk = this.buildChunk(i);
      chunk.position.z = this.recyclZ - i * this.chunkLength;
      this.chunks.push(chunk);
      this.group.add(chunk);
    }
  }

  private buildChunk(index: number): THREE.Group {
    const chunk = new THREE.Group();
    chunk.name = `chunk_${index}`;

    // 基础碎土与道床
    const ground = new THREE.Mesh(this.groundGeo, this.groundMat);
    ground.position.y = -0.25;
    ground.receiveShadow = true;
    chunk.add(ground);

    // 居中道砟路基（稍高于两侧）
    const ballast = new THREE.Mesh(this.slabGeo, this.darkConcreteMat);
    ballast.scale.set(4.1, 0.72, this.chunkLength + 0.06);
    ballast.position.set(0, 0.02, 0);
    ballast.receiveShadow = true;
    chunk.add(ballast);

    // 两条居中铁轨
    const railL = new THREE.Mesh(this.railGeo, this.railMat);
    railL.position.set(-0.9, 0.2, 0);
    railL.castShadow = true;
    railL.receiveShadow = true;
    chunk.add(railL);

    const railR = new THREE.Mesh(this.railGeo, this.railMat);
    railR.position.set(0.9, 0.2, 0);
    railR.castShadow = true;
    railR.receiveShadow = true;
    chunk.add(railR);

    // 枕木
    const sleeperCount = 8;
    const step = this.chunkLength / sleeperCount;
    for (let s = 0; s < sleeperCount; s++) {
      const sleeper = new THREE.Mesh(this.sleeperGeo, this.sleeperMat);
      sleeper.position.set(0, 0.09, -this.chunkLength / 2 + step * (s + 0.5));
      sleeper.receiveShadow = true;
      chunk.add(sleeper);
    }

    // 两侧动态变体容器（回收时重新布置）
    const props = new THREE.Group();
    props.name = 'props';
    chunk.add(props);
    this.populateProps(props, index * 1337 + 17);

    return chunk;
  }

  private populateProps(props: THREE.Group, seed: number): void {
    while (props.children.length > 0) {
      props.remove(props.children[0]);
    }

    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    // 左右两侧“零碎方路”方块拼板
    for (const side of [-1, 1]) {
      const slabCount = 5 + Math.floor(rand() * 3);
      for (let i = 0; i < slabCount; i++) {
        const w = 1.6 + rand() * 3.1;
        const d = 1.6 + rand() * 3.2;
        const x = side * (3.8 + rand() * 14.5);
        const z = -this.chunkLength / 2 + rand() * this.chunkLength;
        const slab = new THREE.Mesh(this.slabGeo, rand() > 0.45 ? this.slabMat : this.darkConcreteMat);
        slab.scale.set(w, 0.55 + rand() * 0.75, d);
        slab.position.set(x, rand() * 0.08 - 0.04, z);
        slab.rotation.set((rand() - 0.5) * 0.06, (rand() - 0.5) * 0.25, (rand() - 0.5) * 0.06);
        slab.receiveShadow = true;
        props.add(slab);
      }

      // 断墙 / 残柱 / 断裂钢筋（保证不侵入列车中心走廊 |x| < 6.8）
      const ruinCount = 2 + Math.floor(rand() * 2);
      for (let i = 0; i < ruinCount; i++) {
        const x = side * (7.2 + rand() * 14);
        const z = -this.chunkLength / 2 + 1.2 + rand() * (this.chunkLength - 2.4);
        const kind = rand();

        if (kind < 0.5) {
          // 断墙
          const wallH = 1.4 + rand() * 3.6;
          const wallW = 2.0 + rand() * 3.2;
          const wall = new THREE.Mesh(this.wallGeo, this.ruinMat);
          wall.scale.set(wallW, wallH, 0.55 + rand() * 0.35);
          wall.position.set(x, wallH * 0.5 - 0.1, z);
          wall.rotation.y = (rand() - 0.5) * 0.65;
          wall.castShadow = true;
          wall.receiveShadow = true;
          props.add(wall);

          // 顶部断裂钢筋
          for (let r = 0; r < 2; r++) {
            const rebar = new THREE.Mesh(this.rebarGeo, this.rebarMat);
            rebar.position.set(x + (rand() - 0.5) * 1.1, wallH + 0.25, z + (rand() - 0.5) * 0.2);
            rebar.rotation.set((rand() - 0.5) * 0.7, 0, (rand() - 0.5) * 0.8);
            props.add(rebar);
          }
        } else {
          // 残柱
          const pillarH = 2.2 + rand() * 4.4;
          const pillar = new THREE.Mesh(this.pillarGeo, this.darkConcreteMat);
          pillar.scale.set(1 + rand() * 0.6, pillarH, 1 + rand() * 0.6);
          pillar.position.set(x, pillarH * 0.5 - 0.1, z);
          pillar.rotation.z = (rand() - 0.5) * 0.14;
          pillar.castShadow = true;
          pillar.receiveShadow = true;
          props.add(pillar);
        }
      }

      // 接缝处的低矮碎石与积灰，弱化 Chunk 边界
      const seamRubbleCount = 5;
      for (let i = 0; i < seamRubbleCount; i++) {
        const rubble = new THREE.Mesh(this.rubbleGeo, this.dustMat);
        const edgeZ = rand() > 0.5 ? -this.chunkLength / 2 : this.chunkLength / 2;
        rubble.position.set(side * (2.1 + rand() * 9), 0.08, edgeZ + (rand() - 0.5) * 1.1);
        const sc = 0.5 + rand() * 1.3;
        rubble.scale.set(sc * 1.3, sc * 0.55, sc);
        rubble.rotation.set(rand(), rand(), rand());
        props.add(rubble);
      }
    }
  }

  public update(dt: number, trainSpeed: number): void {
    const dz = trainSpeed * dt;
    let minZ = Infinity;
    for (const chunk of this.chunks) {
      chunk.position.z += dz;
      if (chunk.position.z < minZ) minZ = chunk.position.z;
    }

    for (const chunk of this.chunks) {
      if (chunk.position.z > this.recyclZ + this.chunkLength) {
        chunk.position.z = minZ - this.chunkLength;
        minZ = chunk.position.z;
        const props = chunk.getObjectByName('props') as THREE.Group | undefined;
        if (props) {
          this.populateProps(props, Math.floor(Math.random() * 100000) + 1);
        }
      }
    }
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
