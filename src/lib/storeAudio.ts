const SOUND_STORAGE_KEY = 'vs3d_sound_enabled_v1';
const SOUND_CHANGE_EVENT = 'vs3d-sound-enabled-changed';

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {
      // Autoplay blocked until next user gesture
    });
  }
  return sharedCtx;
}

export function isStoreSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(SOUND_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== '0';
  } catch {
    return true;
  }
}

export function setStoreSoundEnabled(enabled: boolean): boolean {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? '1' : '0');
    window.dispatchEvent(new Event(SOUND_CHANGE_EVENT));
  } catch {
    // Ignore storage errors
  }
  if (enabled) {
    unlockStoreAudio();
  }
  return enabled;
}

export function subscribeStoreSoundEnabled(listener: (enabled: boolean) => void): () => void {
  const handler = () => listener(isStoreSoundEnabled());
  window.addEventListener(SOUND_CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(SOUND_CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function unlockStoreAudio(): void {
  if (!isStoreSoundEnabled()) return;
  getAudioContext();
}

function playTone(
  ctx: AudioContext,
  opts: {
    type?: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startTime: number;
    duration: number;
    gain: number;
    attack?: number;
  },
): void {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.startFreq, opts.startTime);
  if (opts.endFreq !== undefined && opts.endFreq !== opts.startFreq) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, opts.endFreq),
      opts.startTime + opts.duration,
    );
  }

  const attack = opts.attack ?? 0.006;
  amp.gain.setValueAtTime(0.0001, opts.startTime);
  amp.gain.linearRampToValueAtTime(opts.gain, opts.startTime + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, opts.startTime + opts.duration);

  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(opts.startTime);
  osc.stop(opts.startTime + opts.duration + 0.02);
}

function playFilteredNoise(
  ctx: AudioContext,
  opts: {
    startTime: number;
    duration: number;
    filterType: BiquadFilterType;
    frequency: number;
    q?: number;
    gain: number;
  },
): void {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * opts.duration));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    data[i] = Math.random() * 2 - 1;
  }

  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType;
  filter.frequency.setValueAtTime(opts.frequency, opts.startTime);
  if (opts.q !== undefined) {
    filter.Q.setValueAtTime(opts.q, opts.startTime);
  }

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(opts.gain, opts.startTime);
  amp.gain.exponentialRampToValueAtTime(0.0001, opts.startTime + opts.duration);

  src.connect(filter);
  filter.connect(amp);
  amp.connect(ctx.destination);
  src.start(opts.startTime);
  src.stop(opts.startTime + opts.duration + 0.02);
}

/** Authentic POS laser barcode scanner beep (single or quick double scan). */
export function playBarcodeScan(beepCount = 1): void {
  if (!isStoreSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const total = Math.max(1, Math.min(3, beepCount));
  for (let i = 0; i < total; i++) {
    const t = now + i * 0.145;
    playTone(ctx, {
      type: 'triangle',
      startFreq: 2240,
      endFreq: 2310,
      startTime: t,
      duration: 0.085,
      gain: 0.09,
      attack: 0.003,
    });
    // Subtle crisp harmonic for realistic handheld scanner bite
    playTone(ctx, {
      type: 'sine',
      startFreq: 4480,
      startTime: t,
      duration: 0.06,
      gain: 0.025,
      attack: 0.002,
    });
  }
}

/** Classic mechanical cash register drawer slide + metallic "ka-ching" bell. */
export function playCashRegisterOpen(): void {
  if (!isStoreSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  // 1. Drawer latch click / metallic slide
  playTone(ctx, {
    type: 'sine',
    startFreq: 170,
    endFreq: 78,
    startTime: now,
    duration: 0.09,
    gain: 0.11,
    attack: 0.004,
  });
  playFilteredNoise(ctx, {
    startTime: now,
    duration: 0.12,
    filterType: 'bandpass',
    frequency: 1150,
    q: 1.8,
    gain: 0.065,
  });

  // 2. Classic bright register bell ring ("ching!")
  const bellStart = now + 0.07;
  playTone(ctx, {
    type: 'sine',
    startFreq: 1318.5, // E6
    startTime: bellStart,
    duration: 0.65,
    gain: 0.095,
    attack: 0.003,
  });
  playTone(ctx, {
    type: 'sine',
    startFreq: 1975.5, // B6
    startTime: bellStart,
    duration: 0.52,
    gain: 0.045,
    attack: 0.003,
  });
  playTone(ctx, {
    type: 'sine',
    startFreq: 2637.0, // E7 shimmer overtone
    startTime: bellStart,
    duration: 0.38,
    gain: 0.028,
    attack: 0.002,
  });
}

/** Brief, soft thermal receipt printer feed sound. */
export function playReceiptPrint(): void {
  if (!isStoreSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    playFilteredNoise(ctx, {
      startTime: now + i * 0.075,
      duration: 0.048,
      filterType: 'highpass',
      frequency: 2600,
      q: 0.9,
      gain: 0.022,
    });
  }
}

/** Pleasant retail door & notification chimes for customer arrival, queueing, or counter services. */
export function playCustomerChime(variant: 'arrive' | 'queue' | 'service' = 'arrive'): void {
  if (!isStoreSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  if (variant === 'queue') {
    // Upbeat ascending chime when customer joins the checkout queue
    playTone(ctx, {
      type: 'sine',
      startFreq: 1046.5, // C6
      startTime: now,
      duration: 0.22,
      gain: 0.07,
      attack: 0.008,
    });
    playTone(ctx, {
      type: 'sine',
      startFreq: 1318.5, // E6
      startTime: now + 0.11,
      duration: 0.34,
      gain: 0.075,
      attack: 0.008,
    });
    return;
  }

  if (variant === 'service') {
    // Warm service counter bell chime
    playTone(ctx, {
      type: 'sine',
      startFreq: 880, // A5
      startTime: now,
      duration: 0.24,
      gain: 0.07,
      attack: 0.008,
    });
    playTone(ctx, {
      type: 'sine',
      startFreq: 1108.7, // C#6
      startTime: now + 0.1,
      duration: 0.36,
      gain: 0.07,
      attack: 0.008,
    });
    return;
  }

  // Classic gentle two-tone retail entrance chime (G5 -> E5)
  playTone(ctx, {
    type: 'sine',
    startFreq: 783.99, // G5
    startTime: now,
    duration: 0.28,
    gain: 0.068,
    attack: 0.01,
  });
  playTone(ctx, {
    type: 'sine',
    startFreq: 659.25, // E5
    startTime: now + 0.14,
    duration: 0.42,
    gain: 0.072,
    attack: 0.01,
  });
}
