import * as THREE from 'three';
import type { EventBus, GameState } from '../core/EventBus';
import type { TrainRig } from '../world/TrainRig';
import type { StationBuilder, ColliderBox } from '../world/StationBuilder';
import type { ZombieManager } from './ZombieManager';
import type { SurvivalStats } from './SurvivalStats';

/**
 * 主角控制器（V2）
 * - DRIVING / STOPPING / DEPARTING：挂载在 train.bodyGroup 局部坐标系下，在车厢内移动
 * - EXPLORING：脱离 trainRoot 切换至世界坐标系，在 Station 01 站台与废弃建筑间自由探索
 * - 近战棍棒攻击：起手前摇 -> 扇形/距离判定窗口 -> 收招后摇；消耗 stamina（低疲劳仍可轻击）
 * - 受击无敌帧期间闪烁提示
 * - TODO(Mixamo 替换点): 可替换为标准人形骨架 .glb，复用跑动/挥棍/受击动画
 */
export class PlayerController {
  public readonly avatar = new THREE.Group();
  private readonly aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2(0, 0);
  private readonly aimWorld = new THREE.Vector3(4, 1.0, 2);

  private readonly keys = new Set<string>();
  private swingDown = false;
  private onBoardTrain = true;

  // 近战棍棒动画状态
  private swingPhase: 'idle' | 'windup' | 'active' | 'recovery' = 'idle';
  private swingTimer = 0;
  private swingHitDone = false;
  private swingLowStamina = false;
  private readonly batPivot: THREE.Group;
  private readonly swingArcMesh: THREE.Mesh;
  private readonly swingArcMat: THREE.MeshBasicMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly worldPos = new THREE.Vector3();
  private readonly forwardDir = new THREE.Vector3();
  private readonly moveVec = new THREE.Vector3();
  private readonly playerRadius = 0.36;

  constructor(
    private readonly train: TrainRig,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly bus: EventBus,
    private readonly stats: SurvivalStats,
    private readonly onFirstInteraction: () => void,
  ) {
    this.avatar.name = 'playerAvatar';
    this.avatar.position.set(0, this.train.cabinBounds.floorY, 3.25);

    const { batPivot, swingArcMesh, swingArcMat } = this.buildPlaceholderHumanoid();
    this.batPivot = batPivot;
    this.swingArcMesh = swingArcMesh;
    this.swingArcMat = swingArcMat;

    this.train.bodyGroup.add(this.avatar);
    this.train.setRoofHidden(true);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private buildPlaceholderHumanoid() {
    const suitMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#456a82', roughness: 0.65, metalness: 0.18 }));
    const skinMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#d7a98c', roughness: 0.8 }));
    const scarfMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#e66c3c', roughness: 0.85 }));
    const batWoodMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#8f623a', roughness: 0.78, metalness: 0.12 }));
    const tapeMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#2b2d34', roughness: 0.9 }));

    const torso = new THREE.Mesh(this.trackGeo(new THREE.CapsuleGeometry(0.26, 0.56, 6, 10)), suitMat);
    torso.position.y = 0.68;
    torso.castShadow = true;
    this.avatar.add(torso);

    const scarf = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.22, 0.06, 6, 12)), scarfMat);
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 1.08;
    this.avatar.add(scarf);

    const head = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.22, 10, 8)), skinMat);
    head.position.y = 1.32;
    head.castShadow = true;
    this.avatar.add(head);

    // 手持木棍/铁棒枢轴
    const batPivot = new THREE.Group();
    batPivot.position.set(0.32, 0.85, 0.18);
    this.avatar.add(batPivot);

    const handle = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.04, 0.045, 0.36, 7)), tapeMat);
    handle.rotation.x = Math.PI / 2;
    handle.position.set(0, 0, 0.2);
    batPivot.add(handle);

    const shaft = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.065, 0.042, 0.88, 7)), batWoodMat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, 0, 0.78);
    shaft.castShadow = true;
    batPivot.add(shaft);

    // 近战挥棍弧形提示
    const swingArcMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffe0a3',
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      }),
    );
    const swingArcMesh = new THREE.Mesh(
      this.trackGeo(new THREE.RingGeometry(0.85, 2.25, 16, 1, -Math.PI * 0.38, Math.PI * 0.76)),
      swingArcMat,
    );
    swingArcMesh.rotation.x = -Math.PI / 2;
    swingArcMesh.rotation.z = -Math.PI / 2;
    swingArcMesh.position.y = 0.86;
    this.avatar.add(swingArcMesh);

    return { batPivot, swingArcMesh, swingArcMat };
  }

  public isOnBoard(): boolean {
    return this.onBoardTrain;
  }

  public isAttacking(): boolean {
    return this.swingPhase !== 'idle';
  }

  public getWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.avatar.getWorldPosition(target);
  }

  public disembark(): void {
    if (!this.onBoardTrain) return;
    this.onBoardTrain = false;
    this.scene.add(this.avatar);
    this.avatar.position.copy(this.train.boardGroundPos);
    this.avatar.position.y = 0.24;
    this.avatar.rotation.set(0, Math.PI / 2, 0);
    this.train.setRoofHidden(false);
  }

  public board(): void {
    if (this.onBoardTrain) return;
    this.onBoardTrain = true;
    this.train.bodyGroup.add(this.avatar);
    this.avatar.position.copy(this.train.doorLocalPos);
    this.avatar.rotation.set(0, 0, 0);
    this.train.setRoofHidden(true);
  }

  public isNearBoardingDoor(): boolean {
    this.getWorldPosition(this.worldPos);
    if (this.onBoardTrain) {
      return this.avatar.position.x > 0.35 && Math.abs(this.avatar.position.z - this.train.doorLocalPos.z) < 2.2;
    }
    return this.worldPos.distanceTo(this.train.boardGroundPos) < 2.3;
  }

  public startSwing(): void {
    if (this.swingPhase !== 'idle' || this.stats.isDead()) return;
    const { lowStamina } = this.stats.consumeAttackStamina(18);
    this.swingLowStamina = lowStamina;
    this.swingPhase = 'windup';
    this.swingTimer = 0;
    this.swingHitDone = false;
    this.bus.emit('player:swing', { lowStamina });
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.onFirstInteraction();
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onPointerMove = (e: PointerEvent): void => {
    this.pointerNDC.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    this.pointerNDC.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('.hud-panel')) return;
    this.onFirstInteraction();
    this.swingDown = true;
    this.startSwing();
  };

  private onPointerUp = (): void => {
    this.swingDown = false;
  };

  private resolveBoxCollision(box: ColliderBox): void {
    const r = this.playerRadius;
    const nearestX = Math.max(box.minX, Math.min(this.avatar.position.x, box.maxX));
    const nearestZ = Math.max(box.minZ, Math.min(this.avatar.position.z, box.maxZ));
    const dx = this.avatar.position.x - nearestX;
    const dz = this.avatar.position.z - nearestZ;
    const distSq = dx * dx + dz * dz;
    if (distSq < r * r) {
      if (distSq > 0.00001) {
        const dist = Math.sqrt(distSq);
        const push = r - dist;
        this.avatar.position.x += (dx / dist) * push;
        this.avatar.position.z += (dz / dist) * push;
      } else {
        // 内部兜底推出
        const toLeft = Math.abs(this.avatar.position.x - box.minX);
        const toRight = Math.abs(box.maxX - this.avatar.position.x);
        const toBack = Math.abs(this.avatar.position.z - box.minZ);
        const toFront = Math.abs(box.maxZ - this.avatar.position.z);
        const m = Math.min(toLeft, toRight, toBack, toFront);
        if (m === toLeft) this.avatar.position.x = box.minX - r;
        else if (m === toRight) this.avatar.position.x = box.maxX + r;
        else if (m === toBack) this.avatar.position.z = box.minZ - r;
        else this.avatar.position.z = box.maxZ + r;
      }
    }
  }

  public update(
    dt: number,
    elapsed: number,
    state: GameState,
    station: StationBuilder,
    zombies: ZombieManager,
  ): void {
    if (this.stats.isDead()) {
      this.avatar.rotation.z = Math.PI / 2;
      this.avatar.position.y = this.onBoardTrain ? this.train.cabinBounds.floorY + 0.2 : 0.25;
      return;
    }
    this.avatar.rotation.z = 0;

    // 受击无敌帧闪烁反馈
    if (this.stats.isInvulnerable()) {
      this.avatar.visible = Math.floor(elapsed * 18) % 2 === 0;
    } else {
      this.avatar.visible = true;
    }

    // 1. 移动输入
    let ix = 0;
    let iz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;

    const moving = ix !== 0 || iz !== 0;
    if (moving) {
      this.moveVec.set(ix, 0, iz).normalize();
      const speed = this.onBoardTrain ? 5.2 : 6.4;
      this.avatar.position.x += this.moveVec.x * speed * dt;
      this.avatar.position.z += this.moveVec.z * speed * dt;
    }

    // 2. 边界与碰撞约束
    const bob = moving ? Math.abs(Math.sin(elapsed * 14)) * 0.06 : 0;
    if (this.onBoardTrain) {
      const b = this.train.cabinBounds;
      const inDoorway =
        state === 'EXPLORING' &&
        this.avatar.position.z >= this.train.doorMinZ &&
        this.avatar.position.z <= this.train.doorMaxZ;

      // 在探索态下从右侧门洞可直接走下踏板到站台，不必卡在墙里
      if (inDoorway && this.avatar.position.x > b.maxX - 0.05 && ix > 0) {
        this.disembark();
        return;
      }

      this.avatar.position.x = THREE.MathUtils.clamp(this.avatar.position.x, b.minX, b.maxX);
      this.avatar.position.z = THREE.MathUtils.clamp(this.avatar.position.z, b.minZ, b.maxZ);
      this.avatar.position.y = b.floorY + bob;
      this.train.setRoofHidden(true);
    } else {
      const wb = station.worldBounds;
      this.avatar.position.x = THREE.MathUtils.clamp(this.avatar.position.x, wb.minX, wb.maxX);
      this.avatar.position.z = THREE.MathUtils.clamp(this.avatar.position.z, wb.minZ, wb.maxZ);

      // 防止穿进火车车身
      this.resolveBoxCollision({
        minX: -this.train.trainHalfWidth,
        maxX: this.train.trainHalfWidth,
        minZ: this.train.trainMinZ,
        maxZ: this.train.trainMaxZ,
      });

      // 防止穿进建筑墙体
      if (station.isActive()) {
        for (const box of station.colliders) {
          this.resolveBoxCollision(box);
        }
      }

      // 站台微微抬高
      const onPlatform =
        this.avatar.position.x >= 1.95 &&
        this.avatar.position.x <= 5.35 &&
        this.avatar.position.z >= -6.2 &&
        this.avatar.position.z <= 9.2;
      this.avatar.position.y = (onPlatform ? 0.24 : 0.04) + bob;
    }

    // 3. 鼠标朝向瞄准
    this.aimPlane.constant = this.onBoardTrain ? -1.8 : -0.9;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    this.raycaster.ray.intersectPlane(this.aimPlane, this.aimWorld);
    this.getWorldPosition(this.worldPos);
    const dx = this.aimWorld.x - this.worldPos.x;
    const dz = this.aimWorld.z - this.worldPos.z;
    if (dx * dx + dz * dz > 0.04) {
      this.avatar.rotation.y = Math.atan2(dx, dz);
    }

    // 4. 连续按住左键自动挥棍
    if (this.swingDown && this.swingPhase === 'idle' && state === 'EXPLORING') {
      this.startSwing();
    }

    // 5. 挥棍状态机：前摇 -> 判定窗口 -> 后摇
    this.updateSwing(dt, zombies);
  }

  private updateSwing(dt: number, zombies: ZombieManager): void {
    if (this.swingPhase === 'idle') {
      this.batPivot.rotation.y = THREE.MathUtils.lerp(this.batPivot.rotation.y, -0.35, Math.min(1, dt * 12));
      this.swingArcMat.opacity = Math.max(0, this.swingArcMat.opacity - dt * 8);
      return;
    }

    this.swingTimer += dt;
    if (this.swingPhase === 'windup') {
      const t = Math.min(1, this.swingTimer / 0.09);
      this.batPivot.rotation.y = THREE.MathUtils.lerp(-0.35, -1.55, t);
      if (this.swingTimer >= 0.09) {
        this.swingPhase = 'active';
        this.swingTimer = 0;
        this.swingArcMat.opacity = this.swingLowStamina ? 0.35 : 0.72;
        this.swingArcMat.color.set(this.swingLowStamina ? '#c8b8a6' : '#ffe0a3');
      }
    } else if (this.swingPhase === 'active') {
      const t = Math.min(1, this.swingTimer / 0.13);
      this.batPivot.rotation.y = THREE.MathUtils.lerp(-1.55, 1.45, t);
      this.swingArcMat.opacity = (1 - t * 0.65) * (this.swingLowStamina ? 0.35 : 0.72);
      if (!this.swingHitDone && this.swingTimer >= 0.03) {
        this.swingHitDone = true;
        this.getWorldPosition(this.worldPos);
        this.forwardDir.set(Math.sin(this.avatar.rotation.y), 0, Math.cos(this.avatar.rotation.y));
        const dmg = this.swingLowStamina ? 14 : 28;
        const knock = this.swingLowStamina ? 3.2 : 7.4;
        zombies.hitInCone(this.worldPos, this.forwardDir, 2.75, Math.cos(Math.PI * 0.48), dmg, knock);
      }
      if (this.swingTimer >= 0.13) {
        this.swingPhase = 'recovery';
        this.swingTimer = 0;
      }
    } else if (this.swingPhase === 'recovery') {
      const t = Math.min(1, this.swingTimer / 0.16);
      this.batPivot.rotation.y = THREE.MathUtils.lerp(1.45, -0.35, t);
      this.swingArcMat.opacity = Math.max(0, this.swingArcMat.opacity - dt * 6);
      if (this.swingTimer >= 0.16) {
        this.swingPhase = 'idle';
        this.swingArcMat.opacity = 0;
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.swingArcMesh.geometry.dispose();
  }
}
