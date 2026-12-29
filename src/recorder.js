/**
 * Grabador de vídeo Full HD directo del canvas (sin HUD ni botones en el archivo exportado):
 * - 16:9 -> 1920×1080 (horizontal)
 * - 9:16 -> 1080×1920 (vertical para Reels / TikTok / Shorts)
 * - 30 o 60 FPS, alto bitrate (12/16 Mbps), selección automática de MP4 (H.264) o WebM (VP9/VP8)
 * - Captura opcional de audio ambiental si el usuario lo activó
 */

export const RECORD_FORMATS = {
  '16:9': { label: '16:9', desc: '1920×1080', width: 1920, height: 1080, fileTag: '16x9-1080p' },
  '9:16': { label: '9:16', desc: '1080×1920', width: 1080, height: 1920, fileTag: '9x16-1080p' }
};

const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp8',
  'video/webm'
];

export function pickSupportedMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { mimeType: '', ext: 'webm', label: 'WebM' };
  }
  for (const mime of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        const isMp4 = mime.startsWith('video/mp4');
        const codecTag = mime.includes('avc1')
          ? 'MP4 H.264'
          : mime.includes('vp9')
            ? 'WebM VP9'
            : mime.includes('vp8')
              ? 'WebM VP8'
              : isMp4
                ? 'MP4'
                : 'WebM';
        return { mimeType: mime, ext: isMp4 ? 'mp4' : 'webm', label: codecTag };
      }
    } catch {
      // Continuar con el siguiente candidato
    }
  }
  return { mimeType: '', ext: 'webm', label: 'WebM' };
}

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export class FullHDRecorder {
  constructor({ renderer, camera, container, audio, onStateChange }) {
    this.renderer = renderer;
    this.camera = camera;
    this.container = container;
    this.audio = audio;
    this.onStateChange = onStateChange || (() => {});

    this.format = '16:9';
    this.fps = 30;
    this.isRecording = false;
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.startedAt = 0;
    this.timerHandle = null;
    this.savedPixelRatio = 1;
    this.savedWidth = window.innerWidth;
    this.savedHeight = window.innerHeight;
    this.savedAspect = camera.aspect;
    this.lastResult = null;
    this.codecInfo = pickSupportedMimeType();
  }

  isSupported() {
    const canvas = this.renderer?.domElement;
    return !!(
      canvas &&
      typeof canvas.captureStream === 'function' &&
      typeof MediaRecorder !== 'undefined'
    );
  }

  setFormat(fmt) {
    if (this.isRecording) return false;
    if (!RECORD_FORMATS[fmt]) return false;
    this.format = fmt;
    this._emit();
    return true;
  }

  setFps(fps) {
    if (this.isRecording) return false;
    const clean = fps === 60 ? 60 : 30;
    this.fps = clean;
    this._emit();
    return true;
  }

  getSpec() {
    return RECORD_FORMATS[this.format] || RECORD_FORMATS['16:9'];
  }

  _applyRecordingFrame(spec) {
    this.savedPixelRatio = this.renderer.getPixelRatio();
    this.savedWidth = window.innerWidth;
    this.savedHeight = window.innerHeight;
    this.savedAspect = this.camera.aspect;

    // Fijar el buffer interno a Full HD exacto (pixelRatio = 1 -> sin reescalado ni bordes negros)
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(spec.width, spec.height, false);
    this.camera.aspect = spec.width / spec.height;
    this.camera.updateProjectionMatrix();

    // Vista previa encajada en pantalla sin deformar el canvas
    const canvas = this.renderer.domElement;
    this.container.classList.add('recording-frame');
    canvas.style.aspectRatio = `${spec.width} / ${spec.height}`;
    canvas.dataset.recordFormat = this.format;
  }

  _restoreFrame() {
    const canvas = this.renderer.domElement;
    this.container.classList.remove('recording-frame');
    canvas.style.aspectRatio = '';
    delete canvas.dataset.recordFormat;

    const w = window.innerWidth || this.savedWidth;
    const h = window.innerHeight || this.savedHeight;
    this.renderer.setPixelRatio(this.savedPixelRatio);
    this.renderer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _emit(extra = {}) {
    this.onStateChange({
      supported: this.isSupported(),
      isRecording: this.isRecording,
      format: this.format,
      spec: this.getSpec(),
      fps: this.fps,
      codec: this.codecInfo.label,
      elapsedMs: this.isRecording ? performance.now() - this.startedAt : 0,
      lastResult: this.lastResult,
      ...extra
    });
  }

  start() {
    if (this.isRecording) return false;
    if (!this.isSupported()) {
      this._emit({ error: 'Tu navegador no soporta grabación directa de vídeo.' });
      return false;
    }

    const spec = this.getSpec();
    this.codecInfo = pickSupportedMimeType();
    this.chunks = [];
    this.lastResult = null;

    this._applyRecordingFrame(spec);

    const canvas = this.renderer.domElement;
    const videoStream = canvas.captureStream(this.fps);
    const tracks = [...videoStream.getVideoTracks()];

    // Anexar pista de audio ambiental si el usuario tiene el audio activado
    if (this.audio && typeof this.audio.getRecordableStream === 'function') {
      const audioStream = this.audio.getRecordableStream();
      if (audioStream) {
        for (const t of audioStream.getAudioTracks()) {
          tracks.push(t);
        }
      }
    }

    this.stream = new MediaStream(tracks);

    const videoBitsPerSecond = this.fps >= 60 ? 16_000_000 : 12_000_000;
    const options = {
      videoBitsPerSecond,
      audioBitsPerSecond: 192_000
    };
    if (this.codecInfo.mimeType) options.mimeType = this.codecInfo.mimeType;

    try {
      this.mediaRecorder = new MediaRecorder(this.stream, options);
    } catch {
      try {
        this.mediaRecorder = new MediaRecorder(this.stream);
        this.codecInfo = { mimeType: this.mediaRecorder.mimeType || '', ext: 'webm', label: 'WebM' };
      } catch (err) {
        this._restoreFrame();
        this.stream = null;
        this.mediaRecorder = null;
        this._emit({ error: `No se pudo iniciar la grabación: ${err?.message || err}` });
        return false;
      }
    }

    const capturedFormat = this.format;
    const capturedSpec = spec;
    const capturedExt = this.codecInfo.ext;
    const capturedMime = this.mediaRecorder.mimeType || this.codecInfo.mimeType || (capturedExt === 'mp4' ? 'video/mp4' : 'video/webm');

    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };

    this.mediaRecorder.onerror = (ev) => {
      console.warn('Error durante la grabación:', ev?.error || ev);
      if (this.isRecording) this.stop();
    };

    this.mediaRecorder.onstop = () => {
      const durationMs = performance.now() - this.startedAt;
      const chunks = this.chunks;
      this.chunks = [];
      this.isRecording = false;
      if (this.timerHandle) {
        clearInterval(this.timerHandle);
        this.timerHandle = null;
      }

      if (this.stream) {
        for (const track of this.stream.getVideoTracks()) {
          try { track.stop(); } catch {}
        }
        this.stream = null;
      }
      this.mediaRecorder = null;
      this._restoreFrame();

      if (chunks.length > 0) {
        const blob = new Blob(chunks, { type: capturedMime });
        const filename = `mapache-volador-${capturedSpec.fileTag}-${formatTimestamp()}.${capturedExt}`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);

        this.lastResult = {
          filename,
          sizeMB: (blob.size / (1024 * 1024)).toFixed(1),
          durationMs,
          format: capturedFormat,
          width: capturedSpec.width,
          height: capturedSpec.height
        };
      }
      this._emit();
    };

    this.isRecording = true;
    this.startedAt = performance.now();
    this.mediaRecorder.start(250);
    this.timerHandle = setInterval(() => {
      if (this.isRecording) this._emit();
    }, 250);

    this._emit();
    return true;
  }

  stop() {
    if (!this.isRecording || !this.mediaRecorder) return false;
    try {
      if (this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.stop();
      }
    } catch (err) {
      console.warn('Error al detener la grabación:', err);
      this.isRecording = false;
      if (this.timerHandle) {
        clearInterval(this.timerHandle);
        this.timerHandle = null;
      }
      this._restoreFrame();
      this._emit();
    }
    return true;
  }

  toggle() {
    return this.isRecording ? this.stop() : this.start();
  }
}
