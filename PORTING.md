# Wave Science web build: porting notes for the JUCE repo

Same plan as MachineScience-Web. The JUCE shell already works, so the port is the **product layer**, plus one small addition to the slot contract.

| Web file | JUCE file | Notes |
|---|---|---|
| `product/slots.js` | `src/product/ProductSlots.cpp` | Names, axes, defaults, mode names, readouts, factory presets. Axis mappings live in `WSProduct.map`. |
| `product/stages.js` | `src/product/dsp/*.h/.cpp` + `createStage()` | Each class has the `SlotStage` methods. Translate one to one. |
| `ui/icons.js`, `ui/style.css` | `src/product/gui/` | Approved apparatus, mode glyphs, pill colours, panel geometry (1200 x 657). |
| `engine/engine-worklet.js` | `MainDSPEngine.cpp` and friends | Ported from the template for listening only. **Do not port back**, except for `aux` below. |

## The one addition: `aux`

Delay feedback and reverb decay each have a small slider under the mode switch. That needs one more 0..1 parameter on those two slots, smoothed like x and y, and one more stage method: `setAux(float a)`. Chorus and phaser do not use it.

## Behaviour worth keeping

- **Amount (Delay, Reverb)** scales what goes *into* the effect, so pulling it down lets the tail ring out. Lower half: effect rises under a full dry signal. Upper half: dry fades out. Top: wet only, for use on a send.
- At y = 0 with no tail left, every stage is a bit-exact bypass. No stage adds latency.
- Tails: report `getTailSeconds()` to the host.
- Mode switches never click. Settings are ramped per sample over about 60 ms; the reverb crossfades line lengths.
- Allocation only in `prepare()`.

## Stages

| Slot | Stage | X | Y | Aux | Modes |
|---|---|---|---|---|---|
| 1 | `DelayStage` | time, 20 ms to 1.2 s | amount | feedback, 0 to 95% | digital, tape, ping-pong |
| 2 | `ChorusStage` | rate, 0.05 to 5 Hz | depth | | classic, ensemble, vibrato |
| 3 | `PhaserStage` | rate, 0.02 to 5 Hz | depth | | 4, 8, 12 stage |
| 4 | `ReverbStage` | size, 0.5x to 1.5x | amount | decay, 0.2 to 12 s | room, plate, hall |

Input and output trims use the shipped -60 to +12 dB range. Delay time is free running; host tempo sync is not in the web build.
