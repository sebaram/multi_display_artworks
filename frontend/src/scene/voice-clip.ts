/** Short voice clips for custom expressions: plain 16 kHz mono WAV, which every browser plays and the server can check. */
export const CLIP_SECONDS = 3;
const RATE = 16000;

export function encodeWav(samples: Float32Array): Uint8Array {
  const count = Math.min(samples.length, RATE * CLIP_SECONDS), bytes = new Uint8Array(44 + count * 2), view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + count * 2, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return bytes;
}

/** Starts recording at once; stops by itself after CLIP_SECONDS. */
export async function recordClip() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    const recorder = new MediaRecorder(stream), chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
    const stop = () => { if (recorder.state !== "inactive") recorder.stop(); };
    recorder.start();
    const timer = setTimeout(stop, CLIP_SECONDS * 1000);
    const done = stopped.then(async () => {
      clearTimeout(timer); release();
      const data = await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer();
      // Decoding through an offline context resamples to its rate and mixes to one channel.
      const decoded = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
      const mono = new OfflineAudioContext(1, Math.max(1, Math.min(decoded.length, RATE * CLIP_SECONDS)), RATE);
      const source = mono.createBufferSource(); source.buffer = decoded; source.connect(mono.destination); source.start();
      return encodeWav((await mono.startRendering()).getChannelData(0));
    });
    return { stop, done };
  } catch (error) { release(); throw error; }
}

export function playClip(voice: Uint8Array | ArrayBuffer, onEnd = () => {}): () => void {
  const url = URL.createObjectURL(new Blob([voice as BlobPart], { type: "audio/wav" })), audio = new Audio(url);
  const stop = () => { audio.pause(); URL.revokeObjectURL(url); onEnd(); };
  audio.onended = audio.onerror = stop;
  // Browsers block sound until the visitor has clicked or pressed a key on the page.
  audio.play().catch(stop);
  return stop;
}
