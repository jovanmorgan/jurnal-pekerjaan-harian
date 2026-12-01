/**
 * Voice Recognition Engine (Bahasa Indonesia - id-ID)
 * Menggunakan Web Speech API dengan penanganan duplikasi hasil pada Chrome Android & Desktop.
 */

export class VoiceEngine {
  constructor({ onFinalChunk, onInterim, onStateChange, onError }) {
    this.onFinalChunk = onFinalChunk || (() => {});
    this.onInterim = onInterim || (() => {});
    this.onStateChange = onStateChange || (() => {});
    this.onError = onError || (() => {});

    this.SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
    this.recognition = null;
    this.isListening = false;
    this.manualStop = false;
    this.fatalError = false;
    this.lastFinalChunk = '';
    this.lastFinalAt = 0;
  }

  isSupported() {
    return Boolean(this.SpeechRecognition);
  }

  start() {
    if (!this.SpeechRecognition) {
      this.onError('Browser ini belum mendukung perekaman suara langsung. Gunakan Chrome/Edge atau ketik manual di kotak teks.');
      return false;
    }

    if (this.isListening) return true;

    this.manualStop = false;
    this.fatalError = false;
    this.recognition = new this.SpeechRecognition();
    this.recognition.lang = 'id-ID';
    this.recognition.continuous = true;
    this.recognition.interimResults = true;
    this.recognition.maxAlternatives = 1;

    this.recognition.onstart = () => {
      this.isListening = true;
      this.onStateChange(true);
    };

    this.recognition.onresult = (event) => {
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = (result[0] && result[0].transcript) ? result[0].transcript.trim() : '';
        if (!transcript) continue;

        if (result.isFinal) {
          const now = Date.now();
          if (transcript !== this.lastFinalChunk || (now - this.lastFinalAt) > 1500) {
            this.lastFinalChunk = transcript;
            this.lastFinalAt = now;
            this.onFinalChunk(transcript);
          }
        } else {
          interimText += (interimText ? ' ' : '') + transcript;
        }
      }
      this.onInterim(interimText);
    };

    this.recognition.onerror = (event) => {
      const code = event.error;
      if (code === 'no-speech') {
        return; // Abaikan jeda hening sesaat
      }
      if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'network' || code === 'audio-capture') {
        this.fatalError = true;
        this.manualStop = true;
        this.stop();
        const msg = code === 'not-allowed' || code === 'service-not-allowed'
          ? 'Izin mikrofon ditolak. Aktifkan izin mikrofon di browser lalu coba lagi.'
          : `Kendala mikrofon (${code}). Coba gunakan tombol "Rekam Audio HP (AI)" atau ketik manual.`;
        this.onError(msg);
        return;
      }
      if (code === 'aborted' && this.manualStop) {
        return;
      }
      this.onError(`Kendala mikrofon (${code}). Pastikan koneksi internet aktif untuk Speech-to-Text.`);
    };

    this.recognition.onend = () => {
      this.onInterim('');
      // Untuk rekam 1 kali panjang: otomatis lanjut jika berhenti karena jeda napas dan user belum klik Stop
      if (!this.manualStop && !this.fatalError) {
        setTimeout(() => {
          if (!this.manualStop && !this.fatalError && this.recognition) {
            try {
              this.recognition.start();
              return;
            } catch {
              // Jatuh ke stop bersih
            }
          }
          this.isListening = false;
          this.onStateChange(false);
        }, 220);
        return;
      }
      this.isListening = false;
      this.onStateChange(false);
    };

    try {
      this.recognition.start();
      return true;
    } catch (err) {
      this.isListening = false;
      this.onStateChange(false);
      this.onError('Gagal memulai mikrofon: ' + (err.message || err));
      return false;
    }
  }

  stop() {
    this.manualStop = true;
    if (this.recognition && this.isListening) {
      try {
        this.recognition.stop();
      } catch {
        // Abaikan
      }
    }
    this.isListening = false;
    this.onInterim('');
    this.onStateChange(false);
  }

  toggle() {
    if (this.isListening) {
      this.stop();
      return false;
    }
    return this.start();
  }
}

/**
 * Fallback/HP Audio Recorder berbasis MediaRecorder -> dikirim ke Python Gemini Audio API.
 * Berjalan handal di Chrome Android / Safari iOS via HTTPS lokal meskipun Web Speech API dibatasi.
 */
export class AudioRecorderEngine {
  constructor({ onStateChange, onAudioReady, onError }) {
    this.onStateChange = onStateChange || (() => {});
    this.onAudioReady = onAudioReady || (() => {});
    this.onError = onError || (() => {});
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.isRecording = false;
  }

  isSupported() {
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  }

  async start() {
    if (!this.isSupported()) {
      this.onError('Mikrofon MediaRecorder tidak tersedia di browser ini (pastikan buka lewat HTTPS atau localhost).');
      return false;
    }
    if (this.isRecording) return true;

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : (MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '');

      this.chunks = [];
      this.mediaRecorder = mimeType
        ? new MediaRecorder(this.stream, { mimeType })
        : new MediaRecorder(this.stream);

      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks.push(e.data);
      };

      this.mediaRecorder.onstop = () => {
        const finalMime = this.mediaRecorder?.mimeType || 'audio/webm';
        const blob = new Blob(this.chunks, { type: finalMime });
        this._cleanupStream();
        this.isRecording = false;
        this.onStateChange(false);
        if (blob.size > 0) {
          this.onAudioReady(blob);
        }
      };

      this.mediaRecorder.start();
      this.isRecording = true;
      this.onStateChange(true);
      return true;
    } catch (err) {
      this._cleanupStream();
      this.isRecording = false;
      this.onStateChange(false);
      this.onError('Gagal mengakses mikrofon HP: ' + (err.message || err));
      return false;
    }
  }

  stop() {
    if (this.mediaRecorder && this.isRecording && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    } else {
      this._cleanupStream();
      this.isRecording = false;
      this.onStateChange(false);
    }
  }

  toggle() {
    if (this.isRecording) {
      this.stop();
      return false;
    }
    return this.start();
  }

  _cleanupStream() {
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
  }
}
