const $ = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];
const icons = {
  external: '<path d="M13 5h6v6m0-6-9 9"/><path d="M10 6H5v13h13v-5"/>',
  camera:
    '<rect x="3" y="6" width="13" height="12" rx="3"/><path d="m16 10 5-3v10l-5-3"/>',
  upload: '<path d="M12 15V3m-4 4 4-4 4 4M4 15v5h16v-5"/>',
  focus:
    '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/><circle cx="12" cy="12" r="2"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m4 17 5-6 4 4 3-3 4 5"/><circle cx="15" cy="8" r="1"/>',
  box: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="5 3"/>',
  mask: '<path d="m4 14 3-8 8-2 5 6-1 8-8 3zM6 15l7-9m-3 12 8-10m-3 11 4-5"/>',
  type: '<path d="M4 7V4h16v3m-8-3v16m-4 0h8"/>',
  wave: '<path d="M2 12h4l2-7 4 14 3-12 2 5h5"/>',
  chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
};
all("[data-icon]").forEach(
  (el) =>
    (el.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      icons[el.dataset.icon] +
      "</svg>"),
);

const stage = $("#stage"),
  plane = $("#plane"),
  still = $("#still"),
  video = $("#video");
const capture = document.createElement("canvas");
const ctx = capture.getContext("2d", { willReadFrequently: true });
const palette = [
  "#b7d892",
  "#83dac0",
  "#ffd789",
  "#97cfe7",
  "#eabe9f",
  "#c9b1ef",
];
const layers = { boxes: true, masks: false, text: false };
const settings = {
  fps: Number($("#fps").value) || 1,
  detail: Number($("#detail").value) || 45,
};
let version = 0,
  mode = "sample",
  stream,
  imageURL,
  ready = false,
  busy = false;
let timer,
  sourceReady = false,
  needsFrame = false,
  wantsDecision = false,
  failed = false;
let result,
  decision,
  tab = "overview",
  width = 0,
  height = 0,
  cameraRequest = 0;
let lastSample = $(".sample");
const worker = new Worker("./vision-worker.js?v=3");

function detailLabel(detail) {
  if (detail < 34) return "Fast";
  if (detail < 67) return "Balanced";
  return "Accurate";
}
function inferenceOptions(detail) {
  const t = Math.min(1, Math.max(0, detail / 100));
  return {
    mask_format: "polygons",
    fields: ["bbox", "score", "mask"],
    max_objects: Math.round(4 + t * 12),
    max_text_lines: Math.round(4 + t * 12),
    max_tokens: Math.round(192 + t * 576),
  };
}
function captureMaxSide(detail) {
  const t = Math.min(1, Math.max(0, detail / 100));
  return Math.round(256 + t * 256);
}
function syncTuneLabels() {
  $("#fps-val").textContent =
    (Number.isInteger(settings.fps) ? settings.fps : settings.fps.toFixed(1)) +
    " /s";
  const opts = inferenceOptions(settings.detail);
  $("#detail-val").textContent =
    detailLabel(settings.detail) +
    " · " +
    opts.max_tokens +
    " tok · " +
    captureMaxSide(settings.detail) +
    "px";
}
function queueFrame() {
  if (!ready || !sourceReady || failed) return;
  needsFrame = true;
  if (!busy) pump();
}
syncTuneLabels();

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function notify(message = "") {
  $("#notice").hidden = !message;
  $("#notice").textContent = message;
}
function status(message, kind = "") {
  if ($("#status").textContent !== message) $("#status").textContent = message;
  $("#status-dot").className = "dot " + kind;
}
function formatBytes(n) {
  if (!n) return "0 B";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + " KB";
  return (n / (1024 * 1024)).toFixed(1) + " MB";
}
function setBootProgress({ label, loaded = 0, total = 0, phase, source }) {
  const boot = $("#boot");
  if (!boot || boot.classList.contains("is-done")) return;
  const pct = total
    ? Math.min(100, Math.round((loaded / total) * 100))
    : phase === "init" || phase === "ready"
      ? 100
      : 0;
  $("#boot-step").textContent =
    label ||
    (phase === "init" ? "Initializing model…" : "Downloading runtime…");
  $("#boot-fill").style.width = pct + "%";
  $("#boot-bar").setAttribute("aria-valuenow", pct);
  $("#boot-pct").textContent = pct + "%";
  if (total) {
    const where =
      source === "cache" ? " · cached" : source === "local" ? " · local" : "";
    $("#boot-bytes").textContent =
      formatBytes(loaded) + " / " + formatBytes(total) + where;
  }
  status(
    phase === "init" ? "Initializing model" : "Downloading model",
    "busy",
  );
}
function finishBoot() {
  const boot = $("#boot");
  if (!boot || boot.classList.contains("is-done")) return;
  $("#boot-step").textContent = "Model ready";
  $("#boot-fill").style.width = "100%";
  $("#boot-bar").setAttribute("aria-valuenow", 100);
  $("#boot-pct").textContent = "100%";
  boot.classList.add("is-done");
  boot.setAttribute("aria-busy", "false");
}
function layoutPlane() {
  if (!width || !height) return;
  const scale = Math.min(
    stage.clientWidth / width,
    stage.clientHeight / height,
  );
  plane.style.width = width * scale + "px";
  plane.style.height = height * scale + "px";
}
new ResizeObserver(layoutPlane).observe(stage);
function svgNode(tag, attributes) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attributes).forEach(([key, value]) =>
    el.setAttribute(key, value),
  );
  return el;
}
function draw() {
  const svg = $("#overlay"),
    labels = $("#labels");
  const occupied = [];
  svg.replaceChildren();
  labels.replaceChildren();
  function box(item, color, label) {
    if (!Array.isArray(item.bbox)) return;
    const [x, y, right, bottom] = item.bbox;
    svg.append(
      svgNode("rect", {
        x,
        y,
        width: Math.max(0, right - x),
        height: Math.max(0, bottom - y),
        fill: "none",
        stroke: color,
        "stroke-width": 1.5,
        "vector-effect": "non-scaling-stroke",
      }),
    );
    const tag = element("span", "box-label", label);
    tag.style.background = color;
    if (x > 760) tag.style.right = (1000 - right) / 10 + "%";
    else tag.style.left = x / 10 + "%";
    tag.style.top = y / 10 + "%";
    labels.append(tag);
    // Stack labels whose boxes begin in the same corner.
    let bounds = tag.getBoundingClientRect();
    for (const other of occupied.slice().sort((a, b) => a.top - b.top)) {
      if (
        bounds.left < other.right &&
        bounds.right > other.left &&
        bounds.top < other.bottom &&
        bounds.bottom > other.top
      ) {
        tag.style.top =
          Math.min(
            labels.clientHeight - tag.offsetHeight,
            tag.offsetTop + other.bottom - bounds.top + 1,
          ) + "px";
        bounds = tag.getBoundingClientRect();
      }
    }
    occupied.push(bounds);
  }
  (result?.objects || []).forEach((item, index) => {
    const color = palette[index % palette.length];
    if (layers.masks)
      (item.mask || []).forEach((ring) => {
        if (ring.length < 6) return;
        svg.append(
          svgNode("polygon", {
            points: ring.join(" "),
            fill: color,
            opacity: 0.42,
          }),
        );
      });
    if (layers.boxes) box(item, color, item.name);
  });
  if (layers.text)
    (result?.text || []).forEach((item) =>
      box(item, "#ffb474", item.string || "text"),
    );
}
function section(title, count) {
  const el = element("div", "section");
  const header = element("h3", "micro report-title", title);
  if (count !== undefined) header.append(element("span", "badge", count));
  el.append(header);
  $("#report").append(el);
  return el;
}
function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function renderScene(scene) {
  const panel = section("SCENE DESCRIPTION");
  const setting =
    { indoor: "Indoor scene", outdoor: "Outdoor scene" }[scene.setting] ||
    scene.setting;
  if (setting) panel.append(element("p", "description", capitalize(setting)));
  const details = element("dl", "scene-details");
  for (const [key, value] of Object.entries(scene)) {
    if (key === "setting" || !value) continue;
    details.append(
      element("dt", "", capitalize(key.replaceAll("_", " "))),
      element("dd", "", String(value)),
    );
  }
  if (details.children.length) panel.append(details);
  if (!setting && !details.children.length)
    panel.append(element("p", "empty", "No scene description returned."));
}
function render() {
  const report = $("#report");
  const scroll = report.scrollTop;
  report.replaceChildren();
  if (tab === "decision") {
    const panel = section("ENVIRONMENT");
    panel.append(
      element("p", "description", "Is this scene indoors or outdoors?"),
    );
    panel.append(
      element(
        "p",
        "detail",
        "Ask Mirage to score both choices on the current frame.",
      ),
    );
    if (decision) {
      panel.append(
        element(
          "h3",
          "decision-value",
          !decision.value || decision.value === "-"
            ? "Undetermined"
            : decision.value,
        ),
      );
      Object.entries(decision.probabilities || {}).forEach(([name, prob]) =>
        panel.append(
          element(
            "div",
            "ocr-line",
            (name === "-" ? "Undetermined" : capitalize(name)) +
              " · " +
              Math.round(prob * 100) +
              "%",
          ),
        ),
      );
    }
    const btn = element(
      "button",
      "run",
      wantsDecision ? "Analyzing frame…" : "Analyze frame",
    );
    btn.disabled = !ready || !sourceReady || wantsDecision || failed;
    btn.onclick = () => {
      wantsDecision = true;
      render();
      pump();
    };
    panel.append(btn);
  } else if (!result) {
    report.append(
      element(
        "p",
        "empty",
        failed
          ? "Analysis unavailable. See the message above."
          : "Waiting for the first frame…",
      ),
    );
  } else if (tab === "json") {
    report.append(element("pre", "json-view", JSON.stringify(result, null, 2)));
  } else if (tab === "ocr") {
    const lines = result.text || [],
      panel = section("RECOGNIZED TEXT", lines.length);
    if (!lines.length)
      panel.append(element("p", "empty", "No text detected in this frame."));
    lines.forEach((line) =>
      panel.append(element("div", "ocr-line", line.string)),
    );
  } else {
    renderScene(result.scene || {});
    const objects = result.objects || [],
      panel = section("DETECTED OBJECTS", objects.length);
    if (!objects.length)
      panel.append(element("p", "empty", "No objects detected in this frame."));
    objects.forEach((obj, index) => {
      const row = element("div", "obj-row");
      const swatch = element("b", "swatch"),
        bar = element("span", "bar");
      const percent = Math.round((obj.score || 0) * 100);
      swatch.style.background = palette[index % palette.length];
      const fill = element("b");
      fill.style.width = percent + "%";
      bar.append(fill);
      row.append(
        swatch,
        element("span", "", capitalize(obj.name)),
        bar,
        element("span", "score", percent + "%"),
      );
      panel.append(row);
    });
    if (result.relations?.length) {
      const names = new Map(
        [...objects, ...(result.regions || [])].map((o) => [o.id, o.name]),
      );
      const panel = section("RELATIONS");
      for (const r of result.relations)
        panel.append(
          element(
            "div",
            "ocr-line",
            [
              names.get(r.subject) || r.subject,
              r.predicate.replaceAll("_", " "),
              names.get(r.object) || r.object,
            ].join(" "),
          ),
        );
    }
  }
  report.scrollTop = scroll;
}
function pump() {
  clearTimeout(timer);
  if (!ready || busy || !sourceReady || failed || document.hidden) return;
  if (!wantsDecision && !needsFrame && mode !== "camera") return;
  const isDecision = wantsDecision;
  if (!isDecision) needsFrame = false;
  const maxSide = captureMaxSide(settings.detail);
  const scale = Math.min(1, maxSide / Math.max(width, height));
  capture.width = Math.max(1, Math.round(width * scale));
  capture.height = Math.max(1, Math.round(height * scale));
  try {
    ctx.drawImage(
      mode === "camera" ? video : still,
      0,
      0,
      capture.width,
      capture.height,
    );
    const { data: rgba } = ctx.getImageData(
      0,
      0,
      capture.width,
      capture.height,
    );
    worker.postMessage(
      {
        version,
        decision: isDecision,
        rgba,
        width: capture.width,
        height: capture.height,
        options: isDecision ? undefined : inferenceOptions(settings.detail),
      },
      [rgba.buffer],
    );
    busy = true;
    if (!result || isDecision) status("Analyzing frame", "busy");
  } catch (error) {
    analysisError(error.message);
  }
}
function analysisError(message) {
  failed = true;
  wantsDecision = false;
  status("Analysis error", "error");
  notify(message);
  finishBoot();
  render();
}
worker.onmessage = ({ data }) => {
  if (data.type === "progress") {
    setBootProgress(data);
    return;
  }
  if (data.type === "ready") {
    ready = true;
    finishBoot();
    status("Model ready");
    render();
    pump();
    return;
  }
  busy = false;
  if (data.version !== undefined && data.version !== version) {
    pump();
    return;
  }
  if (data.type === "error") {
    analysisError(data.message);
    return;
  }
  if (data.decision) {
    decision = data.result.form?.environment;
    wantsDecision = false;
  } else {
    result = data.result;
    draw();
  }
  render();
  status(mode === "camera" ? "Live inference" : "Frame analyzed");
  $("#timing").textContent = (data.elapsed / 1000).toFixed(2) + " s";
  if (wantsDecision || needsFrame) pump();
  else if (mode === "camera")
    timer = setTimeout(pump, Math.max(0, 1000 / settings.fps));
};
worker.onerror = () => {
  ready = false;
  busy = false;
  analysisError(
    "The vision worker could not start. Reload this page, or check that your browser supports WebAssembly.",
  );
};
setBootProgress({
  phase: "download",
  label: "Preparing on-device runtime…",
  loaded: 0,
  total: 0,
});
worker.postMessage({ type: "init" });

function resetSource(nextMode, name) {
  version++;
  clearTimeout(timer);
  if (stream) stream.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
  if (imageURL) URL.revokeObjectURL(imageURL);
  imageURL = null;
  mode = nextMode;
  sourceReady = false;
  needsFrame = true;
  failed = false;
  result = null;
  decision = null;
  wantsDecision = false;
  width = height = 0;
  notify();
  draw();
  render();
  $("#source-name").textContent = name;
  $("#resolution").textContent = "—";
  $("#timing").textContent = "";
  status(ready ? "Waiting for frame" : "Loading model", "busy");
  $("#feed").lastChild.textContent = {
    sample: " SAMPLE IMAGE",
    upload: " STILL IMAGE",
    camera: " LIVE CAMERA",
  }[mode];
  $("#camera span").textContent =
    mode === "camera" ? "Stop webcam" : "Start webcam";
  $("#camera").disabled = false;
  still.hidden = mode === "camera";
  video.hidden = !still.hidden;
  all(".sample").forEach((b) =>
    b.setAttribute(
      "aria-pressed",
      String(mode === "sample" && b === lastSample),
    ),
  );
}
function frameReady(w, h) {
  if (!w || !h) return;
  width = w;
  height = h;
  sourceReady = true;
  $("#resolution").textContent = w + " × " + h;
  layoutPlane();
  render();
  pump();
}
function showImage(file, sample) {
  cameraRequest++;
  if (sample) lastSample = sample;
  const name = file ? file.name : sample.textContent.trim();
  resetSource(file ? "upload" : "sample", name);
  const token = version;
  still.alt = name;
  still.onload = () => {
    if (token === version) frameReady(still.naturalWidth, still.naturalHeight);
  };
  still.onerror = () => {
    if (token === version)
      analysisError(
        "Could not open this image. Choose a JPEG, PNG, or WebP file.",
      );
  };
  still.src = file
    ? (imageURL = URL.createObjectURL(file))
    : sample.dataset.src;
}
async function startCamera() {
  if (mode === "camera") {
    showImage(null, lastSample);
    return;
  }
  const request = ++cameraRequest;
  let acquired;
  $("#camera").disabled = true;
  $("#camera span").textContent = "Connecting…";
  notify();
  try {
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error("Webcam access requires localhost or HTTPS.");
    acquired = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    if (request !== cameraRequest) {
      acquired.getTracks().forEach((t) => t.stop());
      return;
    }
    resetSource("camera", "Webcam");
    stream = acquired;
    acquired.getVideoTracks()[0].onended = () => {
      if (stream === acquired) {
        showImage(null, lastSample);
        notify("Webcam disconnected. Showing the sample image.");
      }
    };
    video.srcObject = stream;
    await video.play();
    if (request === cameraRequest)
      frameReady(video.videoWidth, video.videoHeight);
  } catch (error) {
    acquired?.getTracks().forEach((t) => t.stop());
    if (request !== cameraRequest) return;
    if (mode === "camera") showImage(null, lastSample);
    notify(
      {
        NotAllowedError:
          "Webcam permission was declined. Allow camera access in your browser, or choose an image.",
        NotFoundError: "No webcam found. Connect a camera or choose an image.",
        NotReadableError:
          "The webcam is in use or unavailable. Close other camera apps and try again.",
      }[error.name] || error.message,
    );
    $("#camera").disabled = false;
    $("#camera span").textContent = "Start webcam";
  }
}
video.onresize = () => {
  if (mode === "camera" && sourceReady)
    frameReady(video.videoWidth, video.videoHeight);
};
all(".sample").forEach((b) => (b.onclick = () => showImage(null, b)));
$("#camera").onclick = startCamera;
$("#upload").onclick = () => $("#file").click();
$("#file").onchange = (e) => {
  const file = e.target.files[0];
  if (file) showImage(file);
  e.target.value = "";
};
all("[data-layer]").forEach(
  (b) =>
    (b.onclick = () => {
      const key = b.dataset.layer;
      layers[key] = !layers[key];
      b.setAttribute("aria-pressed", layers[key]);
      draw();
    }),
);
let detailTimer;
$("#fps").addEventListener("input", (e) => {
  settings.fps = Number(e.target.value);
  syncTuneLabels();
  if (mode === "camera" && ready && !busy && !failed) {
    clearTimeout(timer);
    timer = setTimeout(pump, Math.max(0, 1000 / settings.fps));
  }
});
$("#detail").addEventListener("input", (e) => {
  settings.detail = Number(e.target.value);
  syncTuneLabels();
  clearTimeout(detailTimer);
  if (mode === "camera") return;
  detailTimer = setTimeout(queueFrame, 250);
});
all("[data-tab]").forEach(
  (b) =>
    (b.onclick = () => {
      tab = b.dataset.tab;
      all("[data-tab]").forEach((t) => t.setAttribute("aria-pressed", t === b));
      render();
      $("#report").scrollTop = 0;
    }),
);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) pump();
});
window.addEventListener("pagehide", () => {
  cameraRequest++;
  if (stream) showImage(null, lastSample);
});
showImage(null, lastSample);
