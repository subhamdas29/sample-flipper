// The live record. Gets its audio once, then target places while a finger drags.
import { Needle } from './scratch.js';

class ScratchProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions: { channels, start } }) {
    super();
    this.needle = new Needle(channels, sampleRate, start);
    this.target = start;
    this.now = start;
    this.port.onmessage = (e) => {
      if (e.data === null) this.over = true;
      else this.target = e.data;
    };
  }

  process(_, [out]) {
    const n = out[0].length;
    for (let i = 0; i < n; i++) this.needle.step(this.target, out, i);
    return !this.over;
  }
}
registerProcessor('scratch', ScratchProcessor);
