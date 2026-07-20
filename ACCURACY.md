# Accuracy methodology

Tape Forge separates format facts from camera-response approximations. It does not add generic “old video” damage. DVCAM, MiniDV, and HDV are digital tape systems; scanlines, VHS head switching, analog color crawl, random tape scratches, and fake dropouts would make a healthy recording less accurate.

## What is reproduced exactly

- Regional clock: 59.94 fields/s and 29.97 frames/s for NTSC, or 50 fields/s and 25 frames/s for PAL
- Bottom-field-first DV and top-field-first HDV field order
- 720×480 NTSC DV, 720×576 PAL DV, and 1440×1080 anamorphic HDV raster
- Correct sample aspect ratios for 4:3, 16:9 SD, and 16:9 HDV
- NTSC SMPTE 170M, PAL BT.601-625, and HDV BT.709 matrix/primary/transfer metadata
- 8-bit NTSC DV 4:1:1, PAL DV 4:2:0, or HDV MPEG-2 4:2:0 chroma structure
- DV at 25 Mb/s with 48 kHz 16-bit PCM, or HDV 1080i MPEG-2 Main Profile at High-1440 with 384 kb/s 48 kHz MPEG-1 Layer II audio
- HDV GOP length of 15 frames at 60i or 12 frames at 50i, with two B-frames
- A true camera-codec round trip before the browser playback copy
- A real interlaced DVD-Video MPEG-2/AC-3 generation for DVD-release copies

An exact 60.000 fps iPhone source is slowed by 0.1% to 59.94 instead of periodically dropping frames. Audio is conformed by the same amount. A native 59.94 source is left alone.

## What is measurement-guided

The HVR-Z1 profile uses Alan Roberts’ BBC/EBU camera evaluation as its main engineering reference. The implementation models:

- approximately 990×1080 sensor sampling before the 1440×1080 HDV raster;
- a residual optical/OLPF envelope after that upsample, then a detail circuit with mild overshoot (alias-prone edge ring);
- the modest extra horizontal resolution and visible edge ringing associated with the pixel-shifted three-CCD block and detail circuit;
- a restrained increase in red/blue saturation and a small magenta-to-red bias;
- nominal output noise near the measured roughly 43 dB luma SNR, with electronic gain increasing noise amplitude in dB;
- a standard/normal video response, not Cineframe or an invented film curve.

The PD170 profile follows Sony’s operating data and period testing: three 1/3-inch CCDs, roughly 340k effective video pixels per CCD, more than 520 measured horizontal TV lines, 60i/50i operation, a 43.2 mm-equivalent bare wide end, and the supplied 0.7× wide adapter. The pipeline applies a soft resolution envelope aimed at that TVL class before DV detail enhancement so a 4K iPhone source does not remain optically “too clean.” The camera and DVCAM versions use the same DV picture data; DVCAM changes tape speed and track pitch, which a file cannot represent.

The TRV950 profile follows Sony’s published three 1/4.7-inch CCD, 690k-active-pixel video, 49–588 mm-equivalent lens, interlaced capture, and camera-noise-reduction specifications. No comparable laboratory response report was found, so its color/detail/noise profile is intentionally more consumer-leaning (softer optics, stronger edge enhance, higher noise, stronger gain softness) and has lower confidence than the Z1 model.

### Look models

- **Studio** (default): measurement-guided optical envelope, video knee, gain-linked detail, fixed-pattern noise, and chroma bandwidth limiting described below.
- **V1 grade**: the first-release aesthetic grade from Tape Forge 1.0 — punchier `eq`, hard `colorlevels` highlight clip, single isotropic `unsharp`, mild `chromashift`, and simple grain — on the modern color/FOV/codec path.
- **Pure V1**: bit-for-bit recreation of the original 1.0 video filter graph: `setrange=limited` (no matrix conversion), original FOV crop (no zoom/adapter/sensor/16:9 electronic crop), the V1 grade stack, plain `fps` without NTSC 0.1% conform, no target matrix tagging, and the original on-camera audio filter when not set to source tone.

V1 modes were originally tuned near Camera response **70** and Noise **35** (Pure V1 snaps the UI to those). Studio is tuned near **100** / **50**.

### Signal path order (camera raster)

1. Fit / FOV crop and scale into the camera’s working raster (including Z1 sensor width and SD 16:9 electronic crop).
2. Soft anisotropic optical/OLPF envelope (`gblur` horizontal-biased).
3. Period-style grade (`eq`) and a mild highlight knee (`curves`) so upper midtones compress like video, not modern SDR.
4. Detail circuit (`unsharp`, gain-reduced; Z1 adds a short-radius ring). Gain models DNR-ish loss of fine enhancement.
5. Measurement-guided color bias where referenced (Z1).
6. Electronic noise: temporal + mild fixed-pattern component; voltage scales as `10^(gain dB / 20)`. At higher levels a one-pixel horizontal average introduces slight CCD-like spatial correlation.
7. Target matrix conversion, then chroma bandwidth limiting (`smartblur` on chroma only) before hard 4:1:1 / 4:2:0 subsample so chroma does not alias from full-bandwidth 4:4:4.
8. Field interlace with complex vertical anti-twitter low-pass, then the native codec.

Noise is synthesized at the target camera raster before compression. The `Noise calibration` control is centered at the profile’s nominal estimate. This is physically motivated, but it cannot reproduce the exact fixed-pattern and frequency distribution of an individual sensor. The knee and optical envelope are profile defaults tuned from published behavior, not per-unit lab curves.

## Geometry

The field-of-view match uses the selected iPhone main-camera equivalent focal length, the camcorder’s published equivalent focal length, the chosen zoom position, the output aspect crop, and—where applicable—the PD170’s 0.7× adapter. These are combined into one crop, so a 4:3 framing crop and a lens crop are not blindly applied twice.

SD 16:9 mode includes the period camera’s electronic vertical crop and rescale before the anamorphic DV raster. It therefore carries less vertical detail than 4:3, as the camera did. A 16:9 iPhone recording cannot contain the extra vertical view that a 4:3 camcorder with a wide adapter would have seen; use the crop guide while shooting and leave extra room.

## Color handling

SDR input is converted—not merely retagged—from its declared full/limited range and color metadata into a 10-bit 4:4:4 Rec.709 working signal. The camera response is applied there, followed by an explicit conversion to the target recording matrix and final 8-bit chroma sampling. Playback copies convert SD matrices back to tagged Rec.709 for consistent browser display.

PQ, HLG, and Dolby Vision sources are tone-mapped to Rec.709 before the camera model. This is a recovery path, not the ideal input. Apple Log is deliberately not guessed: Apple describes it as scene-referred BT.2020 log media and uses its own camera LUT for display rendering. Convert Apple Log to Rec.709 with Apple’s LUT before importing it, or record SDR in the first place.

## DVD and web cadence

`DVD-release rip` performs a camera master, then a standards-shaped 720×480/576 interlaced MPEG-2 DVD encode with AC-3 audio. The selectable 8, 5.5, or 3 Mb/s load controls actual codec stress. The review MP4 takes one frame from each interlaced frame, yielding the 29.97p/25p cadence commonly seen in DVD-derived uploads. Ripping data from a disc is lossless by itself; the visible loss comes from DVD authoring and any later transcode.

## What post cannot recover

- Missing field-rate motion from a 24/25/30p progressive source
- The original shutter exposure and motion blur
- Small-sensor depth of field, focus breathing, autofocus decisions, iris diffraction, or lens flare
- CCD vertical smear from highlights without inventing where the sensor would have overloaded
- Removal of iPhone rolling-shutter distortion or computational sharpening/denoising already baked into the source
- The exact gamma knee or highlight headroom once an SDR iPhone rendering has clipped or tone-mapped the scene
- Physical tape dropouts, head alignment, timecode, or deck-specific errors without modeling a particular damaged tape/deck

## References

- [BBC/EBU camera test: Sony HVR-Z1E and FX1E](https://downloads.bbc.co.uk/rd/pubs/whp/whp-pdf-files/WHP034_ADD20-Sony-HVRZ1E-FX1E.pdf)
- [Sony DSR-PD170P operating instructions](https://pro.sony/s3/cms-static-content/operation-manual/3087464531.pdf)
- [Period PD170 review and resolution/FOV measurements](https://www.videomaker.com/article/c5/10592-sony-dsr-pd170-dvcam-review/)
- [Sony DCR-TRV950 support and manuals](https://www.sony.com/electronics/support/camcorders-tape-camcorders/dcr-trv950)
- [Sony DCR-TRV950E specifications](https://www.sony.co.uk/electronics/support/camcorders-and-video-cameras-tape-camcorders/dcr-trv950e/specifications)
- [Original HDV format announcement and technical table](https://global.canon/ja/news/2003/hdv.html)
- [IEC 61883-4 MPEG-2 transport over IEEE 1394 preview](https://cdn.standards.iteh.ai/samples/13517/41e5d03e5afe4f7c92498d65923a72db/IEC-61883-4-2004.pdf)
- [Apple Final Cut Pro camera-LUT guidance](https://support.apple.com/guide/final-cut-pro/ver24f966423/mac)
- [Apple Log color-space definition](https://developer.apple.com/documentation/avfoundation/avcapturecolorspace/applelog)
- [FFmpeg filter documentation](https://ffmpeg.org/ffmpeg-filters.html)

