import { FaceLandmarker, GestureRecognizer } from "@mediapipe/tasks-vision";
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";

/** Runs beside the page so recognition never makes the 3D view stutter. Pictures stay in this worker. */
const base = "/vendor/mediapipe/";
const files = { wasmLoaderPath: new URL(wasmLoaderPath, self.location.href).href, wasmBinaryPath: new URL(wasmBinaryPath, self.location.href).href };
const ready = (async () => {
  const face = await FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${base}face_landmarker.task` }, runningMode: "VIDEO", outputFaceBlendshapes: true,
  });
  // MediaPipe uses up its loader once, and a module runs only once per address, so the second one needs its own.
  const hands = await GestureRecognizer.createFromOptions({ ...files, wasmLoaderPath: `${files.wasmLoaderPath}?hands` }, {
    baseOptions: { modelAssetPath: `${base}gesture_recognizer.task` }, runningMode: "VIDEO", numHands: 2,
  });
  postMessage({ ready: true });
  return { face, hands };
})();
ready.catch((error) => postMessage({ error: String(error?.message ?? error) }));

self.onmessage = async ({ data }: MessageEvent<{ image: ImageBitmap; time: number }>) => {
  try {
    const { face, hands } = await ready;
    const shapes = face.detectForVideo(data.image, data.time).faceBlendshapes[0]?.categories ?? [];
    const signs = hands.recognizeForVideo(data.image, data.time).gestures.flatMap(([best]) => (best && best.score > 0.6 ? [best.categoryName] : []));
    postMessage({ face: Object.fromEntries(shapes.map((s) => [s.categoryName, s.score])), signs });
  } catch (error: any) {
    postMessage({ error: String(error?.message ?? error) });
  } finally {
    data.image.close();
  }
};
