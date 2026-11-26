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
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        this.manualStop = true;
        this.stop();
        this.onError('Izin mikrofon ditolak. Aktifkan izin mikrofon di browser lalu coba lagi.');
        return;
      }
      if (code === 'aborted' && this.manualStop) {
        return;
      }
      this.onError(`Kendala mikrofon (${code}). Pastikan koneksi internet aktif untuk Speech-to-Text.`);
    };

    this.recognition.onend = () => {
      this.onInterim('');
      // Jika berhenti otomatis karena timeout browser padahal user belum klik Stop,
      // hentikan dengan rapi agar tidak looping aneh di Android.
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
