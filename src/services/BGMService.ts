/**
 * BGMService - 背景音乐服务
 * 
 * 管理游戏背景音乐的播放、切换和淡入淡出
 */

export type BGMType = 'daily' | 'romantic' | 'tense' | 'calm' | 'none';

interface BGMConfig {
  enabled: boolean;
  volume: number;  // 0-1
}

const BGM_PATHS: Record<BGMType, string> = {
  daily: 'assets/music/daily_bgm.wav',
  romantic: 'assets/music/romantic_bgm.wav',
  tense: 'assets/music/tense_bgm.wav',
  calm: 'assets/music/calm_bgm.wav',
  none: ''
};

const BGM_STORAGE_KEY = 'substitute_love_bgm_config';

export class BGMService {
  private config: BGMConfig;
  private currentAudio: HTMLAudioElement | null = null;
  private currentType: BGMType = 'none';
  private fadeInterval: number | null = null;

  constructor() {
    this.config = this.loadConfig() || {
      enabled: true,
      volume: 0.3  // 默认音量较低，不影响对话
    };
  }

  private loadConfig(): BGMConfig | null {
    try {
      const saved = localStorage.getItem(BGM_STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  }

  private saveConfig(): void {
    try {
      localStorage.setItem(BGM_STORAGE_KEY, JSON.stringify(this.config));
    } catch (e) {
      console.warn('Failed to save BGM config:', e);
    }
  }

  /**
   * 播放背景音乐
   * @param type 音乐类型
   * @param fadeIn 是否淡入（默认 true）
   */
  async play(type: BGMType, fadeIn: boolean = true): Promise<void> {
    if (!this.config.enabled || type === 'none') {
      this.stop();
      return;
    }

    // 如果已经在播放相同的音乐，不做任何操作
    if (this.currentType === type && this.currentAudio && !this.currentAudio.paused) {
      return;
    }

    // 停止当前音乐
    await this.stop(true);

    const path = BGM_PATHS[type];
    if (!path) return;

    try {
      this.currentAudio = new Audio(path);
      this.currentAudio.loop = true;
      this.currentAudio.volume = fadeIn ? 0 : this.config.volume;
      this.currentType = type;

      await this.currentAudio.play();

      if (fadeIn) {
        this.fadeInAudio(this.currentAudio, this.config.volume, 2000);
      }

      console.log(`🎵 BGM: 播放 ${type}`);
    } catch (error) {
      console.warn('BGM playback failed:', error);
    }
  }

  /**
   * 停止背景音乐
   * @param fadeOut 是否淡出（默认 true）
   */
  async stop(fadeOut: boolean = true): Promise<void> {
    if (!this.currentAudio) return;

    if (this.fadeInterval) {
      clearInterval(this.fadeInterval);
      this.fadeInterval = null;
    }

    if (fadeOut && this.currentAudio.volume > 0) {
      await this.fadeOutAudio(this.currentAudio, 1000);
    }

    this.currentAudio.pause();
    this.currentAudio.currentTime = 0;
    this.currentAudio = null;
    this.currentType = 'none';
  }

  /**
   * 暂停背景音乐
   */
  pause(): void {
    if (this.currentAudio && !this.currentAudio.paused) {
      this.currentAudio.pause();
    }
  }

  /**
   * 恢复背景音乐
   */
  resume(): void {
    if (this.currentAudio && this.currentAudio.paused && this.config.enabled) {
      this.currentAudio.play().catch(console.warn);
    }
  }

  /**
   * 根据场景/情境自动选择合适的 BGM
   */
  playForContext(context: {
    location?: string;
    npcId?: string;
    affinity?: number;
    phase?: string;
    isEvent?: boolean;
    eventType?: string;
  }): void {
    let bgmType: BGMType = 'daily';

    // 根据事件类型
    if (context.isEvent) {
      if (context.eventType === 'romantic' || context.eventType === 'confession') {
        bgmType = 'romantic';
      } else if (context.eventType === 'conflict' || context.eventType === 'revelation') {
        bgmType = 'tense';
      }
    }

    // 根据好感度
    if (context.affinity !== undefined) {
      if (context.affinity >= 70) {
        bgmType = 'romantic';
      } else if (context.affinity >= 40) {
        bgmType = 'calm';
      }
    }

    // 根据阶段
    if (context.phase === '抉择期') {
      bgmType = 'tense';
    }

    // 根据地点
    if (context.location === 'rooftop' || context.location === 'park') {
      bgmType = 'calm';
    } else if (context.location === 'cafe') {
      bgmType = 'romantic';
    }

    this.play(bgmType);
  }

  /**
   * 淡入音频
   */
  private fadeInAudio(audio: HTMLAudioElement, targetVolume: number, duration: number): void {
    const steps = 20;
    const stepTime = duration / steps;
    const volumeStep = targetVolume / steps;
    let currentStep = 0;

    this.fadeInterval = window.setInterval(() => {
      currentStep++;
      audio.volume = Math.min(targetVolume, volumeStep * currentStep);

      if (currentStep >= steps) {
        if (this.fadeInterval) {
          clearInterval(this.fadeInterval);
          this.fadeInterval = null;
        }
      }
    }, stepTime);
  }

  /**
   * 淡出音频
   */
  private fadeOutAudio(audio: HTMLAudioElement, duration: number): Promise<void> {
    return new Promise(resolve => {
      const steps = 20;
      const stepTime = duration / steps;
      const volumeStep = audio.volume / steps;
      let currentStep = 0;

      this.fadeInterval = window.setInterval(() => {
        currentStep++;
        audio.volume = Math.max(0, audio.volume - volumeStep);

        if (currentStep >= steps || audio.volume <= 0) {
          if (this.fadeInterval) {
            clearInterval(this.fadeInterval);
            this.fadeInterval = null;
          }
          resolve();
        }
      }, stepTime);
    });
  }

  // ===================== 配置方法 =====================

  setEnabled(enabled: boolean): void {
    this.config.enabled = enabled;
    this.saveConfig();
    
    if (!enabled) {
      this.stop(false);
    }
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  setVolume(volume: number): void {
    this.config.volume = Math.max(0, Math.min(1, volume));
    this.saveConfig();
    
    if (this.currentAudio) {
      this.currentAudio.volume = this.config.volume;
    }
  }

  getVolume(): number {
    return this.config.volume;
  }

  getCurrentType(): BGMType {
    return this.currentType;
  }
}

// 导出单例
export const bgmService = new BGMService();
