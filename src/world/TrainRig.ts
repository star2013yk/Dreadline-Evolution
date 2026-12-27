import * as THREE from 'three';

export interface TrainSockets {
  chimney: THREE.Object3D;
  valveL: THREE.Object3D;
  valveR: THREE.Object3D;
  frontLight: THREE.Object3D;
  armorL: THREE.Object3D;
  armorR: THREE.Object3D;
  roof: THREE.Object3D;
}

/**
 * 程序化低模蒸汽火车头 + 1 节可战斗车厢
 * - 车头朝向 -Z（世界中心锚定，只做悬挂颠簸、俯仰与微晃）
 * - 预留全部设计文档指定的插槽空对象：
 *   socket_chimney / socket_valve_L / socket_valve_R / socket_front_light /
 *   socket_armor_L / socket_armor_R / socket_roof
 * - 后续可将程序化网格替换为 .glb 资源（GLTF Loader 挂到对应子组下即可）
 */
export class TrainRig {
  public readonly root = new THREE.Group();
  public readonly bodyGroup = new THREE.Group();
  public readonly sockets: TrainSockets;

  public readonly wheelMeshes: THREE.Object3D[] = [];
  public readonly couplingRods: THREE.Object3D[] = [];

  // 可随时代插值调整的共享材质
  public readonly hullMat: THREE.MeshStandardMaterial;
  public readonly boilerMat: THREE.MeshStandardMaterial;
  public readonly trimMat: THREE.MeshStandardMaterial;
  public readonly wheelMat: THREE.MeshStandardMaterial;
  public readonly deckMat: THREE.MeshStandardMaterial;
  public readonly roofMat: THREE.MeshStandardMaterial;

  // 车灯光源（色温与强度随时代变化）
  public readonly headLight: THREE.SpotLight;
  public readonly headLightTarget = new THREE.Object3D();
  public readonly furnaceLight: THREE.PointLight;
  public readonly headLightBulbMat: THREE.MeshStandardMaterial;

  // 车厢内部可行走局部包围盒（相对于 trainRoot）
  public readonly cabinBounds = {
    minX: -1.18,
    maxX: 1.18,
    minZ: 0.45,
    maxZ: 6.15,
    floorY: 1.15,
  };

  // 车体外部碰撞范围（供丧尸逼近判定）
  public readonly trainHalfWidth = 1.65;
  public readonly trainMinZ = -7.2;
  public readonly trainMaxZ = 6.7;

  // 车厢上下车交互点（右侧车门局部坐标与踏板地面坐标）
  public readonly doorLocalPos = new THREE.Vector3(1.05, 1.15, 3.2);
  public readonly boardGroundPos = new THREE.Vector3(3.05, 0.24, 3.2);
  public readonly doorMinZ = 2.25;
  public readonly doorMaxZ = 4.15;

  private wheelAngle = 0;
  private bouncePhase = 0;
  private roofAlpha = 1;
  private targetRoofAlpha = 1;
  private rampExtend = 0;
  private targetRampExtend = 0;
  private boardingRamp: THREE.Mesh | null = null;
  private doorBeaconMat: THREE.MeshBasicMaterial | null = null;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor() {
    this.root.name = 'trainRoot';
    this.bodyGroup.name = 'trainBody';
    this.root.add(this.bodyGroup);

    this.hullMat = new THREE.MeshStandardMaterial({ color: '#4c3e36', roughness: 0.86, metalness: 0.32 });
    this.boilerMat = new THREE.MeshStandardMaterial({ color: '#39322f', roughness: 0.78, metalness: 0.48 });
    this.trimMat = new THREE.MeshStandardMaterial({ color: '#7a5638', roughness: 0.72, metalness: 0.42 });
    this.wheelMat = new THREE.MeshStandardMaterial({ color: '#2b2826', roughness: 0.65, metalness: 0.72 });
    this.deckMat = new THREE.MeshStandardMaterial({ color: '#4d4137', roughness: 0.9, metalness: 0.14 });
    this.roofMat = new THREE.MeshStandardMaterial({
      color: '#463d38',
      roughness: 0.82,
      metalness: 0.3,
      transparent: true,
      opacity: 1,
    });
    this.headLightBulbMat = new THREE.MeshStandardMaterial({
      color: '#ffd089',
      emissive: '#ff9633',
      emissiveIntensity: 3.2,
      roughness: 0.2,
    });

    this.materials.push(
      this.hullMat,
      this.boilerMat,
      this.trimMat,
      this.wheelMat,
      this.deckMat,
      this.roofMat,
      this.headLightBulbMat,
    );

    // TODO(.glb 替换点): 若加载外部火车头模型，可将 buildLocomotive() 替换为 GLTF 场景挂载
    this.buildLocomotive();

    // TODO(.glb 替换点): 若加载外部车厢模型，保持 cabinBounds 与插槽命名一致
    const roofGroup = this.buildCombatCarriage();

    // 创建 7 个标准插槽空对象
    const socketChimney = this.makeSocket('socket_chimney', 0, 4.35, -5.05);
    const socketValveL = this.makeSocket('socket_valve_L', -1.42, 1.38, -4.9);
    const socketValveR = this.makeSocket('socket_valve_R', 1.42, 1.38, -4.9);
    const socketFrontLight = this.makeSocket('socket_front_light', 0, 3.05, -6.58);
    const socketArmorL = this.makeSocket('socket_armor_L', -1.58, 1.95, 3.3);
    const socketArmorR = this.makeSocket('socket_armor_R', 1.58, 1.95, 3.3);
    const socketRoof = roofGroup;
    socketRoof.name = 'socket_roof';

    this.sockets = {
      chimney: socketChimney,
      valveL: socketValveL,
      valveR: socketValveR,
      frontLight: socketFrontLight,
      armorL: socketArmorL,
      armorR: socketArmorR,
      roof: socketRoof,
    };

    // 前置车灯（暖橙 -> 冷白探照灯由 EraSystem 插值）
    this.headLight = new THREE.SpotLight('#ffae5c', 42, 52, Math.PI / 5.2, 0.55, 1.2);
    this.headLight.position.set(0, 0.1, -0.15);
    this.headLight.castShadow = true;
    this.headLightTarget.position.set(0, -1.6, -20);
    socketFrontLight.add(this.headLight);
    socketFrontLight.add(this.headLightTarget);
    this.headLight.target = this.headLightTarget;

    // 锅炉炉火暖光
    this.furnaceLight = new THREE.PointLight('#ff7a22', 9.5, 10, 1.4);
    this.furnaceLight.position.set(0, 2.15, -2.0);
    this.bodyGroup.add(this.furnaceLight);

    // 挂载 V1 蒸汽外观部件到预留插槽
    this.buildSteamAttachments();
    this.buildBoardingRamp();
  }

  private buildBoardingRamp(): void {
    // 从车厢门沿 (1.32, 1.12, 3.2) 精确连接到站台 (2.95, 0.24, 3.2)
    const dx = 1.63;
    const dy = -0.88;
    const length = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);

    const rampGroup = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(length, 0.1, 1.72)), this.trimMat);
    rampGroup.position.set(1.32 + dx * 0.5, 1.12 + dy * 0.5, 3.2);
    rampGroup.rotation.z = angle;
    rampGroup.scale.set(0.01, 1, 1);
    rampGroup.visible = false;
    rampGroup.castShadow = true;
    rampGroup.receiveShadow = true;

    // 踏板两侧黄色防滑引导边条
    const stripMat = new THREE.MeshBasicMaterial({ color: '#ffd166' });
    this.materials.push(stripMat);
    const stripGeo = this.trackGeo(new THREE.BoxGeometry(length, 0.04, 0.09));
    for (const sz of [-0.78, 0.78]) {
      const strip = new THREE.Mesh(stripGeo, stripMat);
      strip.position.set(0, 0.06, sz);
      rampGroup.add(strip);
    }

    this.boardingRamp = rampGroup;
    this.bodyGroup.add(this.boardingRamp);

    this.doorBeaconMat = new THREE.MeshBasicMaterial({
      color: '#ffd166',
      transparent: true,
      opacity: 0.75,
    });
    this.materials.push(this.doorBeaconMat);
    const beacon = new THREE.Mesh(this.trackGeo(new THREE.RingGeometry(0.45, 0.66, 20)), this.doorBeaconMat);
    beacon.rotation.x = -Math.PI / 2;
    beacon.position.set(this.boardGroundPos.x, 0.28, this.boardGroundPos.z);
    beacon.name = 'boardingRing';
    this.root.add(beacon);
  }

  public setRampDeployed(deployed: boolean): void {
    this.targetRampExtend = deployed ? 1 : 0;
  }

  private buildSteamAttachments(): void {
    const rustMat = new THREE.MeshStandardMaterial({ color: '#45352d', roughness: 0.88, metalness: 0.35 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#7a5a3c', roughness: 0.94, metalness: 0.05 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#9c7840', roughness: 0.45, metalness: 0.72 });
    this.materials.push(rustMat, woodMat, brassMat);

    // 大烟囱（socket_chimney）
    const stack = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.46, 0.34, 1.35, 10)), rustMat);
    stack.position.y = -0.58;
    stack.castShadow = true;
    this.sockets.chimney.add(stack);

    const rim = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.56, 0.46, 0.2, 10)), brassMat);
    rim.position.y = 0.05;
    this.sockets.chimney.add(rim);

    // 车厢两侧木板补丁与钢条（socket_armor_L / socket_armor_R）
    // 右侧（+X，站台侧）在 z = 2.25..4.15 留出上下车门洞
    for (const [side, socket] of [
      [-1, this.sockets.armorL],
      [1, this.sockets.armorR],
    ] as const) {
      if (side === -1) {
        for (let i = 0; i < 3; i++) {
          const plank = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.12, 0.22, 4.9)), woodMat);
          plank.position.set(-side * 0.08, -0.35 + i * 0.28, 0);
          plank.rotation.x = (i - 1) * 0.015;
          plank.castShadow = true;
          socket.add(plank);
        }
        for (const z of [-1.8, 0, 1.8]) {
          const bar = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.16, 0.85, 0.1)), rustMat);
          bar.position.set(-side * 0.06, -0.08, z);
          socket.add(bar);
        }
      } else {
        // 站台侧前后两段木板（中间留出门洞）
        for (const segZ of [-1.85, 1.65]) {
          for (let i = 0; i < 3; i++) {
            const plank = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.12, 0.22, 1.55)), woodMat);
            plank.position.set(-side * 0.08, -0.35 + i * 0.28, segZ);
            plank.castShadow = true;
            socket.add(plank);
          }
        }
        for (const z of [-1.1, 0.88]) {
          const bar = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.16, 0.88, 0.12)), rustMat);
          bar.position.set(-side * 0.06, -0.08, z);
          socket.add(bar);
        }
      }
    }

    // 气缸黄铜泄压阀（socket_valve_L / socket_valve_R）
    for (const [side, socket] of [
      [-1, this.sockets.valveL],
      [1, this.sockets.valveR],
    ] as const) {
      const valve = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.12, 0.12, 0.3, 8)), brassMat);
      valve.rotation.z = Math.PI / 2;
      valve.position.x = -side * 0.08;
      socket.add(valve);
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private makeSocket(name: string, x: number, y: number, z: number): THREE.Object3D {
    const obj = new THREE.Object3D();
    obj.name = name;
    obj.position.set(x, y, z);
    this.bodyGroup.add(obj);
    return obj;
  }

  private buildLocomotive(): void {
    // 车头底盘框架
    const frame = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.7, 0.55, 6.9)), this.wheelMat);
    frame.position.set(0, 0.98, -3.25);
    frame.castShadow = true;
    frame.receiveShadow = true;
    this.bodyGroup.add(frame);

    // 排障铲（牛栏）
    const cowcatcher = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(1.55, 1.35, 4)), this.trimMat);
    cowcatcher.rotation.x = -Math.PI / 2;
    cowcatcher.rotation.y = Math.PI / 4;
    cowcatcher.scale.set(1.0, 1.0, 0.55);
    cowcatcher.position.set(0, 0.85, -6.95);
    cowcatcher.castShadow = true;
    this.bodyGroup.add(cowcatcher);

    // 锅炉圆柱主体
    const boiler = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(1.08, 1.12, 4.35, 12)), this.boilerMat);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 2.28, -4.15);
    boiler.castShadow = true;
    boiler.receiveShadow = true;
    this.bodyGroup.add(boiler);

    // 锅炉箍圈
    for (const z of [-5.5, -4.3, -3.1]) {
      const band = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(1.13, 1.13, 0.16, 12)), this.trimMat);
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 2.28, z);
      this.bodyGroup.add(band);
    }

    // 锅炉前盖与灯座
    const frontCap = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.95, 1.08, 0.25, 12)), this.hullMat);
    frontCap.rotation.x = Math.PI / 2;
    frontCap.position.set(0, 2.28, -6.35);
    this.bodyGroup.add(frontCap);

    const lampHousing = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 0.45, 10)), this.wheelMat);
    lampHousing.rotation.x = Math.PI / 2;
    lampHousing.position.set(0, 3.05, -6.35);
    this.bodyGroup.add(lampHousing);

    const lampBulb = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.24, 10, 8)), this.headLightBulbMat);
    lampBulb.position.set(0, 3.05, -6.58);
    this.bodyGroup.add(lampBulb);

    // 驾驶室
    const cabBase = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.85, 1.3, 2.35)), this.hullMat);
    cabBase.position.set(0, 1.9, -1.15);
    cabBase.castShadow = true;
    cabBase.receiveShadow = true;
    this.bodyGroup.add(cabBase);

    const cabPillarGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 1.35, 0.22));
    for (const sx of [-1.28, 1.28]) {
      for (const sz of [-2.18, -0.12]) {
        const pillar = new THREE.Mesh(cabPillarGeo, this.trimMat);
        pillar.position.set(sx, 3.1, sz);
        pillar.castShadow = true;
        this.bodyGroup.add(pillar);
      }
    }

    const cabRoof = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(3.25, 0.28, 2.85)), this.hullMat);
    cabRoof.position.set(0, 3.82, -1.15);
    cabRoof.castShadow = true;
    this.bodyGroup.add(cabRoof);

    // 左右蒸汽气缸
    const cylGeo = this.trackGeo(new THREE.CylinderGeometry(0.42, 0.42, 1.25, 10));
    for (const side of [-1, 1]) {
      const cyl = new THREE.Mesh(cylGeo, this.boilerMat);
      cyl.rotation.x = Math.PI / 2;
      cyl.position.set(side * 1.18, 1.22, -5.05);
      cyl.castShadow = true;
      this.bodyGroup.add(cyl);
    }

    // 车头轮组与连杆
    const bigWheelGeo = this.trackGeo(new THREE.CylinderGeometry(0.68, 0.68, 0.22, 14));
    const smallWheelGeo = this.trackGeo(new THREE.CylinderGeometry(0.46, 0.46, 0.2, 12));
    const hubGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.16, 0.56));

    const locoWheelZs = [-1.45, -3.15, -4.85];
    for (const z of locoWheelZs) {
      for (const side of [-1, 1]) {
        const w = new THREE.Group();
        w.position.set(side * 1.02, 0.72, z);
        const rim = new THREE.Mesh(bigWheelGeo, this.wheelMat);
        rim.rotation.z = Math.PI / 2;
        rim.castShadow = true;
        w.add(rim);
        const spoke = new THREE.Mesh(hubGeo, this.trimMat);
        spoke.position.x = side * 0.12;
        w.add(spoke);
        this.bodyGroup.add(w);
        this.wheelMeshes.push(w);
      }
    }

    // 导轮
    for (const side of [-1, 1]) {
      const w = new THREE.Group();
      w.position.set(side * 0.98, 0.52, -6.0);
      const rim = new THREE.Mesh(smallWheelGeo, this.wheelMat);
      rim.rotation.z = Math.PI / 2;
      w.add(rim);
      this.bodyGroup.add(w);
      this.wheelMeshes.push(w);
    }

    // 两侧连杆（跟随轮组做圆周平动）
    const rodGeo = this.trackGeo(new THREE.BoxGeometry(0.1, 0.14, 3.65));
    for (const side of [-1, 1]) {
      const rod = new THREE.Mesh(rodGeo, this.railLikeMat());
      rod.position.set(side * 1.24, 0.72, -3.15);
      rod.castShadow = true;
      this.bodyGroup.add(rod);
      this.couplingRods.push(rod);
    }

    // 车钩连接器
    const coupler = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.55, 0.3, 0.7)), this.wheelMat);
    coupler.position.set(0, 0.95, 0.18);
    this.bodyGroup.add(coupler);
  }

  private railLikeMat(): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color: '#9ea5b0', roughness: 0.35, metalness: 0.85 });
    this.materials.push(m);
    return m;
  }

  private buildCombatCarriage(): THREE.Group {
    // 车厢底盘与木质/钢板甲板
    const chassis = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.85, 0.48, 6.2)), this.wheelMat);
    chassis.position.set(0, 0.86, 3.3);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    this.bodyGroup.add(chassis);

    const floor = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.72, 0.12, 6.05)), this.deckMat);
    floor.position.set(0, 1.12, 3.3);
    floor.receiveShadow = true;
    this.bodyGroup.add(floor);

    // 矮侧墙护栏（左侧完整，右侧站台门洞 z = 2.25..4.15 留空便于上下车）
    const leftWall = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.14, 0.78, 5.95)), this.hullMat);
    leftWall.position.set(-1.32, 1.54, 3.3);
    leftWall.castShadow = true;
    leftWall.receiveShadow = true;
    this.bodyGroup.add(leftWall);

    const rightWallFront = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.14, 0.78, 1.9)), this.hullMat);
    rightWallFront.position.set(1.32, 1.54, 1.3);
    rightWallFront.castShadow = true;
    rightWallFront.receiveShadow = true;
    this.bodyGroup.add(rightWallFront);

    const rightWallBack = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.14, 0.78, 2.1)), this.hullMat);
    rightWallBack.position.set(1.32, 1.54, 5.2);
    rightWallBack.castShadow = true;
    rightWallBack.receiveShadow = true;
    this.bodyGroup.add(rightWallBack);

    // 尾挡板
    const backWall = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.78, 0.78, 0.16)), this.hullMat);
    backWall.position.set(0, 1.54, 6.32);
    backWall.castShadow = true;
    this.bodyGroup.add(backWall);

    // 内饰：工作台（角落小道具，不影响中央走位）
    const bench = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.65, 0.58, 1.1)), this.trimMat);
    bench.position.set(-0.92, 1.46, 5.45);
    bench.castShadow = true;
    this.bodyGroup.add(bench);

    // 车厢轮组
    const bogieWheelGeo = this.trackGeo(new THREE.CylinderGeometry(0.46, 0.46, 0.22, 12));
    for (const z of [1.4, 2.45, 4.15, 5.2]) {
      for (const side of [-1, 1]) {
        const w = new THREE.Group();
        w.position.set(side * 1.0, 0.52, z);
        const rim = new THREE.Mesh(bogieWheelGeo, this.wheelMat);
        rim.rotation.z = Math.PI / 2;
        rim.castShadow = true;
        w.add(rim);
        this.bodyGroup.add(w);
        this.wheelMeshes.push(w);
      }
    }

    // 可淡出屋顶组（挂载在 socket_roof）
    const roofGroup = new THREE.Group();
    roofGroup.position.set(0, 3.55, 3.3);
    const roofPlate = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(3.02, 0.22, 5.95)), this.roofMat);
    roofPlate.castShadow = false;
    roofGroup.add(roofPlate);

    const roofRibGeo = this.trackGeo(new THREE.BoxGeometry(3.1, 0.12, 0.18));
    for (const rz of [-2.2, -0.75, 0.75, 2.2]) {
      const rib = new THREE.Mesh(roofRibGeo, this.roofMat);
      rib.position.set(0, 0.14, rz);
      roofGroup.add(rib);
    }

    const postGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 1.65, 0.14));
    for (const sx of [-1.32, 1.32]) {
      for (const sz of [-2.75, 2.75]) {
        const post = new THREE.Mesh(postGeo, this.roofMat);
        post.position.set(sx, -0.92, sz);
        roofGroup.add(post);
      }
    }

    this.bodyGroup.add(roofGroup);
    return roofGroup;
  }

  public setRoofHidden(hidden: boolean): void {
    this.targetRoofAlpha = hidden ? 0.08 : 0.92;
  }

  public update(dt: number, trainSpeed: number): void {
    // 车轮转速与 trainSpeed 严格联动
    const angularVel = trainSpeed / 0.68;
    this.wheelAngle -= angularVel * dt;
    for (const w of this.wheelMeshes) {
      w.rotation.x = this.wheelAngle;
    }

    // 连杆圆周平动
    const crankR = 0.26;
    const rodOffsetY = Math.sin(this.wheelAngle) * crankR;
    const rodOffsetZ = Math.cos(this.wheelAngle) * crankR;
    for (const rod of this.couplingRods) {
      rod.position.y = 0.72 + rodOffsetY;
      rod.position.z = -3.15 + rodOffsetZ;
    }

    // 悬挂颠簸 / 过缝微抖
    const freq = 2.6 + trainSpeed * 0.24;
    this.bouncePhase += dt * freq;
    const amp = 0.025 + Math.min(0.055, trainSpeed * 0.0018);
    this.bodyGroup.position.y =
      Math.sin(this.bouncePhase) * amp + Math.sin(this.bouncePhase * 2.7) * (amp * 0.35);
    this.bodyGroup.rotation.z = Math.sin(this.bouncePhase * 0.62) * 0.011;
    this.bodyGroup.rotation.x = Math.cos(this.bouncePhase * 1.15) * 0.006;

    // 锅炉炉火微脉动
    this.furnaceLight.intensity = 9.5 + Math.sin(this.bouncePhase * 2.1) * 1.1;

    // 侧踏板展开/收回动画
    this.rampExtend += (this.targetRampExtend - this.rampExtend) * Math.min(1, dt * 6);
    if (this.boardingRamp) {
      this.boardingRamp.visible = this.rampExtend > 0.03;
      this.boardingRamp.scale.set(Math.max(0.01, this.rampExtend), 1, 1);
      this.boardingRamp.position.x = 1.32 + this.rampExtend * 0.815;
      this.boardingRamp.position.y = 1.12 - this.rampExtend * 0.44;
    }
    const ring = this.root.getObjectByName('boardingRing');
    if (ring && this.doorBeaconMat) {
      ring.visible = this.rampExtend > 0.45;
      this.doorBeaconMat.opacity = 0.45 + Math.sin(this.bouncePhase * 2.4) * 0.28;
    }

    // 车厢屋顶平滑淡入淡出
    this.roofAlpha += (this.targetRoofAlpha - this.roofAlpha) * Math.min(1, dt * 8);
    this.roofMat.opacity = this.roofAlpha;
    this.sockets.roof.visible = this.roofAlpha > 0.03;
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
