import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';

export interface RendererInfo {
  isWebGPU: boolean;
  label: string;
}

export class WebGPUContext {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public renderer: WebGPURenderer | null = null;
  public info: RendererInfo = { isWebGPU: false, label: '初始化中' };

  private rafId: number | null = null;
  private lastTime = 0;
  private updateFn: ((dt: number, elapsed: number) => void) | null = null;
  private elapsed = 0;
  private disposed = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#232730');
    this.scene.fog = new THREE.FogExp2('#232730', 0.0145);

    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    // 略带俯视的三分之二侧前方机位：居中铁轨 + 车头与车厢内部一览无余
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.2, 220);
    this.camera.position.set(16.5, 11.8, 13.5);
    this.camera.lookAt(0, 1.5, -1.6);

    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  public static hasWebGPUSupport(): boolean {
    return typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu);
  }

  public async init(): Promise<RendererInfo> {
    const hasGPU = WebGPUContext.hasWebGPUSupport();
    const renderer = new WebGPURenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;

    await renderer.init();
    this.renderer = renderer;

    const backend = (renderer as unknown as { backend?: { isWebGPUBackend?: boolean } }).backend;
    const isWebGPU = Boolean(backend?.isWebGPUBackend ?? hasGPU);
    this.info = {
      isWebGPU,
      label: isWebGPU ? 'WebGPU 已启用' : 'WebGL2 兼容回退',
    };
    return this.info;
  }

  public startLoop(onUpdate: (dt: number, elapsed: number) => void): void {
    this.updateFn = onUpdate;
    this.lastTime = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      // 限制最大 deltaTime，防止切后台再切回导致瞬移或物理爆裂
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      this.elapsed += dt;

      if (this.updateFn) {
        this.updateFn(dt, this.elapsed);
      }
      if (this.renderer) {
        this.renderer.render(this.scene, this.camera);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private handleVisibilityChange = (): void => {
    if (!document.hidden) {
      this.lastTime = performance.now();
    }
  };

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer?.setSize(w, h, false);
  };

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer?.dispose();
    this.renderer = null;
  }
}

/**
 * 若浏览器不支持 WebGPU，显示友好提示界面，并允许用户点击尝试 WebGL2 兼容模式继续体验。
 */
export function showWebGPUUnsupportedOverlay(onContinueFallback: () => void): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'webgpu-overlay';
  overlay.innerHTML = `
    <div class="webgpu-card">
      <h1>当前浏览器未检测到 WebGPU 支持</h1>
      <p>《绝境专线：进化》Demo 优先使用 Three.js <code>WebGPURenderer</code> 进行渲染。你的环境暂不支持 <code>navigator.gpu</code>，建议：</p>
      <ul>
        <li>使用最新版 Chrome / Edge（113+）或支持 WebGPU 的 Safari / Firefox Nightly</li>
        <li>确认已在浏览器设置中启用硬件加速</li>
      </ul>
      <p style="font-size:12px;color:#8f9bb0;">你也可以先以 WebGL2 兼容回退模式预览场景、战斗与蒸汽音效。</p>
      <button class="hud-btn primary" data-role="fallback-btn">尝试 WebGL2 兼容模式继续体验</button>
    </div>
  `;
  document.body.appendChild(overlay);

  const btn = overlay.querySelector('[data-role="fallback-btn"]') as HTMLButtonElement | null;
  btn?.addEventListener('click', () => {
    overlay.remove();
    onContinueFallback();
  });
  return overlay;
}
