# musicreturn.github.io

Audio demo page for **Emergence and Amplification of Motivic Recurrence in Self-Supervised Full-Length Music
Generation** (Yi, Li, Kuo, Shi, Bai).

A plain static site, served by GitHub Pages from the `main` branch root. No build step.

```
index.html            page text: overview (with the method figure), demos, citation
assets/css/style.css  styles (light and dark)
assets/js/demos.js    the list of audio demos  <- edit this to add demos
assets/js/main.js     players and rendering (no need to edit)
assets/js/roll.js     piano roll under a player (no need to edit)
assets/audio/         audio files, with their MIDI and SSRR's sections.csv
assets/img/           favicon, figures
```

## Adding audio demos

The demos only show the smoothed LSD model (T4m8 hybrid, K = 512), one card per prompt. Each card has one
player: the prompt runs straight into the continuation, and a marker shows where the model takes over.

1. Render the generated MIDI, prompt included, to one file per prompt:

   ```
   assets/audio/samples/prompt01/lsd.mp3      the prompt followed by the generated continuation
   ```

2. List the item in `assets/js/demos.js` (six placeholders, `prompt01` to `prompt06`, are already there) and
   set `promptEnd`, the second at which the prompt ends in that file:

   ```js
   { id: "prompt01", title: "Sample 1", note: "Held-out test performance", promptEnd: 4.2,
     markers: { lsd: [[58, "Motif returns"]] } }
   ```

   `promptEnd` shades the prompt on the timeline, draws the boundary line and adds a "Continuation starts"
   button; left at 0 there is no marker. `markers` add more clickable points. All fields are explained at the
   top of the file. Remove an item to drop its card, or add `prompt07`, `prompt08`, ... for more.

   A MIDI written by `generate_midi.py --mark_continuation` carries a text event named `continuation` at
   exactly that point, so as long as the audio starts at the MIDI's time 0, read it with:

   ```sh
   python -c "import pretty_midi, sys; print(*[f'{t.time:.2f}' for t in pretty_midi.PrettyMIDI(sys.argv[1]).text_events if t.text == 'continuation'])" sample.mid
   ```

A player whose file is missing shows "Coming soon", so the page can go live before every file exists.

MP3 at 128–192 kbps keeps full-length pieces small. GitHub warns on files over 50 MB and rejects files over
100 MB.

## Piano roll and SSRR sections

With `roll: true` on an item in `assets/js/demos.js`, its player turns the timeline into an overview of the whole
piece and adds a zoomed piano roll that scrolls with the music and lights the notes being played. The returns and
restatements [SSRR](https://github.com/emianity/SSRR) finds are highlighted in both, and get a chip each.

The roll reads two files, both used as they are:

```
assets/audio/samples/prompt01/lsd.mid    the MIDI lsd.mp3 was rendered from: the notes
assets/audio/samples/sections.csv        SSRR's sections for every MIDI file in samples/
```

`sections.csv` is the file SSRR's `ssrr-markers` writes. Run it on the folder, then copy the CSV in (the
command also writes marked copies of the MIDI files into `--out`, which the site does not use):

```sh
pip install ssrr-midi                      # SSRR; or pip install . in a clone of it
rm -rf /tmp/ssrr-samples                   # start afresh: a rerun skips files already marked there
ssrr-markers assets/audio/samples --out /tmp/ssrr-samples
cp /tmp/ssrr-samples/sections.csv assets/audio/samples/
```

Run it again whenever a MIDI file is added or changed. Each row's `midi_filename` (e.g. `prompt01/lsd.mid`) is
matched to the demo whose MIDI has that path; a demo without a row gets the piano roll without highlights. If the
MIDI carries a `continuation` text event and `promptEnd` is left at 0, the page takes the prompt's end from it.

The overview is drawn in blocks that stay put wherever the playhead is: each return and restatement as the CSV
gives it, and the rest of the music their earlier passages (`earlier` in the CSV) cover ("Repeated later"), cut
where those passages start and end. Edges closer than 2 s, SSRR's shortest section, count as one: at a section's
edge if one is that near, else at their mean. A repeat is outlined on, and named by, the blocks its earlier
passages cover (and the earlier repeats they overlap by 2 s or more), neighbouring blocks between repeats joined;
the button's tooltip gives SSRR's own match. The rules use SSRR's sizes and nothing of any one piece;
`PianoRoll.structure` gives the blocks for a CSV row's sections.

The notes are placed by the audio's clock, so **the audio must start at the MIDI's time 0** and play at its tempo.
A bounce from a DAW that runs on past the end is fine to trim, e.g.
`ffmpeg -i bounce.mp3 -t 193 -c:a copy -map_metadata -1 lsd.mp3`.

The roll's files are fetched, so it shows only when the page is served over HTTP (GitHub Pages, or the preview
below), not when `index.html` is opened as a file.

## Previewing locally

```sh
npx http-server -c-1        # needs Node.js; -c-1 turns caching off, so edits show on reload
# open http://localhost:8080
```

`python3 -m http.server 8000` also serves the page, but it cannot send part of a file, so Chrome cannot seek in
the audio there (clicking the timeline or a chip does nothing); GitHub Pages and `http-server` can. Opening
`index.html` directly plays the audio but cannot show the piano roll: a page opened as a file may not read the
MIDI and `sections.csv`, and says so in place of the roll.

## Google Analytics

The GA4 snippet sits in the `<head>` of `index.html`, with the Measurement ID (`G-5L2KZG2HDP`, from Admin ->
Data streams in Google Analytics) in its last line. While the ID is empty, or when the page is opened locally
(`file://`, localhost), nothing is loaded.

Besides page views, the first play of each sample in a visit sends an `audio_play` event with `audio_title`
(e.g. `Sample 1`). To break plays down by sample in reports, register `audio_title` once as an event-scoped
custom dimension (Admin -> Custom definitions); until then events still count, and show by name in Realtime.

## Placeholders to fill in

Search `index.html` for `EDIT:`: paper link and the final BibTeX. In `assets/js/demos.js`, `EDIT:` marks the `promptEnd` values.
