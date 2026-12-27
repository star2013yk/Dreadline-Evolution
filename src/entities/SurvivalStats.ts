import type { EventBus, SurvivalSnapshot } from '../core/EventBus';

/**
 * 主角生存数值系统
 * - hp / maxHp：受击扣除，归零触发倒地
 * - stamina / maxStamina：挥棍消耗；低疲劳仍允许低伤害弱击退轻击，防止死锁
 * - food：按 Q / F 食用，同时恢复 hp 与 stamina 并做 clamp
 * - materials：搜刮与击杀累计，为后续升级系统预留接口
 */
export class SurvivalStats {
  public readonly maxHp = 100;
  public readonly maxStamina = 100;

  private hp = 100;
  private stamina = 100;
  private food = 2;
  private materials = 0;
  private invulnTimer = 0;
  private dead = false;

  constructor(private readonly bus: EventBus) {}

  public emitSnapshot(): void {
    this.bus.emit('stats:change', this.getSnapshot());
  }

  public getSnapshot(): SurvivalSnapshot {
    return {
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      stamina: Math.round(this.stamina),
      maxStamina: this.maxStamina,
      food: this.food,
      materials: this.materials,
      dead: this.dead,
    };
  }

  public isDead(): boolean {
    return this.dead;
  }

  public isInvulnerable(): boolean {
    return this.invulnTimer > 0;
  }

  /**
   * 挥棍消耗疲劳。返回本次攻击是否为低疲劳轻击（不死锁）。
   */
  public consumeAttackStamina(cost = 18): { lowStamina: boolean } {
    if (this.stamina >= cost) {
      this.stamina = Math.max(0, this.stamina - cost);
      this.emitSnapshot();
      return { lowStamina: false };
    }
    this.stamina = Math.max(0, this.stamina - cost * 0.4);
    this.emitSnapshot();
    return { lowStamina: true };
  }

  public takeDamage(amount: number): boolean {
    if (this.dead || this.invulnTimer > 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.invulnTimer = 0.65; // 短暂受击无敌帧 i-frames
    this.bus.emit('player:hit', { damage: amount });
    if (this.hp <= 0) {
      this.dead = true;
      this.bus.emit('player:died', undefined);
    }
    this.emitSnapshot();
    return true;
  }

  public addLoot(foodAmount: number, materialsAmount: number): void {
    if (foodAmount <= 0 && materialsAmount <= 0) return;
    this.food += foodAmount;
    this.materials += materialsAmount;
    this.emitSnapshot();
  }

  public eatFood(): boolean {
    if (this.dead || this.food <= 0) return false;
    if (this.hp >= this.maxHp && this.stamina >= this.maxStamina) return false;
    this.food -= 1;
    const prevHp = this.hp;
    const prevStamina = this.stamina;
    this.hp = Math.min(this.maxHp, this.hp + 38);
    this.stamina = Math.min(this.maxStamina, this.stamina + 55);
    this.bus.emit('player:eat', {
      healedHp: Math.round(this.hp - prevHp),
      restoredStamina: Math.round(this.stamina - prevStamina),
    });
    this.emitSnapshot();
    return true;
  }

  public respawn(): void {
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
    this.dead = false;
    this.invulnTimer = 1.0;
    this.bus.emit('player:respawn', undefined);
    this.emitSnapshot();
  }

  public update(dt: number, isAttacking: boolean): void {
    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    }
    // 非攻击时缓慢恢复疲劳
    if (!this.dead && !isAttacking && this.stamina < this.maxStamina) {
      const prev = Math.floor(this.stamina);
      this.stamina = Math.min(this.maxStamina, this.stamina + 11 * dt);
      if (Math.floor(this.stamina) !== prev) {
        this.emitSnapshot();
      }
    }
  }
}
