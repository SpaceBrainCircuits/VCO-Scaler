# VCO Scaler

A browser-based bench tool for checking VCO tuning and tracking. It sends MIDI reference notes to a MIDI-to-CV interface, listens to the oscillator through an audio input, and reports measured cents per octave.

## Run it

Serve this directory over HTTPS or from `localhost` (required by browser MIDI and audio permissions). For example:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000` in a browser with Web MIDI support, such as a recent version of Chrome or Edge. Connect the MIDI output to your MIDI-to-CV interface and the VCO audio output to an audio input.

## Calibrate

1. Select **Connect devices** and grant MIDI and microphone permissions.
2. Select the MIDI output connected to your MIDI-to-CV interface and the audio input connected to the VCO.
3. Start auto-scaling. The app alternates MIDI note 36 (C2) and MIDI note 60 (C4), holding each for five seconds and measuring its median pitch.
4. After every C2 measurement, the app recalculates the expected C4 frequency as four times that reading. If C4 is low, adjust the VCO scale up; if it is high, adjust the scale down.
5. The cycle stops after two consecutive comparisons are within ±2 cents per octave. Stop it at any time with the same button.

The low-note frequency is intentionally not compared with an absolute target; it is refreshed on every pass and is only used as the reference for the next high-note reading. Use the same oscillator waveform and avoid clipping the audio input for reliable pitch detection.

Audio is processed locally in the browser and is not recorded or uploaded. Access requires user permission and a secure browser context (HTTPS or `localhost`).
