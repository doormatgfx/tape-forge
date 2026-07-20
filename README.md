# Tape Forge

Tape Forge is a local conversion studio for turning clean iPhone footage into historically grounded Sony DVCAM, MiniDV, and early HDV video. It does more than place a color filter over modern footage: every render passes through the target raster, temporal field structure, chroma sampling, and period recording codec.

Everything runs on the local computer. There is no upload service and no runtime package install.

## Browser preview and comparison

Brave and other Chromium browsers do not reliably play iPhone `.mov` containers or HEVC video directly. On those browsers, Tape Forge **skips** the browser-safe preview by default so upload → convert is not blocked by a proxy encode. Use **Load browser preview** when you want on-page playback or A/B review; A/B will also prepare the proxy on demand. Safari and other non-Chromium browsers still build the proxy after inspection. H.264 MOV sources are remuxed without changing their picture; other codecs are transcoded to H.264 when the installed FFmpeg can decode them. Encode-heavy proxies are limited to the first two minutes and are labeled as such in the source metadata. The proxy is only for the interface—the selected camera pipeline always uses the untouched original file.

After a sample or complete conversion, the A/B Review window synchronizes the source proxy and a browser-safe copy of the result. Its draggable wipe compares framing, color, sensor texture, field treatment, and codec response on the same moment. Tape-native masters also receive a temporary review proxy without changing the downloaded master.

## Start

Requirements:

- Node.js 20 or newer
- FFmpeg and FFprobe 6 or newer, available on `PATH`

From this folder:

```bash
./start.sh
```

Or:

```bash
npm start
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173). Converted files are also retained in the `outputs/` folder.

No `npm install` is necessary—the server and interface use only built-in Node/browser features.

## Camera profiles

| Profile | Native recording path | Field order | Native master |
| --- | --- | --- | --- |
| Sony DSR-PD170 | 720×480, 59.94i, DV 4:1:1 at 25 Mb/s | Bottom first | DV `.mov` |
| Sony DSR-PD170P | 720×576, 50i, DV 4:2:0 at 25 Mb/s | Bottom first | DV `.mov` |
| Sony HVR-Z1U | 1440×1080 anamorphic, 59.94i, MPEG-2 4:2:0 at 25 Mb/s, 15-frame GOP | Top first | HDV `.m2t` |
| Sony HVR-Z1E | 1440×1080 anamorphic, 50i, MPEG-2 4:2:0 at 25 Mb/s, 12-frame GOP | Top first | HDV `.m2t` |
| Sony DCR-TRV950 | 720×480, 59.94i, DV 4:1:1 at 25 Mb/s | Bottom first | DV `.mov` |

The enabled-by-default field-of-view match reproduces lens framing from a selectable 24, 26, or 28 mm-equivalent iPhone main camera. The PD170 begins around 43.2 mm equivalent, the Z1 around 32.5 mm in 16:9, and the TRV950 around 49 mm. A 1×–4× camcorder zoom control follows the period lens by cropping the high-resolution source, and the PD170 profile includes its supplied 0.7× wide adapter. Tape Forge combines optical matching with the selected aspect crop rather than applying both blindly. Turn matching off if framing was already recreated on location.

The Z1 profile now includes its measured roughly 990×1080 sensor sampling before the 1440×1080 HDV raster, pixel-shift/detail-circuit character, measured noise target, and published color tendencies. SD widescreen modes include the cameras’ electronic vertical crop and rescale instead of treating 16:9 as a lossless modern sensor mode.

The default “Playback copy” first creates the native intermediate, then decodes it to a broadly playable H.264 MP4. Both temporal fields are motion-adaptively deinterlaced into distinct 50p or 59.94p frames. This preserves the codec imprint and field motion while avoiding poor deinterlacing in browsers and social apps. “Tape-native master” retains the original interlaced structure.

“DVD-release rip” adds another real generation: camera master → 720×480/576 interlaced 4:2:0 MPEG-2 with DVD-style GOP and AC-3 audio → 29.97p/25p H.264 MP4. Choose an 8 Mb/s high-quality, 5.5 Mb/s typical, or 3 Mb/s long-play encode to control actual MPEG-2 stress. The final stage follows the common upload path that collapsed 59.94/50 temporal fields to 29.97/25 progressive frames. A bit-perfect disc rip itself causes no loss; DVD authoring and later transcoding do.

## Best iPhone capture settings

For an NTSC/60i profile:

- Shoot 59.94 or 60 fps with a 1/60 shutter. Exact 60.000 fps is conformed to 59.94 by a matched 0.1% video/audio slowdown, avoiding periodic frame drops.
- Use 4K and the highest practical bitrate; ProRes is useful but not required.
- Turn off HDR, Dolby Vision, Cinematic mode, Action mode, portrait blur, and automatic frame-rate reduction.
- Use the main 1× camera, select its actual 24/26/28 mm equivalent in Tape Forge, and lock exposure, white balance, and focus in a manual video app.
- Compose a little wider than the intended result when field-of-view matching is enabled; the iPhone main camera contains substantially more around the edges than these cameras did without a wide-angle adapter.
- Keep ISO low when you can. Add gain texture in Tape Forge instead of baking in aggressive iPhone noise reduction.
- Compose with a 4:3 guide for PD170/TRV950 or 16:9 for Z1 HDV.
- Standard optical stabilization is fine; avoid gimbal-perfect movement if handheld camcorder energy is the goal. Avoid fast pans that reveal iPhone rolling shutter, which three-CCD camcorders did not have.

For a PAL/50i profile, use 50 fps and a 1/50 shutter. This also avoids lighting flicker in most 50 Hz regions.

The most important setting is the source frame rate. A 30 fps **progressive** source can be encoded as 60i, but every pair of fields will originate from the same moment. Genuine NTSC 60i files are commonly reported as 29.97 fps because each complete interlaced frame contains two fields captured 1/59.94 second apart. Tape Forge reads field-order metadata, recognizes 29.97i as full field-rate motion, and separately warns about likely variable-frame-rate sources.

## What the converter models

- A true 50/59.94 fps-to-interlaced field conversion with a vertical anti-twitter low-pass
- Correct SD or 1440×1080 anamorphic raster and sample aspect ratio
- Camera-specific wide-end field-of-view matching from a 26 mm-equivalent iPhone source
- NTSC DV 4:1:1, PAL DV 4:2:0, or HDV 4:2:0 chroma
- Native DV intraframe or 25 Mb/s MPEG-2 long-GOP compression
- Three look models: **Studio** (measurement-guided), **V1 grade** (1.0 grade on the modern path), and **Pure V1** (full original 1.0 filter graph)
- Measurement-guided 3CCD-era color, optical/OLPF envelope, detail circuit (gain-softened), soft video knee, and gain-dependent electronic noise with a mild fixed-pattern component
- Chroma bandwidth limiting before DV 4:1:1 / 4:2:0 subsample so full-bandwidth working chroma does not alias
- Z1 sensor-resolution limiting before HDV encoding, mild alias-ring detail, and SD widescreen sensor crop/rescale behavior
- Explicit full/limited-range normalization and correct NTSC/PAL/HD color-matrix conversions
- HDR/PQ/HLG tone mapping to period Rec.709 when HDR cannot be avoided
- Clean/XLR, on-camera-mic approximation, or source-tone audio paths before the native 48 kHz recording codec

## What must happen while shooting

Post cannot accurately manufacture small-sensor depth of field, missing field-rate motion, the original shutter exposure, CCD vertical smear, period autofocus behavior, or lighting. It also cannot undo iPhone rolling shutter and computational processing already baked in. Tape Forge deliberately avoids generic VHS scanlines, head switching, analog color noise, and random tape damage: those are the wrong recording technology for a healthy digital tape.

The implementation basis, confidence levels, equations, format path, and known limits are documented in [ACCURACY.md](./ACCURACY.md).

## Verification

Run:

```bash
npm test
```

The tests validate the generated filter/encoder graphs and execute representative DV and HDV encodes when FFmpeg is available.

## Technical references

- [BBC/EBU engineering evaluation of the HVR-Z1E](https://downloads.bbc.co.uk/rd/pubs/whp/whp-pdf-files/WHP034_ADD20-Sony-HVRZ1E-FX1E.pdf)
- [Sony DSR-PD170P operating instructions](https://pro.sony/s3/cms-static-content/operation-manual/3087464531.pdf)
- [Sony DCR-TRV950 specifications](https://www.sony.co.uk/electronics/support/camcorders-and-video-cameras-tape-camcorders/dcr-trv950e/specifications)
- [Original HDV technical announcement](https://global.canon/ja/news/2003/hdv.html)
- [FFmpeg filter documentation](https://ffmpeg.org/ffmpeg-filters.html)

Tape Forge is an independent tool and is not affiliated with Sony or Apple. Camera names identify the recording systems being modeled.
