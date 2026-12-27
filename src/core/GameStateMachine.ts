import type { EventBus, GameState } from './EventBus';

/**
 * 列车双态四阶段状态机
 * DRIVING -> STOPPING -> EXPLORING -> DEPARTING -> DRIVING
 */
export class GameStateMachine {
  private state: GameState = 'DRIVING';
  private trainSpeed = 16;
  private readonly cruiseSpeed = 16;
  private readonly maxCruise = 28;
  private targetCruise = 16;
  private stateTimer = 0;

  constructor(private readonly bus: EventBus) {}

  public getState(): GameState {
    return this.state;
  }

  public getSpeed(): number {
    return this.trainSpeed;
  }

  public getTargetCruise(): number {
    return this.targetCruise;
  }

  public setTargetCruise(speed: number): void {
    this.targetCruise = Math.max(8, Math.min(this.maxCruise, speed));
  }

  public requestStop(): boolean {
    if (this.state !== 'DRIVING') return false;
    this.transition('STOPPING');
    return true;
  }

  public enterExploring(): boolean {
    if (this.state !== 'STOPPING' && this.state !== 'DRIVING') return false;
    this.trainSpeed = 0;
    this.bus.emit('speed:change', { speed: 0 });
    this.transition('EXPLORING');
    return true;
  }

  public requestDepart(): boolean {
    if (this.state !== 'EXPLORING') return false;
    this.transition('DEPARTING');
    return true;
  }

  public forceDriving(): void {
    this.trainSpeed = this.cruiseSpeed;
    this.bus.emit('speed:change', { speed: this.trainSpeed });
    this.transition('DRIVING');
  }

  public getStateElapsed(): number {
    return this.stateTimer;
  }

  private transition(next: GameState): void {
    if (this.state === next) return;
    const prev = this.state;
    this.state = next;
    this.stateTimer = 0;
    this.bus.emit('state:change', { from: prev, to: next });
  }

  public update(dt: number): void {
    this.stateTimer += dt;

    if (this.state === 'DRIVING') {
      const diff = this.targetCruise - this.trainSpeed;
      if (Math.abs(diff) > 0.05) {
        this.trainSpeed += diff * Math.min(1, dt * 3.5);
        this.bus.emit('speed:change', { speed: this.trainSpeed });
      }
    } else if (this.state === 'STOPPING') {
      // 平滑减速至 0
      const decel = 9.5;
      this.trainSpeed = Math.max(0, this.trainSpeed - decel * dt);
      this.bus.emit('speed:change', { speed: this.trainSpeed });
      if (this.trainSpeed <= 0.04) {
        this.trainSpeed = 0;
        this.bus.emit('speed:change', { speed: 0 });
        this.transition('EXPLORING');
      }
    } else if (this.state === 'EXPLORING') {
      this.trainSpeed = 0;
    } else if (this.state === 'DEPARTING') {
      // 平滑加速发车，到达巡航阈值后切回 DRIVING
      const accel = 8.5;
      this.trainSpeed = Math.min(this.targetCruise, this.trainSpeed + accel * dt);
      this.bus.emit('speed:change', { speed: this.trainSpeed });
      if (this.trainSpeed >= this.targetCruise * 0.82) {
        this.transition('DRIVING');
      }
    }
  }
}
