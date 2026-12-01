class KeywordCapture extends AudioWorkletProcessor {
  buffer = new Float32Array(Math.round(sampleRate / 10));
  offset = 0;

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.buffer[this.offset++] = sample;
      if (this.offset === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(this.offset);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('keyword-capture', KeywordCapture);
