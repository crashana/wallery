/** The slider works in even steps of loudness, which is roughly the square of the gain. */
export const loudness = (volume: number): number => volume * volume;

export interface Track {
  src: string;
  volume: number;
}

/** One of two players, so that a room's music can fade out while the next one fades in. */
interface Deck {
  element: HTMLAudioElement;
  gain: GainNode;
  src: string | null;
  timer: number;
}

/** A tenth of a second of silence, as a WAV file. */
function silence(): string {
  const samples = 800;
  const view = new DataView(new ArrayBuffer(44 + samples));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + samples, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  text(36, 'data'); view.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) view.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }));
}

/** Footsteps and room tone are synthesised, with nothing to download; music is whatever the room was given. */
class GallerySound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private wet: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private left = false;
  private enabled = true;
  private decks: Deck[] = [];
  private current = 0;
  /** Where each track was left, so coming back to a room carries on instead of starting over. */
  private readonly places = new Map<string, number>();

  /** Browsers only allow audio after a click, so this runs from the Enter button. */
  start(enabled: boolean): void {
    if (this.context) return;
    try {
      const c = new AudioContext();
      this.context = c;
      this.enabled = enabled;
      this.master = c.createGain();
      this.master.gain.value = enabled ? 1 : 0;
      this.master.connect(c.destination);

      this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

      const reverb = c.createConvolver();
      const tail = c.createBuffer(2, c.sampleRate * 1.9, c.sampleRate);
      for (let channel = 0; channel < 2; channel++) {
        const t = tail.getChannelData(channel);
        for (let i = 0; i < t.length; i++) t[i] = (Math.random() * 2 - 1) * (1 - i / t.length) ** 3.4;
      }
      reverb.buffer = tail;
      this.wet = c.createGain();
      this.wet.gain.value = 0.3;
      this.wet.connect(reverb).connect(this.master);

      const air = c.createBufferSource();
      air.buffer = this.noise;
      air.loop = true;
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 170;
      const level = c.createGain();
      level.gain.value = 0.014;
      air.connect(low).connect(level).connect(this.master);
      air.start();

      // Safari only lets a player start on its own later if it has already played during a click.
      const quiet = silence();
      this.decks = [0, 1].map(() => {
        const element = new Audio(quiet);
        const gain = c.createGain();
        gain.gain.value = 0;
        c.createMediaElementSource(element).connect(gain).connect(this.master!);
        const deck: Deck = { element, gain, src: null, timer: 0 };
        element.play().then(() => deck.src === null && element.pause(), () => {});
        return deck;
      });
      document.addEventListener('visibilitychange', () => this.resume());
    } catch {
      this.context = null;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.context && this.master) this.master.gain.setTargetAtTime(on ? 1 : 0, this.context.currentTime, 0.08);
    this.resume();
  }

  /** Fades over to a room's music, or to none. */
  music(track: Track | null): void {
    const c = this.context;
    const from = this.decks[this.current];
    if (!c || !from) return;
    const level = track ? loudness(track.volume) : 0;
    if (from.src === (track?.src ?? null)) {
      from.gain.gain.setTargetAtTime(level, c.currentTime, 0.4);
      return;
    }
    if (from.src) {
      from.gain.gain.setTargetAtTime(0, c.currentTime, 0.55);
      from.timer = window.setTimeout(() => this.stop(from), 3000);
    }
    this.current = 1 - this.current;
    const to = this.decks[this.current]!;
    this.stop(to);
    if (!track) return;
    to.src = track.src;
    to.element.src = track.src;
    to.element.loop = true;
    to.element.currentTime = this.places.get(track.src) ?? 0;
    to.gain.gain.setValueAtTime(0, c.currentTime);
    to.gain.gain.setTargetAtTime(level, c.currentTime, 0.8);
    this.resume();
  }

  private stop(deck: Deck): void {
    window.clearTimeout(deck.timer);
    if (!deck.src) return;
    this.places.set(deck.src, deck.element.currentTime);
    deck.element.pause();
    deck.gain.gain.cancelScheduledValues(0);
    deck.gain.gain.value = 0;
    deck.src = null;
  }

  /** Plays the current track if anyone can hear it; a muted or hidden page streams nothing. */
  private resume(): void {
    const deck = this.decks[this.current];
    if (!deck?.src) return;
    // A file that cannot be played leaves the room quiet; there is nothing for the visitor to do about it.
    if (this.enabled && !document.hidden) void deck.element.play().catch(() => {});
    else deck.element.pause();
  }

  step(strength: number): void {
    const { context: c, master, wet, noise } = this;
    if (!c || !master || !wet || !noise) return;
    this.left = !this.left;
    const pan = c.createStereoPanner();
    pan.pan.value = this.left ? -0.12 : 0.12;
    pan.connect(master);
    pan.connect(wet);
    // Heel, then sole.
    for (const [delay, frequency, length, gain] of [[0, 190, 0.07, 0.16], [0.012, 1500, 0.028, 0.02], [0.085, 620, 0.05, 0.03]] as const) {
      const at = c.currentTime + delay;
      const source = c.createBufferSource();
      source.buffer = noise;
      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = frequency * (0.9 + Math.random() * 0.2);
      filter.Q.value = 1.1;
      const envelope = c.createGain();
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(gain * strength, at + 0.004);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
      source.connect(filter).connect(envelope).connect(pan);
      source.start(at, Math.random() * 1.5, length + 0.02);
    }
  }
}

export const sound = new GallerySound();
