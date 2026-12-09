# Mirage Vision Lab

A live webcam playground for [Cactus Compute’s Mirage](https://cactuscompute.com/blog/mirage). Open the static site in a browser: it downloads the released 2-bit model, shows load progress, and runs inference in a worker. Camera frames, uploads, and predictions stay on-device.

## Run locally

With Python 3.9+ installed, from this repository:

```sh
python3 run.py
```

Open **http://localhost:8000** in a recent desktop browser with WebAssembly SIMD support. Use `python3 run.py --port 8080` for another port. Press Ctrl+C to stop.

On first visit the page fetches the [Cactus 4.0.0 WebAssembly runtime](https://huggingface.co/Cactus-Compute/cactus/tree/v4.0.0/releases/4.0.0/wasm) and [Mirage weights](https://huggingface.co/Cactus-Compute/mirage) (~22 MiB), verifies SHA-256 hashes, and stores them in the browser cache for later loads—including offline after that first fetch. No API key, Python packages, or build step are required.

Optional: `python3 run.py --prefetch` mirrors the same files into `public/runtime/` so the page can load them from the static host instead of Hugging Face (useful for air-gapped demos).

## GitHub Pages

This repo deploys `public/` with GitHub Actions (`.github/workflows/pages.yml`).

1. In the repo on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Push to `main` (or run the **Deploy GitHub Pages** workflow manually).
3. Open **https://hirusha-adi.github.io/cactus-mirage-live-demo/**.

The first visit still downloads the model from Hugging Face (~22 MiB) in the browser. Webcam works over the Pages HTTPS URL.

## Static hosting

Serve the `public/` directory as a static site (Netlify, nginx, `python3 -m http.server`, etc.). Use HTTPS for webcam access and serve `.wasm` as `application/wasm` when you ship a local `runtime/` copy.

## Try it

1. Wait for the load screen to finish (progress bar for download + model init).
2. Under **Processing**, set **Analysis rate** (webcam frames per second) and **Detail** (tokens and input size per frame; Accurate is slower and richer).
3. Select **Start webcam** and grant camera access. The preview runs continuously while Mirage analyzes one frame at a time. Inference speed depends on the device. Overlays describe the last analyzed frame and can lag behind motion.
4. Switch **Boxes**, **Masks**, and **Text** on or off. **Overview** shows scene details, scored detections, and any object relationships. **OCR** shows recognized writing. **JSON** exposes the full scene result.
5. In **Decision**, select **Analyze frame** to score *indoors* and *outdoors* on the current frame. The displayed decision stays until you request another or change inputs.
6. Select **Stop webcam**, a sample, or **Open image** to switch to a still. Switching away from the webcam releases the camera. The **Street sign** sample is a good place to try OCR.

## Sample images

- [Workspace photograph on Unsplash](https://images.unsplash.com/photo-1497215728101-856f4ea42174)
- [COCO image 231049, used in the Mirage article](https://cactuscompute.com/mirage/coco-231049.jpg)
- [Coffee photograph on Unsplash](https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd)
