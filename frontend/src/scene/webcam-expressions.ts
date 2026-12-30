import { classifySample } from "../avatar/expressions";

const SAMPLE_MS = 200;
export type WebcamProblem = "camera" | "model" | "unsupported";
/** MediaPipe in a worker needs WebGL2 there, which Safari has from version 17. */
const supported = () => {
  try { return !!navigator.mediaDevices && !!new OffscreenCanvas(1, 1).getContext("webgl2"); } catch { return false; }
};

/** Opens the camera into `video` and reports what it recognises until `signal` aborts. Every way out releases the camera. */
export async function startWebcam({ video, signal, onReady, onSample, onError }: {
  video: HTMLVideoElement; signal: AbortSignal;
  onReady(): void; onSample(id: string | null): void; onError(reason: WebcamProblem): void;
}) {
  if (!supported()) return onError("unsupported");
  let stream: MediaStream | undefined, worker: Worker | undefined, timer = 0, stopped = false;
  const stop = () => {
    stopped = true;
    clearInterval(timer); worker?.terminate(); stream?.getTracks().forEach((track) => track.stop()); video.srcObject = null;
  };
  const fail = (reason: WebcamProblem) => { if (!stopped) { stop(); onError(reason); } };
  signal.addEventListener("abort", stop, { once: true });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 480 }, height: { ideal: 360 } } });
  } catch { return fail("camera"); }
  if (stopped) return stop();
  try {
    stream.getVideoTracks()[0].onended = () => fail("camera");
    video.srcObject = stream;
    video.play().catch(() => fail("camera"));
    worker = new Worker(new URL("./webcam-worker.ts", import.meta.url), { type: "module" });
  } catch { return fail("model"); }
  const recogniser = worker;
  let busy = true, failures = 0;
  recogniser.onerror = () => fail("model");
  recogniser.onmessage = ({ data }) => {
    if (stopped) return;
    if (data.error) return fail("model");
    busy = false;
    if (data.ready) onReady(); else onSample(classifySample(data.face, data.signs));
  };
  timer = window.setInterval(async () => {
    if (busy || video.readyState < 2) return;
    busy = true;
    try {
      const image = await createImageBitmap(video);
      if (stopped) return image.close();
      recogniser.postMessage({ image, time: performance.now() }, [image]);
      failures = 0;
    } catch { busy = false; if (++failures > 10) fail("model"); }
  }, SAMPLE_MS);
}
