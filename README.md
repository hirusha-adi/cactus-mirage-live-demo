# Mirage Vision Lab

A live webcam playground for [Cactus Compute’s Mirage](https://cactuscompute.com/blog/mirage). It opens with a sample photo and runs the released 2-bit model in a browser worker. Camera frames, uploads, and predictions stay in the browser.

## Run locally

With Python 3.9+ installed, run the following from this repository.

```sh
python3 run.py
```

Open **http://localhost:8000** in a recent desktop browser with WebAssembly SIMD support. Use `python3 run.py --port 8080` to select another port. Press Ctrl+C to stop the server.

The first launch downloads the [Cactus 4.0.0 WebAssembly runtime](https://huggingface.co/Cactus-Compute/cactus/tree/v4.0.0/releases/4.0.0/wasm) and [Mirage weights](https://huggingface.co/Cactus-Compute/mirage) into `public/runtime/` (about 22 MiB together). The launcher verifies their SHA-256 hashes and reuses them on later runs, including offline. No API key, Python packages, or build step are required.

## Try it

1. Select **Start webcam** and grant camera access. The preview runs continuously while Mirage analyzes one frame at a time. Inference speed depends on the device. Overlays describe the last analyzed frame and can lag behind motion.
2. Switch **Boxes**, **Masks**, and **Text** on or off. **Overview** shows scene details, scored detections, and any object relationships. **OCR** shows recognized writing. **JSON** exposes the full scene result.
3. In **Decision**, select **Analyze frame** to score *indoors* and *outdoors* on the current frame. The displayed decision stays until you request another or change inputs.
4. Select **Stop webcam**, a sample, or **Open image** to switch to a still. Switching away from the webcam releases the camera. The **Street sign** sample is a good place to try OCR.

The launcher binds to the local machine. If you serve the prepared `public/` directory elsewhere, use HTTPS for webcam access and serve `.wasm` as `application/wasm`.

## Sample images

- [Workspace photograph on Unsplash](https://images.unsplash.com/photo-1497215728101-856f4ea42174)
- [COCO image 231049, used in the Mirage article](https://cactuscompute.com/mirage/coco-231049.jpg)
- [Coffee photograph on Unsplash](https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd)
