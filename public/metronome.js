// Small Web Audio metronome for chord sheets (alphaTab has its own for tabs).
export class Metronome {
  constructor() {
    this.ctx = null;
    this.timer = null;
    this.bpm = 80;
    this.beat = 0;
  }
  get running() {
    return this.timer !== null;
  }
  start(bpm) {
    this.bpm = bpm;
    this.ctx ??= new AudioContext();
    this.ctx.resume();
    this.beat = 0;
    this.next = this.ctx.currentTime + 0.05;
    this.timer = setInterval(() => this.#schedule(), 25);
  }
  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
  #schedule() {
    while (this.next < this.ctx.currentTime + 0.1) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.frequency.value = this.beat % 4 === 0 ? 1500 : 1000;
      gain.gain.setValueAtTime(0.5, this.next);
      gain.gain.exponentialRampToValueAtTime(0.001, this.next + 0.05);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(this.next);
      osc.stop(this.next + 0.06);
      this.next += 60 / this.bpm;
      this.beat++;
    }
  }
}
