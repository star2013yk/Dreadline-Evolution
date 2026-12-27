import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { TrainRig } from '../world/TrainRig';

interface SteamPuff {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  kind: 'chimney' | 'valve' | 'hit';
}

/**
 * 蒸汽粒子特效（V2）
 * - 烟囱主烟柱（随 trainSpeed 向后拉伸；停车时缓慢垂直上飘）
 * - 左右气缸短促泄压喷汽（停车进站时爆发一次大泄压）
 * - 近战命中打击碎屑/尘土反馈
 */
export class SteamFX {
  public readonly group = new THREE.Group();

  private readonly puffs: SteamPuff[] = [];
  private readonly puffGeo: THREE.IcosahedronGeometry;
  private readonly steamMat: THREE.MeshStandardMaterial;
  private readonly valveMat: THREE.MeshStandardMaterial;
  private readonly hitMat: THREE.MeshBasicMaterial;

  private chimneyAccum = 0;
  private valveTimer = 1.6;
  private worldPos = new THREE.Vector3();
  private unsubscribers: Array<() => void> = [];

  constructor(
    private readonly train: TrainRig,
    private readonly bus: EventBus,
  ) {
    this.group.name = 'SteamFX';

    this.puffGeo = new THREE.IcosahedronGeometry(0.42, 0);
    this.steamMat = new THREE.MeshStandardMaterial({
      color: '#cfd4dc',
      roughness: 1,
      metalness: 0,
      transparent: true,
      opacity: 0.56,
    });
    this.valveMat = new THREE.MeshStandardMaterial({
      color: '#eef4fa',
      roughness: 1,
      metalness: 0,
      transparent: true,
      opacity: 0.68,
    });
    this.hitMat = new THREE.MeshBasicMaterial({
      color: '#ffd18a',
      transparent: true,
      opacity: 0.85,
    });

    // 预分配 64 个粒子池
    for (let i = 0; i < 64; i++) {
      const kind: SteamPuff['kind'] = i < 40 ? 'chimney' : i < 54 ? 'valve' : 'hit';
      const mat = kind === 'chimney' ? this.steamMat : kind === 'valve' ? this.valveMat : this.hitMat;
      const mesh = new THREE.Mesh(this.puffGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.puffs.push({
        mesh,
        vel: new THREE.Vector3(),
        age: 99,
        maxAge: 1,
        baseScale: 1,
        kind,
      });
    }

    this.unsubscribers.push(
      this.bus.on('zombie:hit', ({ position }) => {
        const origin = new THREE.Vector3(position.x, position.y, position.z);
        for (let i = 0; i < 3; i++) {
          this.spawnPuff(
            'hit',
            origin,
            new THREE.Vector3(
              (Math.random() - 0.5) * 4.5,
              1.4 + Math.random() * 2.2,
              (Math.random() - 0.5) * 4.5,
            ),
            0.22 + Math.random() * 0.14,
            0.24 + Math.random() * 0.16,
          );
        }
      }),
      this.bus.on('state:change', ({ to }) => {
        if (to === 'STOPPING' || to === 'EXPLORING') {
          this.burstValve('L');
          this.burstValve('R');
        }
      }),
    );
  }

  public burstValve(side: 'L' | 'R'): void {
    const socket = side === 'L' ? this.train.sockets.valveL : this.train.sockets.valveR;
    socket.getWorldPosition(this.worldPos);
    const dirX = side === 'L' ? -1 : 1;
    for (let i = 0; i < 5; i++) {
      this.spawnPuff(
        'valve',
        this.worldPos,
        new THREE.Vector3(
          dirX * (3.2 + Math.random() * 2.2),
          0.4 + Math.random() * 1.1,
          (Math.random() - 0.5) * 1.4,
        ),
        0.5 + Math.random() * 0.3,
        0.38 + Math.random() * 0.25,
      );
    }
    this.bus.emit('train:valve', { side });
  }

  private spawnPuff(
    kind: SteamPuff['kind'],
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    maxAge: number,
    baseScale: number,
  ): void {
    const slot = this.puffs.find((p) => p.kind === kind && !p.mesh.visible);
    if (!slot) return;
    slot.mesh.position.copy(origin);
    slot.mesh.visible = true;
    slot.mesh.scale.setScalar(baseScale);
    slot.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    slot.vel.copy(vel);
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.baseScale = baseScale;
  }

  public update(dt: number, trainSpeed: number): void {
    // 烟囱主烟柱（停车时变缓慢直冒，行驶时被速度拉长）
    const rate = 4.5 + trainSpeed * 0.38;
    this.chimneyAccum += dt * rate;
    while (this.chimneyAccum >= 1) {
      this.chimneyAccum -= 1;
      this.train.sockets.chimney.getWorldPosition(this.worldPos);
      this.worldPos.y += 0.15;
      this.spawnPuff(
        'chimney',
        this.worldPos,
        new THREE.Vector3(
          (Math.random() - 0.5) * 0.9,
          2.2 + Math.random() * 1.3,
          trainSpeed * 0.55 + (Math.random() - 0.3) * 1.4,
        ),
        1.45 + Math.random() * 0.65,
        0.55 + Math.random() * 0.3,
      );
    }

    // 侧阀间歇泄压喷汽
    this.valveTimer -= dt;
    if (this.valveTimer <= 0) {
      this.valveTimer = trainSpeed < 1 ? 3.8 + Math.random() * 2.2 : 1.7 + Math.random() * 1.9;
      this.burstValve(Math.random() > 0.5 ? 'L' : 'R');
    }

    // 更新粒子池
    for (const p of this.puffs) {
      if (!p.mesh.visible) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.mesh.visible = false;
        continue;
      }
      const life = p.age / p.maxAge;
      p.mesh.position.addScaledVector(p.vel, dt);
      if (p.kind === 'chimney') {
        const growth = 1 + life * 2.2;
        p.mesh.scale.set(
          p.baseScale * growth,
          p.baseScale * growth * 0.82,
          p.baseScale * growth * (1 + trainSpeed * 0.025),
        );
      } else if (p.kind === 'valve') {
        p.mesh.scale.setScalar(p.baseScale * (1 + life * 1.4));
      } else {
        p.mesh.scale.setScalar(p.baseScale * (1 - life));
      }
    }
  }

  public dispose(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers.length = 0;
    this.puffGeo.dispose();
    this.steamMat.dispose();
    this.valveMat.dispose();
    this.hitMat.dispose();
  }
}
