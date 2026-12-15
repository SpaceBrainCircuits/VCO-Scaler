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
const cycleDot = document.querySelector('#cycle-dot');
const cycleStatus = document.querySelector('#cycle-status');
const cyclePhase = document.querySelector('#cycle-phase');
const cycleFrequency = document.querySelector('#cycle-frequency');
const cycleNote = document.querySelector('#cycle-note');
const cycleButton = document.querySelector('#cycle-button');
const resultCard = document.querySelector('#result-card');
const comparisonResult = document.querySelector('#comparison-result');
const comparisonLabel = document.querySelector('#comparison-label');
const lowValue = document.querySelector('#low-value');
const highValue = document.querySelector('#high-value');
const expectedValue = document.querySelector('#expected-value');
const latestNoteLabel = document.querySelector('#latest-note-label');
const expectedNoteLabel = document.querySelector('#expected-note-label');
const trackingResult = document.querySelector('#tracking-result');
const trackingDetail = document.querySelector('#tracking-detail');
const toast = document.querySelector('#toast');

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const LOW_NOTE = 36;
const COMPARISON_NOTES = [60, 72];
const CYCLE_NOTES = [LOW_NOTE, ...COMPARISON_NOTES];
const NOTE_INTERVAL_MS = 2000;
const SETTLE_TIME_MS = 300;
const STABLE_PITCH_SAMPLES = 5;
const TOLERANCE_CENTS_PER_OCTAVE = 2;
const REQUIRED_GOOD_CYCLES = 2;
let midiAccess;
let audioContext;
let analyser;
let audioStream;
let audioSource;
let animationFrame;
let selectedOutput;
let detectedFrequency = null;
let activeNote = null;
let calibrationRunning = false;
let calibrationSession = 0;
let goodCycles = 0;
let toastTimer;

function midiNoteName(note) {
  return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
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

function sendNote(note, velocity, output = selectedOutput) {
  if (!output) throw new Error('Select a MIDI output first, then connect your MIDI-to-CV interface.');
  output.send([0x90, note, velocity]);
}

function releaseNote(note, output = selectedOutput) {
  output?.send([0x80, note, 0]);
}

function releaseActiveNote() {
  if (!activeNote) return;
  const { note, output } = activeNote;
  activeNote = null;
  try {
    releaseNote(note, output);
  } catch (error) {
    showError(`Could not release MIDI note ${note}: ${error.message}`);
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function showComparison(note, measuredFrequency, referenceFrequency) {
  const octaveSpan = (note - LOW_NOTE) / 12;
  const expectedFrequency = referenceFrequency * 2 ** octaveSpan;
  const errorPerOctave = 1200 * Math.log2(measuredFrequency / expectedFrequency) / octaveSpan;
  const differenceHz = measuredFrequency - expectedFrequency;
  const targetNoteName = midiNoteName(note);
  const inRange = Math.abs(errorPerOctave) <= TOLERANCE_CENTS_PER_OCTAVE;

  latestNoteLabel.textContent = `LATEST ${targetNoteName} / MIDI ${note}`;
  expectedNoteLabel.textContent = `EXPECTED ${targetNoteName} (${2 ** octaveSpan}× C2)`;
  comparisonLabel.textContent = `${targetNoteName} DISTANCE FROM TARGET`;
  highValue.textContent = `${measuredFrequency.toFixed(2)} Hz`;
  expectedValue.textContent = `${expectedFrequency.toFixed(2)} Hz`;

  if (inRange) {
    comparisonResult.dataset.state = 'close';
    trackingResult.textContent = `${Math.abs(differenceHz).toFixed(2)} Hz from target · IN RANGE`;
    trackingDetail.textContent = `${targetNoteName} is within ±${TOLERANCE_CENTS_PER_OCTAVE} cents per octave of the latest C2 reference.`;
  } else {
    const belowTarget = differenceHz < 0;
    comparisonResult.dataset.state = belowTarget ? 'under' : 'over';
    trackingResult.textContent = `${Math.abs(differenceHz).toFixed(2)} Hz ${belowTarget ? 'below' : 'above'} target`;
    trackingDetail.textContent = `Adjust scale ${belowTarget ? 'up' : 'down'} · ${errorPerOctave >= 0 ? '+' : ''}${errorPerOctave.toFixed(1)} cents per octave.`;
  }
  return inRange;
}

function setCalibrationState(running) {
  calibrationRunning = running;
  connectButton.disabled = running;
  midiOutputSelect.disabled = running;
  audioInputSelect.disabled = running;
  cycleDot.classList.toggle('active', running);
  cycleNote.hidden = running;
  cycleButton.classList.toggle('stop', running);
  cycleButton.innerHTML = running
    ? 'Stop auto-scaling <span aria-hidden="true">■</span>'
    : 'Start auto-scaling <span aria-hidden="true">↻</span>';
}

function stopCalibration(message, detail = '') {
  releaseActiveNote();
  calibrationSession++;
  setCalibrationState(false);
  cycleStatus.textContent = message;
  cycleNote.textContent = detail;
}

function finishCalibration(message, detail) {
  calibrationSession++;
  setCalibrationState(false);
  cycleStatus.textContent = message;
  cycleNote.textContent = detail;
}

async function runCalibration(session, output) {
  let latestLowFrequency = null;
  while (calibrationRunning && session === calibrationSession) {
    let allUpperNotesInRange = true;
    for (const note of CYCLE_NOTES) {
      if (!calibrationRunning || session !== calibrationSession) return;
      const noteActivation = { note, output };
      try {
        sendNote(note, 100, output);
        activeNote = noteActivation;
      } catch (error) {
        showError(`Could not send MIDI note ${note}: ${error.message}`);
        stopCalibration('Could not send MIDI', 'Check that your MIDI output is still connected.');
        return;
      }

      const currentNoteName = midiNoteName(note);
      cycleStatus.textContent = currentNoteName;
      cyclePhase.textContent = note === LOW_NOTE ? 'GETTING REFERENCE' : 'CHECKING SCALE';
      cycleFrequency.textContent = 'Listening…';
      resultCard.hidden = note === LOW_NOTE;
      if (note !== LOW_NOTE) {
        const octaveSpan = (note - LOW_NOTE) / 12;
        const expectedFrequency = latestLowFrequency * 2 ** octaveSpan;
        const targetNoteName = midiNoteName(note);
        latestNoteLabel.textContent = `LATEST ${targetNoteName} / MIDI ${note}`;
        expectedNoteLabel.textContent = `EXPECTED ${targetNoteName} (${2 ** octaveSpan}× C2)`;
        comparisonLabel.textContent = `${targetNoteName} DISTANCE FROM TARGET`;
        highValue.textContent = 'Measuring…';
        expectedValue.textContent = `${expectedFrequency.toFixed(2)} Hz`;
        comparisonResult.dataset.state = 'pending';
        trackingResult.textContent = `Measuring ${targetNoteName}…`;
        trackingDetail.textContent = 'Waiting for a stable pitch reading.';
      }
      const startedAt = performance.now();
      const measureAfter = startedAt + SETTLE_TIME_MS;
      const noteEndsAt = startedAt + NOTE_INTERVAL_MS;
      const samples = [];
      let comparisonFrequency = null;
      let comparisonInRange = false;
      let feedbackVisibleUntil = null;
      while (
        performance.now() < Math.max(noteEndsAt, feedbackVisibleUntil ?? noteEndsAt) &&
        calibrationRunning &&
        session === calibrationSession
      ) {
        if (performance.now() >= measureAfter && detectedFrequency) {
          samples.push(detectedFrequency);
          cycleFrequency.textContent = `${detectedFrequency.toFixed(2)} Hz`;
          if (note !== LOW_NOTE && comparisonFrequency === null && samples.length >= STABLE_PITCH_SAMPLES) {
            comparisonFrequency = median(samples);
            comparisonInRange = showComparison(note, comparisonFrequency, latestLowFrequency);
            feedbackVisibleUntil = performance.now() + 1000;
          }
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }

      if (!calibrationRunning || session !== calibrationSession) return;
      if (activeNote === noteActivation) releaseActiveNote();
      if (samples.length < STABLE_PITCH_SAMPLES) {
        const message = `No stable pitch on MIDI ${note}. Check the audio input and oscillator level.`;
        trackingResult.textContent = 'Pitch not detected';
        trackingDetail.textContent = message;
        stopCalibration('No pitch detected', message);
        showError(message);
        return;
      }

      const measuredFrequency = median(samples);
      cycleFrequency.textContent = `${measuredFrequency.toFixed(2)} Hz`;
      if (note === LOW_NOTE) {
        latestLowFrequency = measuredFrequency;
        lowValue.textContent = `${measuredFrequency.toFixed(2)} Hz`;
      } else {
        if (latestLowFrequency === null) continue;
        allUpperNotesInRange = allUpperNotesInRange && comparisonInRange;
      }
    }
    if (!calibrationRunning || session !== calibrationSession) return;
    goodCycles = allUpperNotesInRange ? goodCycles + 1 : 0;
    if (goodCycles >= REQUIRED_GOOD_CYCLES) {
      finishCalibration('Scaling is correct', `Both C4 and C5 were within ±${TOLERANCE_CENTS_PER_OCTAVE} cents per octave for ${REQUIRED_GOOD_CYCLES} consecutive cycles.`);
      return;
    }
    if (allUpperNotesInRange) {
      trackingDetail.textContent = `C4 and C5 are in range · ${goodCycles} of ${REQUIRED_GOOD_CYCLES} consecutive cycles.`;
    }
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
cycleButton.addEventListener('click', () => {
  if (calibrationRunning) {
    stopCalibration('Stopped by you', 'Press Start auto-scaling to run another check.');
    return;
  }
  if (!audioStream) {
    showError('Connect an audio input before starting auto-scaling.');
    return;
  }
  if (!selectedOutput) {
    showError('Select a MIDI output connected to your MIDI-to-CV interface.');
    return;
  }
  goodCycles = 0;
  lowValue.textContent = 'Measuring…';
  highValue.textContent = '— Hz';
  expectedValue.textContent = '— Hz';
  cycleFrequency.textContent = 'Listening…';
  resultCard.hidden = true;
  comparisonResult.dataset.state = 'pending';
  trackingResult.textContent = 'Waiting for C4 measurement';
  trackingDetail.textContent = 'First measure C2, then compare C4 (4×) and C5 (8×) with that fresh reference.';
  setCalibrationState(true);
  cycleStatus.textContent = 'C2';
  cyclePhase.textContent = 'GETTING REFERENCE';
  cycleNote.textContent = '';
  const session = ++calibrationSession;
  void runCalibration(session, selectedOutput);
});
window.addEventListener('pagehide', () => {
  releaseActiveNote();
  if (audioStream) audioStream.getTracks().forEach(track => track.stop());
  if (audioContext) void audioContext.close();
});
