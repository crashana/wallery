/** Frame-rate independent exponential approach. */
export const damp = (from: number, to: number, rate: number, dt: number): number =>
  to + (from - to) * Math.exp(-rate * dt);

export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));

/** A critically damped spring: eases in as well as out, and can be redirected mid-flight. */
export class Spring {
  value: number;
  velocity = 0;

  constructor(value = 0) {
    this.value = value;
  }

  reset(value: number): void {
    this.value = value;
    this.velocity = 0;
  }

  update(target: number, smoothTime: number, dt: number): number {
    const omega = 2 / smoothTime;
    const x = omega * dt;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = this.value - target;
    const temp = (this.velocity + omega * change) * dt;
    this.velocity = (this.velocity - omega * temp) * decay;
    this.value = target + (change + temp) * decay;
    return this.value;
  }
}
