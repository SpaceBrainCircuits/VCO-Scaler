const midiOutputSelect = document.querySelector('#midi-output');
const audioInputSelect = document.querySelector('#audio-input');
const connectButton = document.querySelector('#connect-button');
const connectionStatus = document.querySelector('#connection-status');
const liveDot = document.querySelector('#live-dot');
const liveLabel = document.querySelector('#live-label');
const noteName = document.querySelector('#note-name');
const frequencyDisplay = document.querySelector('#frequency');
const centsDisplay = document.querySelector('#cents');
const meterFill = document.querySelector('#meter-fill');
const meterLabel = document.querySelector('#meter-label');
const tunerNeedle = document.querySelector('#tuner-needle');
const rootNoteSelect = document.querySelector('#root-note');
const octaveSpanSelect = document.querySelector('#octave-span');
const lowNoteLabel = document.querySelector('#low-note-label');
const highNoteLabel = document.querySelector('#high-note-label');
const lowValue = document.querySelector('#low-value');
const highValue = document.querySelector('#high-value');
const trackingResult = document.querySelector('#tracking-result');
const trackingDetail = document.querySelector('#tracking-detail');
const captureLowButton = document.querySelector('#capture-low');
const captureHighButton = document.querySelector('#capture-high');
const toast = document.querySelector('#toast');

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const CAPTURE_SETTLE_MS = 850;
const CAPTURE_DURATION_MS = 900;
let midiAccess;
let audioContext;
let analyser;
let audioStream;
let audioSource;
let animationFrame;
let selectedOutput;
let detectedFrequency = null;
let captureInProgress = false;
let activeNote = null;
let lowMeasurement = null;
let highMeasurement = null;
let toastTimer;

function midiNoteName(note) {
  return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
}

function frequencyForMidi(note) {
  return 440 * 2 ** ((note - 69) / 12);
}

function populateMidiOutputs() {
  const previous = midiOutputSelect.value;
  midiOutputSelect.replaceChildren(new Option('Select a MIDI output', ''));
  if (!midiAccess) return;

  for (const output of midiAccess.outputs.values()) {
    midiOutputSelect.add(new Option(output.name || 'MIDI device', output.id));
  }
  if ([...midiOutputSelect.options].some(option => option.value === previous)) {
    midiOutputSelect.value = previous;
  }
  updateSelectedOutput();
}

function populateAudioInputs(devices) {
  const previous = audioInputSelect.value;
  audioInputSelect.replaceChildren(new Option('Default audio input', ''));
  for (const device of devices) {
    if (device.kind === 'audioinput') {
      audioInputSelect.add(new Option(device.label || `Audio input ${audioInputSelect.length}`, device.deviceId));
    }
  }
  if ([...audioInputSelect.options].some(option => option.value === previous)) {
    audioInputSelect.value = previous;
  }
}

function updateSelectedOutput() {
  selectedOutput = midiAccess?.outputs.get(midiOutputSelect.value);
  updateConnectionStatus();
}

function updateConnectionStatus() {
  const midiStatus = selectedOutput ? `MIDI: ${selectedOutput.name || 'connected'}` : 'MIDI output not selected';
  const audioStatus = audioStream ? 'Audio listening' : 'Audio input not connected';
  connectionStatus.textContent = `${midiStatus} · ${audioStatus}`;
}

function showError(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 5500);
}

async function connectDevices() {
  connectButton.disabled = true;
  connectionStatus.textContent = 'Requesting device access…';
  const errors = [];

  if (!navigator.requestMIDIAccess) {
    errors.push('Web MIDI is not supported in this browser. Try Chrome or Edge.');
  } else {
    try {
      midiAccess = await navigator.requestMIDIAccess();
      midiAccess.onstatechange = populateMidiOutputs;
      populateMidiOutputs();
    } catch (error) {
      errors.push(`MIDI access was not granted: ${error.message}`);
    }
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    errors.push('Audio input requires a secure context (HTTPS or localhost).');
  } else {
    try {
      await connectAudioInput(audioInputSelect.value);
      const devices = await navigator.mediaDevices.enumerateDevices();
      populateAudioInputs(devices);
    } catch (error) {
      errors.push(`Audio input could not be opened: ${error.message}`);
    }
  }

  updateConnectionStatus();
  connectButton.disabled = false;
  if (errors.length) showError(errors.join(' '));
}

async function connectAudioInput(deviceId) {
  if (audioStream) {
    audioStream.getTracks().forEach(track => track.stop());
    audioStream = null;
  }
  if (audioSource) {
    audioSource.disconnect();
    audioSource = null;
  }

  const audio = deviceId ? { deviceId: { exact: deviceId } } : true;
  audioStream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
  audioContext ??= new AudioContext();
  if (audioContext.state === 'suspended') await audioContext.resume();
  analyser ??= audioContext.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0;
  audioSource = audioContext.createMediaStreamSource(audioStream);
  audioSource.connect(analyser);
  liveDot.classList.add('active');
  liveLabel.textContent = 'LISTENING';
  updateConnectionStatus();
  if (!animationFrame) updatePitch();
}

function estimateFrequency(buffer, sampleRate) {
  let energy = 0;
  const stride = 2;
  const length = Math.floor(buffer.length / stride);
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const sample = buffer[i * stride];
    samples[i] = sample;
    energy += sample * sample;
  }
  const rms = Math.sqrt(energy / length);
  if (rms < 0.006) return { frequency: null, level: rms };

  const effectiveRate = sampleRate / stride;
  const minLag = Math.max(2, Math.floor(effectiveRate / 1400));
  const maxLag = Math.min(Math.floor(effectiveRate / 22), length - 2);
  let bestLag = -1;
  let bestCorrelation = 0;
  const correlations = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let correlation = 0;
    for (let i = 0; i < length - lag; i++) {
      correlation += samples[i] * samples[i + lag];
    }
    correlations[lag] = correlation;
    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }
  if (bestLag < 0) return { frequency: null, level: rms };

  const threshold = bestCorrelation * 0.88;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (correlations[lag] >= threshold &&
        correlations[lag] >= correlations[lag - 1] &&
        correlations[lag] >= correlations[lag + 1]) {
      bestLag = lag;
      break;
    }
  }
  const left = correlations[bestLag - 1] || correlations[bestLag];
  const center = correlations[bestLag];
  const right = correlations[bestLag + 1] || center;
  const denominator = 2 * (2 * center - left - right);
  const adjustment = denominator ? (right - left) / denominator : 0;
  const period = bestLag + Math.max(-0.5, Math.min(0.5, adjustment));
  return { frequency: effectiveRate / period, level: rms };
}

function updatePitch() {
  if (!analyser) {
    animationFrame = null;
    return;
  }
  const buffer = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(buffer);
  const { frequency, level } = estimateFrequency(buffer, audioContext.sampleRate);
  detectedFrequency = frequency;
  meterFill.style.width = `${Math.min(100, level * 420)}%`;
  meterLabel.textContent = level > 0.22 ? 'INPUT HOT' : 'INPUT LEVEL';

  if (frequency) {
    const midi = 69 + 12 * Math.log2(frequency / 440);
    const nearestNote = Math.round(midi);
    const deviation = (midi - nearestNote) * 100;
    noteName.textContent = midiNoteName(nearestNote);
    frequencyDisplay.innerHTML = `${frequency.toFixed(2)} <small>Hz</small>`;
    centsDisplay.textContent = `${deviation >= 0 ? '+' : ''}${deviation.toFixed(1)} cents from ${midiNoteName(nearestNote)}`;
    tunerNeedle.style.left = `${50 + Math.max(-50, Math.min(50, deviation))}%`;
  } else {
    noteName.textContent = '—';
    frequencyDisplay.innerHTML = '— <small>Hz</small>';
    centsDisplay.textContent = level < 0.006 ? 'Waiting for signal' : 'Signal detected · finding pitch';
    tunerNeedle.style.left = '50%';
  }
  animationFrame = requestAnimationFrame(updatePitch);
}

function updateReferenceLabels() {
  const lowNote = Number(rootNoteSelect.value);
  const highNote = lowNote + Number(octaveSpanSelect.value) * 12;
  lowNoteLabel.innerHTML = `${midiNoteName(lowNote)} <small>MIDI ${lowNote}</small>`;
  highNoteLabel.innerHTML = `${midiNoteName(highNote)} <small>MIDI ${highNote}</small>`;
  lowMeasurement = null;
  highMeasurement = null;
  lowValue.textContent = 'Not captured';
  highValue.textContent = 'Not captured';
  trackingResult.textContent = 'Capture both points';
  trackingDetail.textContent = 'The ideal scale is 1 V/octave (1200 cents per octave).';
}

function sendNote(note, velocity, output = selectedOutput) {
  if (!output) throw new Error('Select a MIDI output first, then connect your MIDI-to-CV interface.');
  output.send([0x90, note, velocity]);
}

function releaseNote(note, output = selectedOutput) {
  output?.send([0x80, note, 0]);
}

async function capturePoint(kind) {
  const button = kind === 'low' ? captureLowButton : captureHighButton;
  const note = Number(rootNoteSelect.value) + (kind === 'high' ? Number(octaveSpanSelect.value) * 12 : 0);
  if (!audioStream) {
    showError('Connect an audio input before capturing a point.');
    return;
  }
  if (!selectedOutput) {
    showError('Select a MIDI output and connect your MIDI-to-CV interface before capturing a point.');
    return;
  }
  if (captureInProgress) return;

  captureInProgress = true;
  captureLowButton.disabled = true;
  captureHighButton.disabled = true;
  button.textContent = 'Sending note…';
  const output = selectedOutput;
  try {
    sendNote(note, 100, output);
    activeNote = { note, output };
    button.textContent = 'Listening…';
    await new Promise(resolve => setTimeout(resolve, CAPTURE_SETTLE_MS));
    const samples = [];
    const deadline = performance.now() + CAPTURE_DURATION_MS;
    while (performance.now() < deadline) {
      if (detectedFrequency) samples.push(detectedFrequency);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (samples.length < 5) throw new Error('No stable pitch detected. Check the audio input and oscillator level, then try again.');
    samples.sort((a, b) => a - b);
    const measured = samples[Math.floor(samples.length / 2)];
    if (kind === 'low') {
      lowMeasurement = { note, frequency: measured };
      lowValue.textContent = `${measured.toFixed(2)} Hz`;
    } else {
      highMeasurement = { note, frequency: measured };
      highValue.textContent = `${measured.toFixed(2)} Hz`;
    }
    updateTrackingResult();
  } catch (error) {
    showError(error.message);
  } finally {
    releaseNote(note, output);
    activeNote = null;
    button.innerHTML = kind === 'low' ? 'Capture low <span aria-hidden="true">↓</span>' : 'Capture high <span aria-hidden="true">↑</span>';
    captureInProgress = false;
    captureLowButton.disabled = false;
    captureHighButton.disabled = false;
  }
}

function updateTrackingResult() {
  if (!lowMeasurement || !highMeasurement) return;
  const octaveCount = (highMeasurement.note - lowMeasurement.note) / 12;
  const actualCentsPerOctave = 1200 * Math.log2(highMeasurement.frequency / lowMeasurement.frequency) / octaveCount;
  const error = actualCentsPerOctave - 1200;
  const lowOffset = 1200 * Math.log2(lowMeasurement.frequency / frequencyForMidi(lowMeasurement.note));
  const highOffset = 1200 * Math.log2(highMeasurement.frequency / frequencyForMidi(highMeasurement.note));
  const direction = error > 0 ? 'sharp' : 'flat';
  const roundedError = Math.abs(error).toFixed(1);
  trackingResult.textContent = `${actualCentsPerOctave.toFixed(1)} cents / octave`;
  if (Math.abs(error) < 2) {
    trackingDetail.textContent = `Excellent tracking. Scale error is ${error >= 0 ? '+' : ''}${error.toFixed(1)} cents per octave; low-point tuning offset is ${lowOffset >= 0 ? '+' : ''}${lowOffset.toFixed(1)} cents.`;
  } else {
    trackingDetail.textContent = `The upper point is ${roundedError} cents ${direction} per octave. Low point: ${lowOffset >= 0 ? '+' : ''}${lowOffset.toFixed(1)}¢; high point: ${highOffset >= 0 ? '+' : ''}${highOffset.toFixed(1)}¢ from equal temperament.`;
  }
}

midiOutputSelect.addEventListener('change', updateSelectedOutput);
audioInputSelect.addEventListener('change', async () => {
  if (!audioStream) return;
  try {
    await connectAudioInput(audioInputSelect.value);
  } catch (error) {
    showError(`Could not switch audio input: ${error.message}`);
  }
});
connectButton.addEventListener('click', connectDevices);
rootNoteSelect.addEventListener('change', updateReferenceLabels);
octaveSpanSelect.addEventListener('change', updateReferenceLabels);
captureLowButton.addEventListener('click', () => capturePoint('low'));
captureHighButton.addEventListener('click', () => capturePoint('high'));
window.addEventListener('pagehide', () => {
  if (activeNote) releaseNote(activeNote.note, activeNote.output);
  if (audioStream) audioStream.getTracks().forEach(track => track.stop());
  if (audioContext) void audioContext.close();
});
updateReferenceLabels();
