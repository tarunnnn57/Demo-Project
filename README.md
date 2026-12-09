# Air Canvas

Draw in the air with your hand, using only a webcam and a browser.

**Live demo: https://tarunnnn57.github.io/air-canvas/** (allow camera access when asked)

Air Canvas runs MediaPipe hand tracking on the live camera feed, recognises simple hand gestures in real time, and turns your index finger into a brush. Everything runs client-side in plain JavaScript: no backend, no framework, no build step.

## Gestures

| Gesture | Action |
|---|---|
| ☝️ Index finger up | Draw |
| ✌️ Index + middle up, or open palm | Move the cursor without drawing |
| ✊ Fist / anything else | Idle |

## Features

- Color palette, adjustable brush size, glow effect and rainbow mode
- Eraser, 30-step undo, clear canvas
- Save your drawing as an image
- Mirror the camera, or hide it and draw on a blank canvas

## How it works

- **Hand tracking:** MediaPipe Hands returns 21 normalised landmarks per frame. These are mapped to canvas pixels, flipping x when the view is mirrored.
- **Gesture detection:** a finger counts as extended when its tip is above its PIP joint. The thumb moves sideways, so it is checked by its horizontal distance from the wrist instead. The combination of extended fingers selects draw, move or idle.
- **Smoothing:** raw landmarks jitter between frames, so the fingertip position is averaged over the last few frames before drawing.
- **Two canvases:** strokes go on a drawing canvas, and the cursor is redrawn every frame on a separate overlay canvas, so the cursor never smears into the drawing.
- **Undo:** before each stroke, a snapshot of the drawing canvas (`getImageData`) is pushed onto a stack capped at 30 entries.

## Run locally

The camera API needs a secure context, so serve the folder over `localhost` rather than opening the file directly:

```bash
git clone https://github.com/tarunnnn57/air-canvas.git
cd air-canvas
python3 -m http.server 8000
# open http://localhost:8000
```

## Tech

JavaScript, HTML5 Canvas, CSS, [MediaPipe Hands](https://developers.google.com/mediapipe)
