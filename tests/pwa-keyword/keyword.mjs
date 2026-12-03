// SentencePiece encoding of "buenas" from the pinned Spanish model.
export const buenas = {
  label: 'buenas',
  threshold: 0.15,
  matches: [{ tokens: ['▁buen', 'a', 's'] }],
};

// Boost quiet speech with capped gain and enough headroom to avoid clipping.
export function boostQuietAudio(samples, peak) {
  let sumSquares = 0;
  for (const sample of samples) sumSquares += sample * sample;
  const rms = Math.sqrt(sumSquares / samples.length);
  const gain = Math.max(1, Math.min(6, 0.08 / rms, 0.95 / peak));
  if (gain > 1) {
    for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  }
}
