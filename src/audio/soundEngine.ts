import { GameSettings, MobType } from '../types/game';
import { SoundMaterial } from '../world/blocks';

/**
 * 100% Procedural Web Audio API sound and calm ambient music generator.
 * Zero external audio files.
 */
const MAX_ACTIVE_VOICES = 16;

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicTimer: number | null = null;
  private musicActive = false;
  private activeVoices = 0;
  private tabMuted = false;

  private masterVol = 0.8;
  private sfxVol = 0.85;
  private musicVol = 0.45;

  public applySettings(settings: GameSettings): void {
    this.masterVol = settings.masterVolume;
    this.sfxVol = settings.sfxVolume;
    this.musicVol = settings.musicVolume;
    this.syncGains();
  }

  /**
   * Must ONLY be called from an active user gesture (pointerdown, keydown, touchstart, click)
   * so Safari iOS and Chrome never reject or log AudioContext autoplay warnings.
   */
  public unlockFromGesture(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return;
      }
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain.connect(this.masterGain);
      this.musicGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.syncGains();

      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr * 1.5, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    if (this.ctx.state === 'suspended' && !this.tabMuted) {
      void this.ctx.resume().catch(() => {});
    }
  }

  /** Backwards-compatible alias for click handlers (direct user gesture). */
  public unlock(): void {
    this.unlockFromGesture();
  }

  public setTabHidden(hidden: boolean, muteWhenHidden = true): void {
    this.tabMuted = hidden && muteWhenHidden;
    if (!this.ctx) return;
    if (this.tabMuted) {
      this.syncGains();
      if (this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    } else {
      this.syncGains();
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    }
  }

  private isAudioReady(): boolean {
    return Boolean(this.ctx && this.sfxGain && this.ctx.state === 'running' && !this.tabMuted);
  }

  private syncGains(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.musicGain) return;
    const now = this.ctx.currentTime;
    const effMaster = this.tabMuted ? 0 : this.masterVol;
    this.masterGain.gain.setTargetAtTime(effMaster, now, 0.03);
    this.sfxGain.gain.setTargetAtTime(this.sfxVol, now, 0.03);
    this.musicGain.gain.setTargetAtTime(this.musicVol * 0.25, now, 0.05);
  }

  public startAmbientMusic(): void {
    if (this.musicActive) return;
    this.musicActive = true;
    const scheduleNext = () => {
      if (!this.musicActive) return;
      if (this.ctx && this.ctx.state === 'running' && !this.tabMuted && this.musicVol > 0.02 && this.masterVol > 0.02) {
        this.playAmbientPhrase();
      }
      this.musicTimer = window.setTimeout(scheduleNext, 14000 + Math.random() * 14000);
    };
    this.musicTimer = window.setTimeout(scheduleNext, 5000);
  }

  public stopAmbientMusic(): void {
    this.musicActive = false;
    if (this.musicTimer !== null) {
      clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private playAmbientPhrase(): void {
    if (!this.ctx || !this.musicGain || this.tabMuted) return;
    const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
    const now = this.ctx.currentTime;
    const noteCount = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < noteCount; i++) {
      const t = now + i * (1.3 + Math.random() * 0.7);
      const freq = scale[Math.floor(Math.random() * scale.length)];
      const osc = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();

      osc.type = 'sine';
      osc2.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc2.frequency.setValueAtTime(freq * 0.5, t);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(900, t);

      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.28, t + 0.18);
      env.gain.exponentialRampToValueAtTime(0.0008, t + 3.8);

      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(env);
      env.connect(this.musicGain);

      osc.start(t);
      osc2.start(t);
      osc.stop(t + 4.0);
      osc2.stop(t + 4.0);
    }
  }

  private playFilteredNoise(
    duration: number,
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    volume: number
  ): void {
    if (!this.isAudioReady() || !this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    if (this.activeVoices >= MAX_ACTIVE_VOICES) return;
    this.activeVoices++;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq * (0.9 + Math.random() * 0.2), now);
    filter.Q.value = q;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    src.start(now, Math.random() * 0.35, duration);
  }

  private playTone(
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    duration: number,
    volume: number
  ): void {
    if (!this.isAudioReady() || !this.ctx || !this.sfxGain) return;
    if (this.activeVoices >= MAX_ACTIVE_VOICES) return;
    this.activeVoices++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playClick(): void {
    this.unlockFromGesture();
    this.playTone('square', 680, 420, 0.045, 0.1);
  }

  public playFootstep(material: SoundMaterial): void {
    if (!this.isAudioReady()) return;
    switch (material) {
      case 'stone':
        this.playFilteredNoise(0.06, 'bandpass', 950, 2.2, 0.14);
        this.playTone('triangle', 170, 85, 0.05, 0.1);
        break;
      case 'wood':
        this.playTone('triangle', 220 + Math.random() * 40, 95, 0.07, 0.14);
        this.playFilteredNoise(0.05, 'bandpass', 600, 1.5, 0.08);
        break;
      case 'sand':
      case 'snow':
        this.playFilteredNoise(0.09, 'highpass', 1600, 0.8, 0.11);
        break;
      case 'water':
        this.playFilteredNoise(0.14, 'bandpass', 720, 1.0, 0.14);
        break;
      case 'glass':
        this.playTone('sine', 1600, 1200, 0.04, 0.08);
        break;
      default:
        this.playFilteredNoise(0.08, 'bandpass', 520, 1.1, 0.11);
        break;
    }
  }

  public playBlockBreak(material: SoundMaterial): void {
    if (!this.isAudioReady()) return;
    if (material === 'glass') {
      this.playFilteredNoise(0.18, 'highpass', 2400, 1.4, 0.22);
      this.playTone('sine', 2400, 900, 0.12, 0.12);
      return;
    }
    if (material === 'stone') {
      this.playFilteredNoise(0.14, 'bandpass', 700, 1.6, 0.28);
      this.playTone('sawtooth', 140, 55, 0.12, 0.16);
      return;
    }
    if (material === 'wood') {
      this.playTone('triangle', 260, 110, 0.11, 0.24);
      this.playFilteredNoise(0.1, 'bandpass', 850, 1.2, 0.16);
      return;
    }
    this.playFilteredNoise(0.13, 'lowpass', 950, 0.9, 0.24);
    this.playTone('triangle', 140, 75, 0.09, 0.12);
  }

  public playBlockPlace(material: SoundMaterial): void {
    if (!this.isAudioReady()) return;
    const base = material === 'stone' ? 190 : material === 'wood' ? 280 : 150;
    this.playTone('triangle', base * 0.9, base * 1.25, 0.07, 0.18);
    this.playFilteredNoise(0.06, 'bandpass', 800, 1.2, 0.1);
  }

  public playPickup(): void {
    if (!this.isAudioReady()) return;
    this.playTone('sine', 540, 960, 0.08, 0.15);
  }

  public playHurt(): void {
    if (!this.isAudioReady()) return;
    this.playTone('sawtooth', 190, 72, 0.18, 0.26);
    this.playFilteredNoise(0.14, 'lowpass', 600, 1.0, 0.2);
  }

  public playEat(): void {
    if (!this.isAudioReady()) return;
    this.playFilteredNoise(0.09, 'bandpass', 1200, 1.5, 0.2);
    window.setTimeout(() => this.playFilteredNoise(0.08, 'bandpass', 1450, 1.5, 0.18), 90);
  }

  public playSplash(): void {
    if (!this.isAudioReady()) return;
    this.playFilteredNoise(0.28, 'bandpass', 620, 0.8, 0.24);
  }

  public playExplosion(): void {
    if (!this.isAudioReady()) return;
    this.playTone('sawtooth', 110, 26, 0.55, 0.42);
    this.playFilteredNoise(0.75, 'lowpass', 420, 0.7, 0.45);
  }

  public playThunder(): void {
    if (!this.isAudioReady()) return;
    this.playTone('sawtooth', 85, 22, 1.15, 0.34);
    this.playFilteredNoise(1.35, 'lowpass', 320, 0.65, 0.36);
  }

  public playRainDrop(): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.playFilteredNoise(0.22, 'bandpass', 1800, 0.7, 0.045);
  }

  public playToolBreak(): void {
    if (!this.isAudioReady()) return;
    this.playTone('sawtooth', 320, 90, 0.18, 0.25);
    this.playFilteredNoise(0.16, 'highpass', 1900, 1.3, 0.22);
  }

  public playFlintAndSteel(): void {
    if (!this.isAudioReady()) return;
    this.playFilteredNoise(0.1, 'highpass', 3400, 2.2, 0.24);
    this.playTone('triangle', 1200, 500, 0.07, 0.12);
  }

  public playBucket(fill: boolean): void {
    if (!this.isAudioReady()) return;
    this.playFilteredNoise(0.2, 'bandpass', fill ? 520 : 880, 1.2, 0.22);
    this.playTone('sine', fill ? 240 : 420, fill ? 420 : 210, 0.14, 0.12);
  }

  public playShears(): void {
    if (!this.isAudioReady()) return;
    this.playFilteredNoise(0.08, 'highpass', 2800, 2.5, 0.2);
    this.playTone('square', 920, 620, 0.05, 0.08);
  }

  public playCritHit(): void {
    if (!this.isAudioReady()) return;
    this.playTone('triangle', 320, 640, 0.1, 0.22);
    this.playFilteredNoise(0.09, 'bandpass', 1500, 1.4, 0.18);
  }

  public playLevelUp(): void {
    if (!this.isAudioReady()) return;
    this.playTone('sine', 523, 659, 0.14, 0.18);
    window.setTimeout(() => this.playTone('sine', 659, 1046, 0.22, 0.2), 110);
  }

  public playCreeperHiss(): void {
    if (!this.isAudioReady()) return;
    this.playFilteredNoise(0.65, 'highpass', 2200, 1.6, 0.24);
  }

  public playBowShoot(): void {
    if (!this.isAudioReady()) return;
    this.playTone('triangle', 460, 180, 0.11, 0.16);
    this.playFilteredNoise(0.08, 'highpass', 1800, 1.0, 0.1);
  }

  public playMobSound(type: MobType): void {
    if (!this.isAudioReady()) return;
    switch (type) {
      case 'pig':
        this.playTone('sawtooth', 220, 165, 0.14, 0.12);
        break;
      case 'cow':
        this.playTone('sawtooth', 135, 108, 0.32, 0.14);
        break;
      case 'sheep':
        this.playTone('triangle', 320, 270, 0.22, 0.12);
        break;
      case 'chicken':
        this.playTone('sine', 780, 520, 0.09, 0.1);
        break;
      case 'zombie':
        this.playTone('sawtooth', 125, 78, 0.35, 0.18);
        break;
      case 'skeleton':
        this.playFilteredNoise(0.09, 'bandpass', 2200, 3.0, 0.16);
        break;
      case 'spider':
        this.playFilteredNoise(0.14, 'highpass', 3200, 2.0, 0.14);
        break;
      case 'creeper':
        this.playCreeperHiss();
        break;
    }
  }

  public dispose(): void {
    this.stopAmbientMusic();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
