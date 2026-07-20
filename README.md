# Tape Forge

Tape Forge is a local conversion studio for turning clean iPhone footage into historically grounded Sony DVCAM, MiniDV, and early HDV video. It does more than place a color filter over modern footage: every render passes through the target raster, temporal field structure, chroma sampling, and period recording codec.

Everything runs on the local computer. There is no upload service and no runtime package install.

## Browser preview and comparison

Brave and other Chromium browsers do not reliably play iPhone `.mov` containers or HEVC video directly. Tape Forge therefore prepares a browser-safe MP4 viewing proxy after inspection. H.264 MOV sources are remuxed without changing their picture; other codecs are transcoded to H.264 when the installed FFmpeg can decode them. Encode-heavy proxies are limited to the first two minutes and are labeled as such in the source metadata. This proxy is only for the interface—the selected camera pipeline always uses the untouched original file.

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

The enabled-by-default “Match camcorder wide end” option also reproduces the lens framing relative to a 26 mm-equivalent iPhone main camera. The PD170 begins around 43.2 mm equivalent, the Z1 around 32.5 mm in 16:9, and the TRV950 around 49 mm. Tape Forge combines this lens crop with the selected 4:3/16:9 framing crop so it does not blindly apply both at full strength. Turn it off if the source was already shot zoomed-in, through a tele lens, or with framing intentionally matched on location.

The default “Playback copy” first creates the native intermediate, then decodes it to a broadly playable H.264 MP4. Both temporal fields are motion-adaptively deinterlaced into distinct 50p or 59.94p frames. This preserves the codec imprint and field motion while avoiding poor deinterlacing in browsers and social apps. “Tape-native master” retains the original interlaced structure.

“DVD-release rip” adds another real generation: camera master → 720×480/576 interlaced 4:2:0 MPEG-2 at 5.5 Mb/s with DVD-style GOP and AC-3 audio → 29.97p/25p H.264 MP4. The final stage intentionally follows the common period web-upload path that reduced 59.94/50 temporal fields to 29.97/25 progressive frames. This models the softness, extra chroma loss, ringing, motion-dependent macroblocking, and reduced motion cadence of footage distributed on DVD and later uploaded. A bit-perfect disc rip by itself does not degrade a video; the DVD authoring encode and later web transcode do.

## Best iPhone capture settings

For an NTSC/60i profile:

- Shoot 59.94 or 60 fps with a 1/60 shutter.
- Use 4K and the highest practical bitrate; ProRes is useful but not required.
- Turn off HDR, Dolby Vision, Cinematic mode, Action mode, portrait blur, and automatic frame-rate reduction.
- Use the main 1× camera and lock exposure, white balance, and focus in a manual video app.
- Compose a little wider than the intended result when “Match camcorder wide end” is enabled; the 26 mm iPhone view contains substantially more around the edges than these cameras did without a wide-angle adapter.
- Keep ISO low when you can. Add gain texture in Tape Forge instead of baking in aggressive iPhone noise reduction.
- Compose with a 4:3 guide for PD170/TRV950 or 16:9 for Z1 HDV.
- Standard optical stabilization is fine; avoid gimbal-perfect movement if handheld camcorder energy is the goal.

For a PAL/50i profile, use 50 fps and a 1/50 shutter. This also avoids lighting flicker in most 50 Hz regions.

The most important setting is the source frame rate. A 30 fps **progressive** source can be encoded as 60i, but every pair of fields will originate from the same moment. Genuine NTSC 60i files are also commonly reported as 29.97 fps because they contain 29.97 complete interlaced frames, each made from two fields captured 1/59.94 second apart. Tape Forge now reads the field-order metadata so it accepts 29.97i as full field-rate motion while still warning about 29.97p.

## What the converter models

- A true 50/59.94 fps-to-interlaced field conversion with a vertical anti-twitter low-pass
- Correct SD or 1440×1080 anamorphic raster and sample aspect ratio
- Camera-specific wide-end field-of-view matching from a 26 mm-equivalent iPhone source
- NTSC DV 4:1:1, PAL DV 4:2:0, or HDV 4:2:0 chroma
- Native DV intraframe or 25 Mb/s MPEG-2 long-GOP compression
- Restrained 3CCD-era saturation, edge enhancement, channel offset, highlight clipping, and electronic texture
- HDR/PQ/HLG tone mapping to period Rec.709 when HDR cannot be avoided
- 48 kHz camera-style audio filtering and light limiting (optional)

## What must happen while shooting

Post cannot accurately manufacture the small-sensor depth of field, field-rate motion exposure, CCD vertical smear, period autofocus behavior, zoom mechanics, or lighting. Tape Forge deliberately avoids adding generic VHS scanlines, head switching, or analog chroma noise: PD-series DVCAM and Z1 HDV are digital tape formats, so those artifacts would be the wrong recording technology. Healthy tape is usually clean; damaged-tape glitches are not part of the normal camera look.

## Verification

Run:

```bash
npm test
```

The tests validate the generated filter/encoder graphs and execute representative DV and HDV encodes when FFmpeg is available.

## Technical references

- [Sony DSR-PD170 specifications](https://www.sony.jp/pro/products/DSR-PD170/spec.html)
- [Sony DVCAM product catalogue](https://www.sony.jp/products/catalog/DVCAM_sou0803.pdf)
- [Sony HVR-Z1E operating instructions](https://pro.sony/s3/cms-static-content/operation-manual/2514607341.pdf)
- [FFmpeg filter documentation](https://ffmpeg.org/ffmpeg-filters.html)

Tape Forge is an independent tool and is not affiliated with Sony or Apple. Camera names identify the recording systems being modeled.
