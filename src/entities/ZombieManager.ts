import * as THREE from 'three';
import type { EventBus, GameState } from '../core/EventBus';
import type { TrainRig } from '../world/TrainRig';
import type { StationBuilder } from '../world/StationBuilder';
import type { SurvivalStats } from './SurvivalStats';

type ZombieAI = 'PATROL' | 'CHASE' | 'ATTACK';

interface ZombieUnit {
  mesh: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  active: boolean;
  ai: ZombieAI;
  hp: number;
  maxHp: number;
  speed: number;
  patrolAnchorX: number;
  patrolAnchorZ: number;
  patrolAngle: number;
  knockVx: number;
  knockVz: number;
  hitFlash: number;
  stunTimer: number;
  attackTimer: number;
  attackWindup: boolean;
  animOffset: number;
  baseColor: THREE.Color;
}

/**
 * 丧尸对象池与三段式地面 AI（V2）
 * - EXPLORING 状态：在 Station 01 建筑外围巡逻，发现主角后地面追击，近身前摇攻击
 * - 被棍棒命中：受击闪白、硬直、强击退；死亡回收并掉落食物/素材
 * - DRIVING / DEPARTING 状态：清理重置站点尸群，不干扰行进态纯蒸汽视觉
 */
export class ZombieManager {
  public readonly group = new THREE.Group();
  private readonly pool: ZombieUnit[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];

  private readonly aggroRadius = 9.5;
  private readonly attackRange = 1.48;
  private readonly playerPos = new THREE.Vector3();

  private readonly palette = [
    new THREE.Color('#6c7f62'),
    new THREE.Color('#706b5c'),
    new THREE.Color('#5a6b65'),
  ];

  constructor(
    private readonly train: TrainRig,
    private readonly bus: EventBus,
  ) {
    this.group.name = 'ZombiePool';

    const torsoGeo = this.trackGeo(new THREE.BoxGeometry(0.56, 0.72, 0.34));
    const headGeo = this.trackGeo(new THREE.BoxGeometry(0.38, 0.38, 0.38));
    const armGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.56, 0.16));
    const legGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.52, 0.18));
    const pantsMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#2b2d34', roughness: 0.95 }));
    const eyeMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#ff5252' }));
    const eyeGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.06, 0.04));

    for (let i = 0; i < 24; i++) {
      const baseColor = this.palette[i % this.palette.length].clone();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.9,
        metalness: 0.06,
      });
      this.sharedMaterials.push(bodyMat);

      const g = new THREE.Group();
      g.visible = false;

      const torso = new THREE.Mesh(torsoGeo, bodyMat);
      torso.position.y = 0.88;
      torso.castShadow = true;
      g.add(torso);

      const head = new THREE.Mesh(headGeo, bodyMat);
      head.position.y = 1.46;
      head.castShadow = true;
      g.add(head);

      const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
      eyeL.position.set(-0.08, 1.48, 0.19);
      g.add(eyeL);
      const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
      eyeR.position.set(0.08, 1.48, 0.19);
      g.add(eyeR);

      const armL = new THREE.Mesh(armGeo, bodyMat);
      armL.position.set(-0.36, 0.98, 0.24);
      armL.rotation.x = -Math.PI / 2.2;
      g.add(armL);

      const armR = new THREE.Mesh(armGeo, bodyMat);
      armR.position.set(0.36, 0.98, 0.24);
      armR.rotation.x = -Math.PI / 2.2;
      g.add(armR);

      const legL = new THREE.Mesh(legGeo, pantsMat);
      legL.position.set(-0.15, 0.28, 0);
      g.add(legL);

      const legR = new THREE.Mesh(legGeo, pantsMat);
      legR.position.set(0.15, 0.28, 0);
      g.add(legR);

      this.group.add(g);
      this.pool.push({
        mesh: g,
        bodyMat,
        active: false,
        ai: 'PATROL',
        hp: 56,
        maxHp: 56,
        speed: 2.5,
        patrolAnchorX: 0,
        patrolAnchorZ: 0,
        patrolAngle: Math.random() * Math.PI * 2,
        knockVx: 0,
        knockVz: 0,
        hitFlash: 0,
        stunTimer: 0,
        attackTimer: 0,
        attackWindup: false,
        animOffset: Math.random() * Math.PI * 2,
        baseColor,
      });
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.sharedMaterials.push(mat);
    return mat;
  }

  public spawnStationHorde(station: StationBuilder): void {
    this.clearAll();
    station.spawnPoints.forEach((pt, idx) => {
      const unit = this.pool[idx];
      if (!unit) return;
      unit.active = true;
      unit.ai = 'PATROL';
      unit.hp = 56;
      unit.maxHp = 56;
      unit.speed = 2.2 + (idx % 3) * 0.42;
      unit.patrolAnchorX = pt.x;
      unit.patrolAnchorZ = pt.z;
      unit.patrolAngle = Math.random() * Math.PI * 2;
      unit.knockVx = 0;
      unit.knockVz = 0;
      unit.hitFlash = 0;
      unit.stunTimer = 0;
      unit.attackTimer = 0;
      unit.attackWindup = false;
      unit.bodyMat.color.copy(unit.baseColor);
      unit.bodyMat.emissive.set('#000000');
      unit.bodyMat.emissiveIntensity = 0;
      unit.mesh.position.set(pt.x, 0.04, pt.z);
      unit.mesh.visible = true;
    });
  }

  public clearAll(): void {
    for (const z of this.pool) {
      z.active = false;
      z.mesh.visible = false;
    }
  }

  /**
   * 棍棒扇形近战命中判定
   */
  public hitInCone(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    range: number,
    minDot: number,
    damage: number,
    knockback: number,
  ): number {
    let hits = 0;
    const fx = forward.x;
    const fz = forward.z;
    const flen = Math.hypot(fx, fz) || 1;
    const nfx = fx / flen;
    const nfz = fz / flen;

    for (const z of this.pool) {
      if (!z.active) continue;
      const dx = z.mesh.position.x - origin.x;
      const dz = z.mesh.position.z - origin.z;
      const dist = Math.hypot(dx, dz);
      if (dist > range || dist < 0.001) continue;
      const dot = (dx / dist) * nfx + (dz / dist) * nfz;
      if (dot < minDot && dist > 1.1) continue;

      hits += 1;
      z.hp -= damage;
      z.knockVx += (dx / dist) * knockback;
      z.knockVz += (dz / dist) * knockback;
      z.hitFlash = 0.14;
      z.stunTimer = 0.28;
      z.attackWindup = false;
      z.attackTimer = 0;
      z.bodyMat.emissive.set('#ff9944');
      z.bodyMat.emissiveIntensity = 1.6;

      this.bus.emit('zombie:hit', {
        position: { x: z.mesh.position.x, y: 1.0, z: z.mesh.position.z },
      });

      if (z.hp <= 0) {
        z.active = false;
        z.mesh.visible = false;
        const foodDrop = Math.random() < 0.45 ? 1 : 0;
        const materialsDrop = 6 + Math.floor(Math.random() * 8);
        this.bus.emit('zombie:killed', {
          position: { x: z.mesh.position.x, y: 0.8, z: z.mesh.position.z },
          foodDrop,
          materialsDrop,
        });
      }
    }
    return hits;
  }

  public update(
    dt: number,
    elapsed: number,
    state: GameState,
    playerOnBoard: boolean,
    playerPos: THREE.Vector3,
    stats: SurvivalStats,
  ): void {
    if (state !== 'EXPLORING') return;
    this.playerPos.copy(playerPos);

    for (const z of this.pool) {
      if (!z.active) continue;

      // 闪白衰减
      if (z.hitFlash > 0) {
        z.hitFlash -= dt;
        if (z.hitFlash <= 0) {
          z.bodyMat.emissive.set('#000000');
          z.bodyMat.emissiveIntensity = 0;
        }
      }

      // 击退物理位移与衰减
      z.mesh.position.x += z.knockVx * dt;
      z.mesh.position.z += z.knockVz * dt;
      z.knockVx *= Math.max(0, 1 - dt * 7.5);
      z.knockVz *= Math.max(0, 1 - dt * 7.5);

      // 防止击退穿进火车车身
      if (
        z.mesh.position.x > -this.train.trainHalfWidth - 0.35 &&
        z.mesh.position.x < this.train.trainHalfWidth + 0.35 &&
        z.mesh.position.z > this.train.trainMinZ &&
        z.mesh.position.z < this.train.trainMaxZ
      ) {
        z.mesh.position.x = z.mesh.position.x >= 0 ? this.train.trainHalfWidth + 0.38 : -this.train.trainHalfWidth - 0.38;
      }

      if (z.stunTimer > 0) {
        z.stunTimer -= dt;
        z.mesh.rotation.z = Math.sin(elapsed * 28) * 0.14;
        continue;
      }

      const toPx = this.playerPos.x - z.mesh.position.x;
      const toPz = this.playerPos.z - z.mesh.position.z;
      const dist = Math.hypot(toPx, toPz);

      // 三段式 AI：PATROL / CHASE / ATTACK
      if (playerOnBoard || stats.isDead()) {
        z.ai = 'PATROL';
      } else if (dist <= this.attackRange) {
        z.ai = 'ATTACK';
      } else if (dist <= this.aggroRadius) {
        z.ai = 'CHASE';
      } else if (z.ai === 'CHASE' && dist > this.aggroRadius * 1.45) {
        z.ai = 'PATROL';
      }

      if (z.ai === 'PATROL') {
        z.attackWindup = false;
        z.patrolAngle += dt * 0.55;
        const tx = z.patrolAnchorX + Math.cos(z.patrolAngle) * 1.6;
        const tz = z.patrolAnchorZ + Math.sin(z.patrolAngle) * 1.6;
        const dx = tx - z.mesh.position.x;
        const dz = tz - z.mesh.position.z;
        const len = Math.hypot(dx, dz) || 1;
        z.mesh.position.x += (dx / len) * 0.9 * dt;
        z.mesh.position.z += (dz / len) * 0.9 * dt;
        z.mesh.rotation.y = Math.atan2(dx, dz);
        z.mesh.rotation.z = Math.sin(elapsed * 4 + z.animOffset) * 0.05;
        z.mesh.position.y = 0.04 + Math.abs(Math.sin(elapsed * 5 + z.animOffset)) * 0.04;
      } else if (z.ai === 'CHASE') {
        z.attackWindup = false;
        const len = dist || 1;
        z.mesh.position.x += (toPx / len) * z.speed * dt;
        z.mesh.position.z += (toPz / len) * z.speed * dt;
        z.mesh.rotation.y = Math.atan2(toPx, toPz);
        z.mesh.rotation.z = Math.sin(elapsed * 9 + z.animOffset) * 0.08;
        z.mesh.position.y = 0.04 + Math.abs(Math.sin(elapsed * 9 + z.animOffset)) * 0.09;
      } else if (z.ai === 'ATTACK') {
        z.mesh.rotation.y = Math.atan2(toPx, toPz);
        if (!z.attackWindup) {
          z.attackWindup = true;
          z.attackTimer = 0.42; // 攻击前摇
        }
        z.attackTimer -= dt;
        // 前摇期间略微泛红提示闪避/挥棍打断
        if (z.attackTimer > 0.08) {
          z.bodyMat.emissive.set('#661111');
          z.bodyMat.emissiveIntensity = 0.85;
          z.mesh.rotation.z = -0.18;
        } else if (z.attackTimer <= 0) {
          z.attackWindup = false;
          z.bodyMat.emissive.set('#000000');
          z.bodyMat.emissiveIntensity = 0;
          z.mesh.rotation.z = 0;
          if (dist <= this.attackRange + 0.45 && !playerOnBoard) {
            stats.takeDamage(14);
          }
        }
      }
    }
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.sharedMaterials) m.dispose();
  }
}
