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
3. Start auto-scaling. The app shows **GETTING REFERENCE** with a large C2 indicator and live frequency, then shows C4 and C5 in turn. As soon as a stable pitch is detected, its colored frequency difference appears and stays visible for at least one second before the next note.
4. After each C2 measurement, the app recalculates the C4 and C5 targets as four and eight times that reading. Each upper-note result shows its Hz distance from target: red means below target (adjust scale up), yellow means above (adjust down), and green means within tolerance.
5. The cycle stops after both C4 and C5 are within ±2 cents per octave for two consecutive cycles. Stop it at any time with the same button.

The low-note frequency is intentionally not compared with an absolute target; it is refreshed on every pass and is only used as the reference for the next high-note reading. Use the same oscillator waveform and avoid clipping the audio input for reliable pitch detection.

Audio is processed locally in the browser and is not recorded or uploaded. Access requires user permission and a secure browser context (HTTPS or `localhost`).
