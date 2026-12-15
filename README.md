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
3. Choose a starting note and octave span.
4. Capture the low and high points in order. The app sends each MIDI note, waits for the VCO to settle, and measures a median pitch from the audio input.
5. Read the measured cents per octave and the tuning offsets from equal temperament.

An ideal 1 V/octave VCO changes by 1200 cents for each octave. Use the same oscillator waveform and avoid clipping the audio input for reliable pitch detection.

Audio is processed locally in the browser and is not recorded or uploaded. Access requires user permission and a secure browser context (HTTPS or `localhost`).
