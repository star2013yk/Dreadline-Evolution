import './style.css';
import * as THREE from 'three';
import { EventBus } from './core/EventBus';
import { GameStateMachine } from './core/GameStateMachine';
import { WebGPUContext, showWebGPUUnsupportedOverlay } from './core/WebGPUContext';
import { ChunkManager } from './world/ChunkManager';
import { TrainRig } from './world/TrainRig';
import { StationBuilder } from './world/StationBuilder';
import { SteamFX } from './fx/SteamFX';
import { PlayerController } from './entities/PlayerController';
import { SurvivalStats } from './entities/SurvivalStats';
import { ZombieManager } from './entities/ZombieManager';
import { SoundEngine } from './audio/SoundEngine';
import { HudOverlay } from './ui/HudOverlay';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root') as HTMLElement | null;
  if (!canvas || !hudRoot) throw new Error('Missing root elements #scene-canvas or #hud-root');

  const startApp = async () => {
    const bus = new EventBus();
    const fsm = new GameStateMachine(bus);
    const stats = new SurvivalStats(bus);
    const ctx = new WebGPUContext(canvas);
    const info = await ctx.init();

    // 基础废土光影：冷灰天光 + 暖灰太阳主光
    const hemiLight = new THREE.HemisphereLight('#9fb0c8', '#3e352e', 1.18);
    ctx.scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight('#f2dec2', 2.05);
    dirLight.position.set(14, 22, 10);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(2048, 2048);
    dirLight.shadow.camera.near = 2;
    dirLight.shadow.camera.far = 65;
    dirLight.shadow.camera.left = -24;
    dirLight.shadow.camera.right = 24;
    dirLight.shadow.camera.top = 24;
    dirLight.shadow.camera.bottom = -24;
    ctx.scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight('#6b88aa', 0.65);
    rimLight.position.set(-16, 10, -14);
    ctx.scene.add(rimLight);

    // 核心模块装配
    const chunks = new ChunkManager();
    ctx.scene.add(chunks.group);

    const train = new TrainRig();
    ctx.scene.add(train.root);

    const station = new StationBuilder();
    ctx.scene.add(station.group);

    const fx = new SteamFX(train, bus);
    ctx.scene.add(fx.group);

    const zombies = new ZombieManager(train, bus);
    ctx.scene.add(zombies.group);

    const sound = new SoundEngine(bus);
    const player = new PlayerController(train, ctx.scene, ctx.camera, bus, stats, () => sound.unlock());
    const hud = new HudOverlay(
      hudRoot,
      bus,
      info.label,
      info.isWebGPU,
      () => {
        sound.unlock();
        stats.eatFood();
      },
      () => {
        stats.respawn();
      },
    );

    // 初始数值同步
    stats.emitSnapshot();
    bus.emit('speed:change', { speed: fsm.getSpeed() });

    const unsubs = [
      bus.on('zombie:killed', ({ foodDrop, materialsDrop }) => {
        stats.addLoot(foodDrop, materialsDrop);
      }),
      bus.on('state:change', ({ to }) => {
        if (to === 'STOPPING') {
          station.activate(false);
          train.setRampDeployed(false);
        } else if (to === 'EXPLORING') {
          station.activate(false);
          train.setRampDeployed(true);
          zombies.spawnStationHorde(station);
        } else if (to === 'DEPARTING') {
          train.setRampDeployed(false);
          player.board();
          zombies.clearAll();
        } else if (to === 'DRIVING') {
          station.deactivate();
          zombies.clearAll();
        }
      }),
    ];

    const playerWorldPos = new THREE.Vector3();
    const camPosTarget = new THREE.Vector3();
    const camLookTarget = new THREE.Vector3();
    const currentLook = new THREE.Vector3(0, 1.5, -1.6);
    const driveCamPos = new THREE.Vector3(16.5, 11.8, 13.5);
    const driveCamLook = new THREE.Vector3(0, 1.5, -1.6);

    let lastPrompt: string | null = null;
    const setPrompt = (text: string | null) => {
      if (text !== lastPrompt) {
        lastPrompt = text;
        bus.emit('prompt:change', { text });
      }
    };

    const handleInteract = () => {
      sound.unlock();
      if (stats.isDead()) return;

      const state = fsm.getState();
      if (state === 'DRIVING') {
        fsm.requestStop();
        return;
      }
      if (state !== 'EXPLORING') return;

      player.getWorldPosition(playerWorldPos);

      if (player.isOnBoard()) {
        // 车厢内按 E 下车探索
        player.disembark();
        return;
      }

      // 优先检查附近搜刮点
      const loot = station.findNearestLoot(playerWorldPos.x, playerWorldPos.z, 2.2);
      if (loot) {
        const reward = loot.loot();
        if (reward) {
          stats.addLoot(reward.food, reward.materials);
          bus.emit('loot:pickup', reward);
        }
        return;
      }

      // 回到车门踏板处按 E 登车发车
      if (player.isNearBoardingDoor()) {
        player.board();
        fsm.requestDepart();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      sound.unlock();
      if (e.code === 'KeyE') {
        handleInteract();
      } else if (e.code === 'KeyQ' || e.code === 'KeyF') {
        stats.eatFood();
      } else if (e.code === 'Enter' && stats.isDead()) {
        stats.respawn();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    // 主循环
    ctx.startLoop((dt, elapsed) => {
      fsm.update(dt);
      const state = fsm.getState();
      const speed = fsm.getSpeed();

      chunks.update(dt, speed);
      train.update(dt, speed);
      station.update(elapsed);
      player.update(dt, elapsed, state, station, zombies);
      player.getWorldPosition(playerWorldPos);
      zombies.update(dt, elapsed, state, player.isOnBoard(), playerWorldPos, stats);
      stats.update(dt, player.isAttacking());
      fx.update(dt, speed);
      sound.update(dt);

      // 动态情境交互提示
      if (state === 'DRIVING') {
        setPrompt('按 E 减速进站（Station 01 废弃建筑群）');
      } else if (state === 'STOPPING') {
        setPrompt('正在进站制动...');
      } else if (state === 'DEPARTING') {
        setPrompt('已登车，蒸汽发车中...');
      } else if (state === 'EXPLORING') {
        if (player.isOnBoard()) {
          setPrompt('列车已停稳 — 按 E 下车探索');
        } else {
          const loot = station.findNearestLoot(playerWorldPos.x, playerWorldPos.z, 2.2);
          if (loot) {
            setPrompt(`按 E 搜刮 ${loot.label}`);
          } else if (player.isNearBoardingDoor()) {
            setPrompt('按 E 登车发车');
          } else {
            setPrompt(null);
          }
        }
      }

      // 镜头平滑跟随：行进态固定英雄机位，探索态平滑跟随主角
      if (state === 'EXPLORING' && !player.isOnBoard()) {
        camPosTarget.set(playerWorldPos.x + 8.5, 13.8, playerWorldPos.z + 11.2);
        camLookTarget.set(playerWorldPos.x, 0.8, playerWorldPos.z - 0.5);
      } else {
        camPosTarget.set(
          driveCamPos.x + Math.sin(elapsed * 0.7) * 0.14,
          driveCamPos.y + Math.sin(elapsed * 1.15) * 0.08,
          driveCamPos.z,
        );
        camLookTarget.copy(driveCamLook);
      }
      ctx.camera.position.lerp(camPosTarget, Math.min(1, dt * 3.6));
      currentLook.lerp(camLookTarget, Math.min(1, dt * 4.5));
      ctx.camera.lookAt(currentLook);
    });

    // 资源释放清理
    window.addEventListener(
      'beforeunload',
      () => {
        window.removeEventListener('keydown', onKeyDown);
        for (const u of unsubs) u();
        hud.dispose();
        player.dispose();
        zombies.dispose();
        fx.dispose();
        station.dispose();
        train.dispose();
        chunks.dispose();
        sound.dispose();
        ctx.dispose();
        bus.clear();
      },
      { once: true },
    );
  };

  if (WebGPUContext.hasWebGPUSupport()) {
    await startApp();
  } else {
    showWebGPUUnsupportedOverlay(() => {
      void startApp();
    });
  }
}

void bootstrap();
