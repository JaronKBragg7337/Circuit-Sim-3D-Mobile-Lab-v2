# Circuit Sim 3D — Mobile Lab v2

A mobile-first 3D Arduino and breadboard workbench. It combines a procedural Three.js scene, a nodal circuit solver, ATmega328P machine-code emulation, analog input, PWM, serial, LCD decoding, audio feedback, and touch-friendly circuit construction.

## Try it online

**[Open Circuit Sim 3D — Mobile Lab](https://jaronkbragg7337.github.io/Circuit-Sim-3D-Mobile-Lab-v2/)**

It runs directly in a modern web browser, including on phones and tablets. Nothing needs to be installed.

## Mobile controls

- Tap **☰** to open the searchable component drawer.
- Choose a component, then tap a breadboard hole to place it.
- Tap a component to open its bottom-sheet properties.
- Choose **Move component**, then drag it to a new hole.
- Use **Wire mode**, then tap the two endpoints.
- Drag empty space with one finger to orbit; pinch to zoom; use two fingers to pan.
- Tap **•••** for speed, Reset, Serial, Sketch, named saves, Undo/Redo, and JSON import/export.
- Only one bottom sheet can be open at a time, preventing the panel collisions that occurred in the original phone layout.

## New in v2

- Safe-area-aware mobile toolbar with 44 px touch targets and no horizontal overflow.
- Searchable, categorized two-column mobile component browser.
- Mutually exclusive bottom sheets for components, properties, serial, sketch, and workbench tools.
- Intentional touch movement so selecting a part does not accidentally relocate it.
- Named local saves, autosave restoration, undo/redo, and portable JSON import/export.
- Locally bundled runtime dependencies for reliable/offline loading.
- Detailed four-lead RGB LED with independently solved red, green, and blue dies.
- Detailed glass diode with forward drop and reverse blocking.
- Detailed electrolytic capacitor with a time-dependent charge model and reverse-polarity warning.
- Three matching presets: **RGB Color Lab**, **Diode Protected LED**, and **Capacitor Fade**.

## Verification

Run the DOM-free circuit regression suite with:

```bash
npm test
```

The suite covers original LED behavior, supply-short detection, diode direction, RGB channels, capacitor charging, and LCD decoding.

## Project file format

Exported `.circuit.json` files include component types, IDs, positions, rotations, properties, wire endpoints and colors, firmware selection, run state, and camera position. Files identify themselves with `format: "circuit-sim-3d"` and `version: 2`.

Third-party licenses are included under `vendor/licenses/`.
