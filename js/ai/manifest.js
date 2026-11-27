// KASANE. AI assets — fixed versions, same-origin files, SHA-256 verified before use.
// Nothing here is downloaded until the user agrees in the consent dialog (first use of a feature).
export const AI_CACHE = 'kasane-ai-models-v1'; // separate from the app shell cache and from IndexedDB

export const ASSETS = {
  runtime: {
    id: 'ort-wasm', name: 'ONNX Runtime Web 1.20.1（WebAssembly 執行環境）',
    path: 'vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.wasm', bytes: 11246032,
    sha256: '207d02be4591c156b0a98f024f3d58005b5b04c92274d759fb390338c63559ea',
    license: 'MIT', source: 'npm onnxruntime-web@1.20.1',
  },
  segment: {
    id: 'u2netp', name: 'U²-Netp（自動去背）', path: 'models/u2netp.onnx', bytes: 4574861,
    sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
    license: 'Apache-2.0', source: 'U-2-Net（xuebinqin）· ONNX 由 rembg v0.0.0 release 提供（md5 8e83ca70e441ab06c318d82300c84806）', input: 320,
  },
  classify: {
    id: 'mobilenetv2-12', name: 'MobileNetV2（ImageNet，衣物類別提示）', path: 'models/mobilenetv2-12.onnx', bytes: 13964571,
    sha256: 'c0c3f76d93fa3fd6580652a45618618a220fced18babf65774ed169de0432ad5',
    license: 'Apache-2.0', source: 'ONNX Model Zoo validated/vision/classification/mobilenet/mobilenetv2-12.onnx', input: 224,
  },
};

/** Which assets each feature needs. */
export const FEATURES = {
  removebg: { label: '自動去背', assets: ['runtime', 'segment'] },
  recognize: { label: '衣物智慧辨識', assets: ['runtime', 'segment', 'classify'] },
};

export function assetUrl(key, base) { return new URL(ASSETS[key].path, base).href; }
export const fmtMB = (b) => `${(b / 1048576).toFixed(1)} MB`;
