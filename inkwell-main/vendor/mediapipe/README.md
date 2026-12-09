# MediaPipe (blink check, Task #10)

Files here are copied unchanged from the npm package `@mediapipe/tasks-vision` **1.3.0** (Apache-2.0, see LICENSE and NOTICE):

- `vision_bundle.js`
- `wasm/vision_wasm_internal.js`, `wasm/vision_wasm_internal.wasm`

## One manual step: the face model

`face_landmarker.task` (about 4 MB) is **not** included. Download it once and put it in this folder.

Browser: open
https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
and save it as `vendor/mediapipe/face_landmarker.task`.

Windows PowerShell, from the project folder:

    curl.exe -L -o vendor/mediapipe/face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task

Commit it too, so teammates do not need to download it. Without it, face sign-in shows a clear "blink check is not set up" message and voice and demo logins still work.
