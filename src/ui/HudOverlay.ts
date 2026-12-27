import type { EventBus, GameState, SurvivalSnapshot } from '../core/EventBus';

export class HudOverlay {
  private root: HTMLElement;
  private hpText: HTMLElement;
  private hpFill: HTMLElement;
  private staminaText: HTMLElement;
  private staminaFill: HTMLElement;
  private foodValue: HTMLElement;
  private materialsValue: HTMLElement;
  private stateBadge: HTMLElement;
  private speedText: HTMLElement;
  private promptBanner: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private eatBtn: HTMLButtonElement;
  private deathBanner: HTMLElement;

  private muted = false;
  private unsubscribers: Array<() => void> = [];

  constructor(
    container: HTMLElement,
    private readonly bus: EventBus,
    backendLabel: string,
    isWebGPU: boolean,
    private readonly onEatClick: () => void,
    private readonly onRespawnClick: () => void,
  ) {
    this.root = container;
    this.root.innerHTML = `
      <div class="hud-panel hud-top-left">
        <div class="hud-era-row">
          <span style="font-size:13px;font-weight:700;letter-spacing:0.03em;">绝境专线：进化</span>
          <span class="hud-title-sub" data-role="speed-text">16 km/h</span>
        </div>

        <div class="hud-bar-group">
          <div class="hud-progress-head">
            <span>血量 HP</span>
            <span data-role="hp-text">100 / 100</span>
          </div>
          <div class="hud-progress-bar">
            <div class="hud-progress-fill hp" data-role="hp-fill" style="width:100%"></div>
          </div>
        </div>

        <div class="hud-bar-group">
          <div class="hud-progress-head">
            <span>疲劳 Stamina</span>
            <span data-role="stamina-text">100 / 100</span>
          </div>
          <div class="hud-progress-bar">
            <div class="hud-progress-fill stamina" data-role="stamina-fill" style="width:100%"></div>
          </div>
        </div>

        <div class="hud-stats" style="grid-template-columns: repeat(2, 1fr);">
          <div class="hud-stat">
            <div class="hud-stat-label">食物（Q/F 食用）</div>
            <div class="hud-stat-value" data-role="food-value">2</div>
          </div>
          <div class="hud-stat">
            <div class="hud-stat-label">素材（预留）</div>
            <div class="hud-stat-value" data-role="materials-value">0</div>
          </div>
        </div>

        <button class="hud-btn" data-role="eat-btn">Q 吃食物（回血 + 回疲劳）</button>
      </div>

      <div class="hud-panel hud-top-right">
        <div class="state-badge" data-role="state-badge">DRIVING</div>
        <div class="gpu-pill ${isWebGPU ? '' : 'fallback'}">${backendLabel}</div>
        <button class="hud-btn" data-role="mute-btn">🔊 音效开</button>
      </div>

      <div class="hud-panel hud-prompt" data-role="prompt-banner" style="display:none;"></div>

      <div class="hud-panel hud-bottom">
        <span><span class="kbd">WASD</span> 移动</span>
        <span><span class="kbd">左键</span> 挥棍攻击</span>
        <span><span class="kbd">E</span> 互动 / 上下车</span>
        <span><span class="kbd">Q</span> 吃食物</span>
      </div>

      <div class="death-overlay" data-role="death-banner" style="display:none;">
        <div class="death-card">
          <h2>你倒在了废土站台</h2>
          <p>按回车或点击下方按钮在站点重生继续探索</p>
          <button class="hud-btn primary" data-role="respawn-btn">重新站起来</button>
        </div>
      </div>
    `;

    this.hpText = this.query('[data-role="hp-text"]');
    this.hpFill = this.query('[data-role="hp-fill"]');
    this.staminaText = this.query('[data-role="stamina-text"]');
    this.staminaFill = this.query('[data-role="stamina-fill"]');
    this.foodValue = this.query('[data-role="food-value"]');
    this.materialsValue = this.query('[data-role="materials-value"]');
    this.stateBadge = this.query('[data-role="state-badge"]');
    this.speedText = this.query('[data-role="speed-text"]');
    this.promptBanner = this.query('[data-role="prompt-banner"]');
    this.muteBtn = this.query('[data-role="mute-btn"]') as HTMLButtonElement;
    this.eatBtn = this.query('[data-role="eat-btn"]') as HTMLButtonElement;
    this.deathBanner = this.query('[data-role="death-banner"]');
    const respawnBtn = this.query('[data-role="respawn-btn"]') as HTMLButtonElement;

    this.muteBtn.addEventListener('click', this.onMuteClick);
    this.eatBtn.addEventListener('click', this.handleEat);
    respawnBtn.addEventListener('click', this.handleRespawn);

    this.unsubscribers.push(
      this.bus.on('stats:change', (snap) => this.syncStats(snap)),
      this.bus.on('state:change', ({ to }) => this.syncState(to)),
      this.bus.on('speed:change', ({ speed }) => {
        this.speedText.textContent = `${Math.round(speed * 2)} km/h`;
      }),
      this.bus.on('prompt:change', ({ text }) => {
        if (text) {
          this.promptBanner.textContent = text;
          this.promptBanner.style.display = 'block';
        } else {
          this.promptBanner.style.display = 'none';
        }
      }),
    );
  }

  private query(selector: string): HTMLElement {
    const el = this.root.querySelector(selector);
    if (!el) throw new Error(`HUD element missing: ${selector}`);
    return el as HTMLElement;
  }

  private onMuteClick = (): void => {
    this.muted = !this.muted;
    this.muteBtn.textContent = this.muted ? '🔇 已静音' : '🔊 音效开';
    this.bus.emit('audio:mute', { muted: this.muted });
  };

  private handleEat = (): void => {
    this.onEatClick();
  };

  private handleRespawn = (): void => {
    this.onRespawnClick();
  };

  private syncStats(s: SurvivalSnapshot): void {
    this.hpText.textContent = `${s.hp} / ${s.maxHp}`;
    this.hpFill.style.width = `${Math.max(0, (s.hp / s.maxHp) * 100)}%`;
    this.staminaText.textContent = `${s.stamina} / ${s.maxStamina}`;
    this.staminaFill.style.width = `${Math.max(0, (s.stamina / s.maxStamina) * 100)}%`;
    this.foodValue.textContent = `${s.food}`;
    this.materialsValue.textContent = `${s.materials}`;
    this.eatBtn.disabled = s.food <= 0 || s.dead;
    this.deathBanner.style.display = s.dead ? 'flex' : 'none';
  }

  private syncState(state: GameState): void {
    this.stateBadge.textContent = state;
    this.stateBadge.className = `state-badge ${state.toLowerCase()}`;
  }

  public dispose(): void {
    this.muteBtn.removeEventListener('click', this.onMuteClick);
    this.eatBtn.removeEventListener('click', this.handleEat);
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.root.innerHTML = '';
  }
}
