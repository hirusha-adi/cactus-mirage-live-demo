// One worker owns the WASM heap. The page sends at most one frame at a time.
importScripts("./runtime/cactus.js");

let engine;
const capacity = 2 * 1024 * 1024;
const options = {
  mask_format: "polygons",
  fields: ["bbox", "score", "mask"],
  max_objects: 8,
  max_text_lines: 8,
  max_tokens: 384,
};

async function bytes(name) {
  const response = await fetch("./runtime/" + name);
  if (!response.ok) throw new Error("Could not load " + name);
  return new Uint8Array(await response.arrayBuffer());
}

function check(code) {
  if (code < 0)
    throw new Error(engine.UTF8ToString(engine._cactus_last_error()));
}

async function initialize() {
  const [wasmBinary, weights] = await Promise.all([
    bytes("cactus.wasm"),
    bytes("mirage.cact"),
  ]);
  engine = await createCactus({ wasmBinary });
  const ptr = engine._malloc(weights.length);
  try {
    engine.HEAPU8.set(weights, ptr);
    check(engine._cactus_load(ptr, BigInt(weights.length)));
  } finally {
    engine._free(ptr);
  }
}

function analyze({ rgba, width, height, decision }) {
  const rgb = engine._malloc(width * height * 3);
  const out = engine._malloc(capacity);
  try {
    const heap = engine.HEAPU8;
    for (let i = 0, j = rgb; i < rgba.length; i += 4) {
      heap[j++] = rgba[i];
      heap[j++] = rgba[i + 1];
      heap[j++] = rgba[i + 2];
    }
    const settings = decision
      ? { form: { environment: { enum: ["indoors", "outdoors"] } } }
      : options;
    const start = performance.now();
    check(
      engine.ccall(
        "cactus_describe",
        "number",
        [
          "number",
          "number",
          "number",
          "string",
          "number",
          "number",
          "number",
          "number",
        ],
        [rgb, width, height, JSON.stringify(settings), 0, 0, out, capacity],
      ),
    );
    return {
      result: JSON.parse(engine.UTF8ToString(out)),
      elapsed: performance.now() - start,
    };
  } finally {
    engine._free(out);
    engine._free(rgb);
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "init") {
      await initialize();
      self.postMessage({ type: "ready" });
    } else {
      self.postMessage({
        type: "result",
        version: data.version,
        decision: data.decision,
        ...analyze(data),
      });
    }
  } catch (error) {
    self.postMessage({
      type: "error",
      version: data.version,
      message: error.message || String(error),
    });
  }
};
