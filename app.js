/**
 * Air Canvas — Draw with your hands in real time
 * Uses MediaPipe Hands for finger tracking and HTML5 Canvas for drawing.
 *
 * Gestures:
 *   ☝️  Index finger only  → DRAW
 *   ✌️  Index + middle      → MOVE (pointer without drawing)
 *   ✊  Fist / no fingers   → IDLE
 */

// ============================
//  DOM References
// ============================
const splashScreen = document.getElementById('splash-screen');
const startBtn = document.getElementById('start-btn');
const appEl = document.getElementById('app');
const loadingOverlay = document.getElementById('loading-overlay');

const video = document.getElementById('camera-feed');
const drawingCanvas = document.getElementById('drawing-canvas');
const cursorCanvas = document.getElementById('cursor-canvas');
const drawCtx = drawingCanvas.getContext('2d');
const cursorCtx = cursorCanvas.getContext('2d');

const handStatus = document.getElementById('hand-status');
const statusDot = handStatus.querySelector('.status-dot');
const statusText = document.getElementById('status-text');
const gestureIndicator = document.getElementById('gesture-indicator');
const gestureIcon = document.getElementById('gesture-icon');
const gestureLabel = document.getElementById('gesture-label');

const colorBtns = document.querySelectorAll('.color-btn');
const brushSizeSlider = document.getElementById('brush-size');
const brushSizeLabel = document.getElementById('brush-size-label');
const glowToggle = document.getElementById('glow-toggle');
const eraserBtn = document.getElementById('eraser-btn');
const undoBtn = document.getElementById('undo-btn');
const clearBtn = document.getElementById('clear-btn');
const saveBtn = document.getElementById('save-btn');
const mirrorBtn = document.getElementById('mirror-btn');
const hideCameraBtn = document.getElementById('hide-camera-btn');

// ============================
//  State
// ============================
let currentColor = '#FF3B6F';
let brushSize = 6;
let isGlowEnabled = true;
let isEraserMode = false;
let isMirrored = true;
let isCameraHidden = false;
let isDrawing = false;

let prevPoint = null;
let currentGesture = 'idle'; // 'draw' | 'move' | 'idle'

// Undo stack – stores canvas snapshots
const undoStack = [];
const MAX_UNDO = 30;

// Rainbow color state
let rainbowHue = 0;
let isRainbowMode = false;

// Smoothing
const smoothingBuffer = [];
const SMOOTHING_WINDOW = 3;

// ============================
//  Utilities
// ============================

/** Show a brief toast notification */
function showToast(message, duration = 2000) {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('out');
    toast.addEventListener('animationend', () => toast.remove());
  }, duration);
}

/** Save current canvas state for undo */
function saveUndoState() {
  if (undoStack.length >= MAX_UNDO) undoStack.shift();
  undoStack.push(drawCtx.getImageData(0, 0, drawingCanvas.width, drawingCanvas.height));
}

/** Resize all canvases to fill the container */
function resizeCanvases() {
  const container = document.getElementById('canvas-container');
  const w = container.clientWidth;
  const h = container.clientHeight;

  // Save current drawing
  let savedData = null;
  if (drawingCanvas.width > 0 && drawingCanvas.height > 0) {
    savedData = drawCtx.getImageData(0, 0, drawingCanvas.width, drawingCanvas.height);
  }

  drawingCanvas.width = w;
  drawingCanvas.height = h;
  cursorCanvas.width = w;
  cursorCanvas.height = h;

  // Restore drawing (best-effort)
  if (savedData) {
    drawCtx.putImageData(savedData, 0, 0);
  }
}

/** Convert normalized MediaPipe coords to canvas pixel coords */
function toCanvasCoords(landmark) {
  const x = isMirrored ? (1 - landmark.x) : landmark.x;
  return {
    x: x * drawingCanvas.width,
    y: landmark.y * drawingCanvas.height,
  };
}

/** Smooth a point using a running average */
function smoothPoint(pt) {
  smoothingBuffer.push(pt);
  if (smoothingBuffer.length > SMOOTHING_WINDOW) smoothingBuffer.shift();
  const avg = { x: 0, y: 0 };
  for (const p of smoothingBuffer) {
    avg.x += p.x;
    avg.y += p.y;
  }
  avg.x /= smoothingBuffer.length;
  avg.y /= smoothingBuffer.length;
  return avg;
}

/** Determine if a finger is extended based on landmarks */
function isFingerExtended(landmarks, fingerTip, fingerPip) {
  // A finger is extended when its tip is further from the wrist than its PIP joint
  const tipY = landmarks[fingerTip].y;
  const pipY = landmarks[fingerPip].y;
  return tipY < pipY;  // In image coords, lower y = higher on screen
}

/** Check if thumb is extended */
function isThumbExtended(landmarks) {
  // Thumb: tip(4) vs IP(3) - check x distance from palm for horizontal movement
  const tipX = landmarks[4].x;
  const ipX = landmarks[3].x;
  const wristX = landmarks[0].x;
  // Thumb is extended if tip is further from palm center than IP
  return Math.abs(tipX - wristX) > Math.abs(ipX - wristX);
}

/** Detect the current hand gesture */
function detectGesture(landmarks) {
  const indexUp = isFingerExtended(landmarks, 8, 6);    // Index
  const middleUp = isFingerExtended(landmarks, 12, 10); // Middle
  const ringUp = isFingerExtended(landmarks, 16, 14);   // Ring
  const pinkyUp = isFingerExtended(landmarks, 20, 18);  // Pinky

  // ☝️ Only index finger up → DRAW
  if (indexUp && !middleUp && !ringUp && !pinkyUp) {
    return 'draw';
  }

  // ✌️ Index + middle up → MOVE
  if (indexUp && middleUp && !ringUp && !pinkyUp) {
    return 'move';
  }

  // All up or most up → MOVE (open palm)
  if (indexUp && middleUp && ringUp) {
    return 'move';
  }

  // Everything else (fist, etc.) → IDLE
  return 'idle';
}

/** Get rainbow color that cycles over time */
function getRainbowColor() {
  rainbowHue = (rainbowHue + 2) % 360;
  return `hsl(${rainbowHue}, 100%, 60%)`;
}

// ============================
//  Drawing Functions
// ============================

/** Draw a smooth line segment between two points */
function drawLine(from, to, color, size) {
  drawCtx.save();
  drawCtx.lineCap = 'round';
  drawCtx.lineJoin = 'round';
  drawCtx.lineWidth = size;

  if (isEraserMode) {
    drawCtx.globalCompositeOperation = 'destination-out';
    drawCtx.strokeStyle = 'rgba(0,0,0,1)';
    drawCtx.lineWidth = size * 3;
  } else {
    drawCtx.globalCompositeOperation = 'source-over';
    drawCtx.strokeStyle = color;

    if (isGlowEnabled) {
      drawCtx.shadowColor = color;
      drawCtx.shadowBlur = size * 2.5;
    }
  }

  drawCtx.beginPath();
  drawCtx.moveTo(from.x, from.y);
  drawCtx.lineTo(to.x, to.y);
  drawCtx.stroke();
  drawCtx.restore();
}

/** Draw the cursor ring on the cursor canvas */
function drawCursor(point, gesture) {
  cursorCtx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);

  const color = isEraserMode
    ? '#FFD60A'
    : (isRainbowMode ? `hsl(${rainbowHue}, 100%, 60%)` : currentColor);

  const radius = isEraserMode ? brushSize * 1.5 : brushSize;

  // Outer ring
  cursorCtx.beginPath();
  cursorCtx.arc(point.x, point.y, radius + 8, 0, Math.PI * 2);
  cursorCtx.strokeStyle = gesture === 'draw'
    ? color
    : 'rgba(255, 255, 255, 0.5)';
  cursorCtx.lineWidth = 2;
  cursorCtx.stroke();

  // Inner dot when drawing
  if (gesture === 'draw') {
    cursorCtx.beginPath();
    cursorCtx.arc(point.x, point.y, 3, 0, Math.PI * 2);
    cursorCtx.fillStyle = color;
    cursorCtx.fill();

    // Glow effect on cursor
    if (isGlowEnabled && !isEraserMode) {
      cursorCtx.beginPath();
      cursorCtx.arc(point.x, point.y, radius + 16, 0, Math.PI * 2);
      cursorCtx.strokeStyle = color.replace(')', ', 0.2)').replace('rgb', 'rgba').replace('hsl', 'hsla');
      if (!cursorCtx.strokeStyle.includes('a(')) {
        // For hex colors, just use a transparent version
        cursorCtx.strokeStyle = color;
        cursorCtx.globalAlpha = 0.2;
      }
      cursorCtx.lineWidth = 1;
      cursorCtx.stroke();
      cursorCtx.globalAlpha = 1;
    }
  }

  // Crosshair for eraser
  if (isEraserMode) {
    const r = radius + 8;
    cursorCtx.strokeStyle = '#FFD60A';
    cursorCtx.lineWidth = 1.5;
    cursorCtx.beginPath();
    cursorCtx.moveTo(point.x - r - 4, point.y);
    cursorCtx.lineTo(point.x - r + 4, point.y);
    cursorCtx.moveTo(point.x + r - 4, point.y);
    cursorCtx.lineTo(point.x + r + 4, point.y);
    cursorCtx.moveTo(point.x, point.y - r - 4);
    cursorCtx.lineTo(point.x, point.y - r + 4);
    cursorCtx.moveTo(point.x, point.y + r - 4);
    cursorCtx.lineTo(point.x, point.y + r + 4);
    cursorCtx.stroke();
  }
}

/** Update the gesture indicator UI */
function updateGestureUI(gesture) {
  if (gesture === currentGesture) return;
  currentGesture = gesture;

  gestureIndicator.classList.remove('hidden', 'drawing', 'moving', 'erasing');

  if (gesture === 'draw') {
    if (isEraserMode) {
      gestureIcon.textContent = '🧽';
      gestureLabel.textContent = 'Erasing';
      gestureIndicator.classList.add('erasing');
    } else {
      gestureIcon.textContent = '☝️';
      gestureLabel.textContent = 'Drawing';
      gestureIndicator.classList.add('drawing');
    }
  } else if (gesture === 'move') {
    gestureIcon.textContent = '✌️';
    gestureLabel.textContent = 'Moving';
    gestureIndicator.classList.add('moving');
  } else {
    gestureIndicator.classList.add('hidden');
  }
}

// ============================
//  MediaPipe Hand Processing
// ============================

function onResults(results) {
  // Update status
  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    statusDot.className = 'status-dot active';
    statusText.textContent = 'Hand detected';

    const landmarks = results.multiHandLandmarks[0];
    const gesture = detectGesture(landmarks);

    // Index finger tip = landmark 8
    const indexTip = toCanvasCoords(landmarks[8]);
    const smoothed = smoothPoint(indexTip);

    updateGestureUI(gesture);
    drawCursor(smoothed, gesture);

    if (gesture === 'draw') {
      if (!isDrawing) {
        // Just started drawing – save undo state
        saveUndoState();
        isDrawing = true;
        prevPoint = smoothed;
      }

      if (prevPoint) {
        const color = isRainbowMode ? getRainbowColor() : currentColor;
        drawLine(prevPoint, smoothed, color, brushSize);
      }
      prevPoint = smoothed;
    } else {
      // Not drawing – reset
      if (isDrawing) {
        isDrawing = false;
      }
      prevPoint = null;
      smoothingBuffer.length = 0;
    }
  } else {
    // No hand
    statusDot.className = 'status-dot detecting';
    statusText.textContent = 'Detecting hand...';
    updateGestureUI('idle');
    cursorCtx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);
    prevPoint = null;
    isDrawing = false;
    smoothingBuffer.length = 0;
  }
}

// ============================
//  Initialization
// ============================

async function initApp() {
  // Show loading
  splashScreen.style.display = 'none';
  appEl.classList.remove('hidden');
  loadingOverlay.classList.remove('hidden');

  // Resize canvases
  resizeCanvases();
  window.addEventListener('resize', resizeCanvases);

  try {
    // Start camera
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
  } catch (err) {
    loadingOverlay.classList.add('hidden');
    showToast('❌ Camera access denied. Please allow camera permissions.', 5000);
    console.error('Camera error:', err);
    return;
  }

  // Initialize MediaPipe Hands
  const hands = new Hands({
    locateFile: (file) => {
      return `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`;
    },
  });

  hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.7,
    minTrackingConfidence: 0.6,
  });

  hands.onResults(onResults);

  // Use MediaPipe Camera utility for continuous frame processing
  const camera = new Camera(video, {
    onFrame: async () => {
      await hands.send({ image: video });
    },
    width: 1280,
    height: 720,
  });

  await camera.start();

  // Hide loading
  loadingOverlay.classList.add('hidden');
  showToast('🎨 Air Canvas ready! Point your index finger to draw.');
}

// ============================
//  Event Listeners
// ============================

// Start button
startBtn.addEventListener('click', initApp);

// Color selection
colorBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    colorBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    const color = btn.dataset.color;
    if (color === 'rainbow') {
      isRainbowMode = true;
      currentColor = '#FF3B6F';
    } else {
      isRainbowMode = false;
      currentColor = color;
    }

    // Deactivate eraser when picking color
    if (isEraserMode) {
      isEraserMode = false;
      eraserBtn.classList.remove('eraser-active');
      showToast('🖌️ Brush mode');
    }
  });
});

// Brush size
brushSizeSlider.addEventListener('input', (e) => {
  brushSize = parseInt(e.target.value, 10);
  brushSizeLabel.textContent = brushSize;
});

// Glow toggle
glowToggle.addEventListener('click', () => {
  isGlowEnabled = !isGlowEnabled;
  glowToggle.classList.toggle('active', isGlowEnabled);
  showToast(isGlowEnabled ? '✨ Glow ON' : '💡 Glow OFF');
});

// Eraser
eraserBtn.addEventListener('click', () => {
  isEraserMode = !isEraserMode;
  eraserBtn.classList.toggle('eraser-active', isEraserMode);
  showToast(isEraserMode ? '🧽 Eraser mode' : '🖌️ Brush mode');
});

// Undo
undoBtn.addEventListener('click', () => {
  if (undoStack.length === 0) {
    showToast('Nothing to undo');
    return;
  }
  const data = undoStack.pop();
  drawCtx.putImageData(data, 0, 0);
  showToast('↩️ Undo');
});

// Clear
clearBtn.addEventListener('click', () => {
  saveUndoState();
  drawCtx.clearRect(0, 0, drawingCanvas.width, drawingCanvas.height);
  showToast('🗑️ Canvas cleared');
});

// Save
saveBtn.addEventListener('click', () => {
  // Merge camera + drawing onto a temp canvas
  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = drawingCanvas.width;
  tempCanvas.height = drawingCanvas.height;
  const tmpCtx = tempCanvas.getContext('2d');

  // Draw camera frame (mirrored if needed)
  tmpCtx.save();
  if (isMirrored) {
    tmpCtx.translate(tempCanvas.width, 0);
    tmpCtx.scale(-1, 1);
  }
  tmpCtx.drawImage(video, 0, 0, tempCanvas.width, tempCanvas.height);
  tmpCtx.restore();

  // Draw the painting on top
  tmpCtx.drawImage(drawingCanvas, 0, 0);

  // Download
  const link = document.createElement('a');
  link.download = `air-canvas-${Date.now()}.png`;
  link.href = tempCanvas.toDataURL('image/png');
  link.click();
  showToast('💾 Drawing saved!');
});

// Mirror
mirrorBtn.addEventListener('click', () => {
  isMirrored = !isMirrored;
  mirrorBtn.classList.toggle('active', isMirrored);
  video.classList.toggle('mirrored', isMirrored);
  video.classList.toggle('not-mirrored', !isMirrored);
  showToast(isMirrored ? '🪞 Mirror ON' : '🪞 Mirror OFF');
});

// Hide camera feed
hideCameraBtn.addEventListener('click', () => {
  isCameraHidden = !isCameraHidden;
  video.classList.toggle('camera-hidden', isCameraHidden);
  hideCameraBtn.classList.toggle('active', isCameraHidden);
  showToast(isCameraHidden ? '👁️ Camera hidden — Canvas mode' : '📷 Camera visible');
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.key === 'z' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    undoBtn.click();
  }
  if (e.key === 'e') eraserBtn.click();
  if (e.key === 'g') glowToggle.click();
  if (e.key === 'c' && !e.metaKey && !e.ctrlKey) clearBtn.click();
  if (e.key === 's' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    saveBtn.click();
  }
  if (e.key === 'm') mirrorBtn.click();

  // Number keys 1-8 for colors
  const colorIndex = parseInt(e.key, 10) - 1;
  if (colorIndex >= 0 && colorIndex < colorBtns.length) {
    colorBtns[colorIndex].click();
  }
});
