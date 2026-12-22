/* =====================================================================
 * Audio demo configuration
 * =====================================================================
 *
 * All demos come from one model: the T4m8 hybrid (8 Mamba-2 layers,
 * 4 attention blocks) trained with smoothed LSD weighting (K = 512).
 * Each item is one prompt.
 *
 * Each demo is ONE audio file: the prompt followed directly by the
 * generated continuation. The player shades the prompt and draws a
 * marker where the continuation starts, at `promptEnd` seconds.
 *
 * Audio files are found by convention:
 *
 *   assets/audio/<section>/<item>/<system>.mp3
 *
 * e.g. assets/audio/samples/prompt01/lsd.mp3
 *
 * To add a demo: drop the file in, list the item below and set its
 * promptEnd. A player whose file is missing shows "Coming soon", so the
 * page can go live before every file exists.
 *
 * Optional fields on an item:
 *   title      heading shown on the card (default: the id)
 *   note       one line under the heading: source piece, length...
 *   promptEnd  seconds into the file where the prompt ends and the
 *              continuation begins. Draws the boundary marker and a
 *              "Continuation starts" button that jumps there. If the
 *              generated MIDI carries a "continuation" text event, its
 *              time is this value (see README).
 *   markers    { <system>: [[seconds, "label"], ...] }
 *              clickable points on the timeline, e.g. where a motif
 *              first appears and where it returns.
 *   files      { <system>: "path/under/audioRoot.mp3" }
 *              overrides the conventional path.
 *   midi       true adds a MIDI download link to each player
 *              (same path, .mid extension).
 *   roll       true draws a piano roll under the player, with the
 *              returns and restatements SSRR finds highlighted. Reads
 *              <system>.mid beside the audio (the MIDI it was rendered
 *              from) and the section folder's sections.csv, written by
 *              SSRR's ssrr-markers (see README). Set it on a section to
 *              turn it on for every item; an item's own value wins.
 *
 * Example:
 *   { id: "prompt01", title: "Sample 1", note: "Held-out test performance",
 *     promptEnd: 4.2,
 *     markers: { lsd: [[12, "Motif A"], [58, "A returns"], [151, "A returns again"]] } }
 * ===================================================================== */

window.MUSICRETURN_DEMOS = {
  audioRoot: "assets/audio",
  audioExt: "mp3",

  systems: {
    lsd: { label: "Smoothed LSD (K = 512)", detail: "T4m8 hybrid + memory-aware weighting", tag: "ours" }
  },

  sections: {
    /* One card per prompt, one player per card: the prompt runs straight
       into the continuation. prompt: false drops the separate prompt
       player. */
    samples: {
      systems: ["lsd"],
      prompt: false,
      roll: true,
      items: [
        /* EDIT: set each promptEnd (seconds) once the audio is in. */
        { id: "prompt01", title: "Sample 1", promptEnd: 0, files: { lsd: "samples/prompt01/demo1.mp3" } },
        { id: "prompt02", title: "Sample 2", promptEnd: 0, files: { lsd: "samples/prompt02/demo2.mp3" } },
        { id: "prompt03", title: "Sample 3", promptEnd: 0, files: { lsd: "samples/prompt03/demo3.mp3" } }
      ]
    }
  }
};
