// One worker owns the WASM heap. The page sends at most one frame at a time.
// Runtime assets load in-browser from Hugging Face (or ./runtime/ / Cache Storage).

const ENGINE =
  "https://huggingface.co/Cactus-Compute/cactus/resolve/1a028f5a3972b67dd8d8752f882113d475e7ec4c/releases/4.0.0/wasm/";
const WEIGHTS =
  "https://huggingface.co/Cactus-Compute/mirage/resolve/3d03cee88c0acbe4e71b94b567ab14e6e55f40c9/";
const CACHE_NAME = "mirage-runtime-v1";
const ASSETS = {
  "cactus.js": {
    url: ENGINE + "cactus.js",
    sha256: "bb61bcf0c48712bfb9cd0ade8f0748889dfde9944ac308220f42afbc605f82bc",
    bytes: 63150,
  },
  "cactus.wasm": {
    url: ENGINE + "cactus.wasm",
    sha256: "4198b30795ded7739fe6c9e80bf26d5a844767c081574d40c8dc0487cde8b4b6",
    bytes: 1241703,
  },
  "mirage.cact": {
    url: WEIGHTS + "mirage.cact",
    sha256: "4249a0f7515272ff76b9414bec17d7e7daf84b15b66c7fb4f17fce1e66f9f237",
    bytes: 21611043,
  },
};
const DOWNLOAD_TOTAL = Object.values(ASSETS).reduce(
  (sum, asset) => sum + asset.bytes,
  0,
);

let engine;
const capacity = 2 * 1024 * 1024;
const defaultOptions = {
  mask_format: "polygons",
  fields: ["bbox", "score", "mask"],
  max_objects: 8,
  max_text_lines: 8,
  max_tokens: 384,
};

function progress(detail) {
  self.postMessage({ type: "progress", ...detail });
}

function hex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function digest(bytes) {
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

async function readBody(response, expected, onBytes) {
  if (!response.body || !response.body.getReader) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    onBytes(buffer.byteLength, expected || buffer.byteLength);
    return buffer;
  }
  const total =
    expected ||
    Number(response.headers.get("Content-Length")) ||
    Number(response.headers.get("X-Linked-Size")) ||
    0;
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onBytes(loaded, total || loaded);
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function fetchRemote(url) {
  const response = await fetch(url, { mode: "cors", credentials: "omit" });
  if (!response.ok) throw new Error("Could not download " + url.split("/").pop());
  return response;
}

async function loadAsset(name, downloadedBefore) {
  const asset = ASSETS[name];
  const label = {
    "cactus.js": "Runtime script",
    "cactus.wasm": "WebAssembly engine",
    "mirage.cact": "Mirage weights",
  }[name];

  const report = (loadedInFile, totalInFile, source) => {
    const fileTotal = totalInFile || asset.bytes;
    const clamped = Math.min(loadedInFile, fileTotal);
    progress({
      phase: "download",
      asset: name,
      label,
      source,
      loaded: downloadedBefore + clamped,
      total: DOWNLOAD_TOTAL,
      fileLoaded: clamped,
      fileTotal,
    });
  };

  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(asset.url);
  if (cached) {
    const bytes = await readBody(cached, asset.bytes, (loaded, total) =>
      report(loaded, total, "cache"),
    );
    if ((await digest(bytes)) === asset.sha256) {
      report(asset.bytes, asset.bytes, "cache");
      return bytes;
    }
    await cache.delete(asset.url);
  }

  let response;
  let source = "network";
  try {
    const local = await fetch("./runtime/" + name, { cache: "no-cache" });
    if (local.ok) {
      response = local;
      source = "local";
    }
  } catch {
    /* fall through to Hugging Face */
  }
  if (!response) {
    response = await fetchRemote(asset.url);
    source = "network";
  }

  report(0, asset.bytes, source);
  const bytes = await readBody(response, asset.bytes, (loaded, total) =>
    report(loaded, total, source),
  );
  if ((await digest(bytes)) !== asset.sha256) {
    throw new Error("Checksum mismatch for " + name + ". Reload to retry.");
  }
  await cache.put(asset.url, new Response(bytes.slice(), {
    headers: {
      "Content-Type":
        name.endsWith(".wasm")
          ? "application/wasm"
          : name.endsWith(".js")
            ? "text/javascript"
            : "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
    },
  }));
  report(asset.bytes, asset.bytes, source);
  return bytes;
}

async function initialize() {
  progress({
    phase: "download",
    label: "Starting download",
    loaded: 0,
    total: DOWNLOAD_TOTAL,
  });

  let downloaded = 0;
  const scriptBytes = await loadAsset("cactus.js", downloaded);
  downloaded += ASSETS["cactus.js"].bytes;
  const wasmBinary = await loadAsset("cactus.wasm", downloaded);
  downloaded += ASSETS["cactus.wasm"].bytes;
  const weights = await loadAsset("mirage.cact", downloaded);

  progress({
    phase: "init",
    label: "Starting WebAssembly runtime",
    loaded: DOWNLOAD_TOTAL,
    total: DOWNLOAD_TOTAL,
  });

  const scriptUrl = URL.createObjectURL(
    new Blob([scriptBytes], { type: "text/javascript" }),
  );
  try {
    importScripts(scriptUrl);
  } finally {
    URL.revokeObjectURL(scriptUrl);
  }

  progress({
    phase: "init",
    label: "Loading Mirage into memory",
    loaded: DOWNLOAD_TOTAL,
    total: DOWNLOAD_TOTAL,
  });

  engine = await createCactus({ wasmBinary });
  const ptr = engine._malloc(weights.length);
  try {
    engine.HEAPU8.set(weights, ptr);
    check(engine._cactus_load(ptr, BigInt(weights.length)));
  } finally {
    engine._free(ptr);
  }

  progress({
    phase: "ready",
    label: "Model ready",
    loaded: DOWNLOAD_TOTAL,
    total: DOWNLOAD_TOTAL,
  });
}

function check(code) {
  if (code < 0)
    throw new Error(engine.UTF8ToString(engine._cactus_last_error()));
}

function analyze({ rgba, width, height, decision, options: frameOptions }) {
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
      : { ...defaultOptions, ...frameOptions };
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
