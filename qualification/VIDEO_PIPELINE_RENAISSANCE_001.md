# Video pipeline renaissance — bounded first successor

**Status:** Experimental / Draft / HOLD. No production or physical GPU admission.
**Baseline:** PR #2, dcf6a52416e0cfa93c800567dacb4b212abc78a9.
The original historical photographic HTML, CPU algorithm, WGSL, native CUDA
sources and all archived qualification artifacts remain unchanged. No other
repository was modified. The previous failed TITAN stability gate is retained.

## Owner startup

Extract the successor checkout ZIP into a new directory. Run setup.bat to
install/update the pinned PNG2ANSI source and complete overlay (first installation
requires Internet). Run start.bat and open:
http://127.0.0.1:8000/experiments/webgpu/video.html

This is a source checkout evaluator, not an independently qualified offline
portable Windows runtime. Original still-image workbench and archived comparisons
remain available. No driver, TDR, registry, browser or machine-setting changes
are requested. Do not run CUDA on the TITAN RTX merely because this branch exists.

1. Select a local supported video, enter installed VRAM capacity (24 GiB for
   TITAN RTX), start with 80x25 / 4x8 / 4 MiB / independent.
2. Start a finite preview. Read the actual adapter and memory receipt; stop
   immediately on device loss, unexpected responsiveness or error. No fallback.
3. Save the receipt and last independent/selected ANSI. Seek to the same source
   position for matched conservative and stable previews; compare actual frame
   identities, not unmatched screen grabs.
4. Only after a clean first finite session, repeat one arm each at 80x40,
   160x45, 160x80, 320x160. Test 8x16 separately; do not infer sustained
   stability or 30/60 FPS admission from one burst. Never run arms concurrently.

The browser needs WebGPU and requestVideoFrameCallback. The preview uses the
existing FP32 matcher, source font and ordered vocabulary, one in-flight fit and
tile depth one. Browser source cropping and high-quality resampling are distinct
from the historical FFmpeg-Lanczos path. There is no native CUDA preview.
There is no lossless browser export. Each epoch stops after 30 accepted callbacks
or 30 seconds of playback, with a 10 s fit watchdog requesting device destruction.
A stop waits for the outstanding fit to settle; timers are not hard GPU deadlines.
Callback identity gaps and busy drops are separate; neither is a complete decoded
source-frame ledger. Source playback is muted initially; native source controls
provide timeline navigation and audio playback. A seek/pause ends the epoch.

## Temporal modes

Independent preserves the selected tuples exactly. Conservative can reuse the
previous selected tuple when mean absolute source RGB change per cell is <=3
and direct reconstructed sample RGB MSE increases by <=4. Stability-oriented
uses <=8 and <=25 respectively. Previous samples and tuples are private copies.
Global mean source change >20 or a non-increasing timestamp / >250 ms interval
resets reuse. These are research thresholds, not perceptual-optimal settings.
Raw versus stable cell change counts, direct sample MSE, retained cells and
maximum added cell MSE are reported. The regularizer is a post-fit candidate
choice; it is not a new globally optimal temporal matcher. No optical flow.
No numerical equivalence between alternative temporal selections is claimed.

## Offline export changes

The legacy 24-variant, <=720-frame GTX 1650 SUPER FP32 export remains a fixed
30 FPS prepared-PNG campaign. Native 2 GiB reserve, depth one, worker identity,
packet equivalence, finite contexts, timeouts and driver monitors are retained.
Regenerate the plan using prepare_cuda_export.mjs at the new source revision.
Historical plans must be replayed at their original source revision.
The successor records decode/resample pipe wait (not isolated demux/decode),
fit/transport, first-frame packet comparison, tuple packing, ANSI, hashes, writes,
context initialization and cleanup. Rendering verifies full tuple hash and
streams one exact tuple span at a time instead of retaining the whole archive.
It records reconstruction, encoder backpressure/drain, preview writing and audit.
Batch rates include fresh conversion and rendering; resumed phases are explicit
and do not contribute a fabricated fresh rate. Packaging wall time is separate.

The independent media audit uses ffprobe decoded frames (not header count only),
strictly increasing PTS, exact expected frame count, CFR tolerance of 1 ms,
and decoded selected audio coverage within the existing 150 ms tolerance.
It rejects unsupported variable cadence rather than claiming VFR support.
Audio is not sample-exact; pixel identity is established separately only by the
existing tuple/ANSI/preview checks. The audit adds decode overhead and reports it.
No new production video throughput is claimed.

## Executed evidence and remaining qualification

- GitHub baseline was inspected at the exact recorded PR #2 head.
- Host isolate checks of new temporal selector and preview ledger passed.
- Local Linux FFmpeg 7.1.5 smoke: synthetic 2-second, 60-frame 30 FPS clip with
  48 kHz audio; transcode output retained 60 decoded video frames, normalized
  timeline difference 0 seconds; decoded source/output audio endpoints
  2.005333/1.984000 seconds. A truncated 59-frame output was correctly rejected.
  This tests the media auditor, not the character graphics conversion pipeline.
- Node and Python host tests and syntax checks are wired into the existing
  validation workflow. Physical WebGPU/CUDA, Firefox/Chromium application,
  Windows extraction, full historical 719-frame campaign, new representative
  glyph video exports, VFR, GPU resource retention optimization and measured
  complete-pipeline 30/60 FPS all remain unqualified.
- The working execution environment could not clone GitHub directly; repository
  edits were made via the GitHub connector. No CUDA toolchain or NVIDIA GPU was
  available. This is a partial implementation and not a completed renaissance.
