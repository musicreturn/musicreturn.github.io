/* Piano roll for a player: the whole piece drawn into the player's timeline, and a zoomed view that scrolls
   with the music and lights the notes sounding now. Returns and restatements found by SSRR are highlighted
   in both.

   Data, read as they are:
     <system>.mid    beside the audio: the notes, and the prompt's end if a "continuation" text event marks it
     sections.csv    in the section's folder, as SSRR's ssrr_markers.py writes it: its row for that MIDI
                     (midi_filename) gives the sections

   main.js creates one per player once its audio has loaded (PianoRoll.load). No dependencies. */
(function () {
  "use strict";

  var KINDS = { Return: 1, Restatement: 2 };
  var NAMES = ["", "Return", "Restatement", "Repeated later"];
  var SOURCE = 3; // a passage that a later return or restatement brings back
  var KEY_W = 22; // keyboard strip, CSS px
  var AHEAD = 0.75; // share of the zoomed view after the playhead
  var LISTED = 3; // earlier passages named at once (SSRR's markers name three)
  var SNAP = 2; // seconds: SSRR's MIN_OTHER_S, the shortest stretch it keeps; finer edges are one
  var BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function fmt(t) {
    t = Math.max(0, Math.floor(t)); // as the player's clock shows it
    return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
  }

  function semis(k) {
    return k > 0 ? "+" + k : k < 0 ? "−" + -k : "0";
  }

  function span(a, b, shift) {
    return fmt(a) + "–" + fmt(b) + (shift ? " (" + semis(shift) + ")" : "");
  }

  // What a repeat brings back, with the transposition it comes back at: one value when all of SSRR's matches in
  // it agree, otherwise each value, as "0:00–0:20 (0, +5)".
  function blockSpan(f) {
    var sh = f.shifts;
    return sh.length === 1 ? span(f.start, f.end, sh[0]) : span(f.start, f.end) + " (" + sh.map(semis).join(", ") + ")";
  }

  // The parts of [a, b) outside every section (sorted, not overlapping).
  function outside(a, b, secs) {
    var out = [], x = a;
    secs.forEach(function (s) {
      if (s.end <= x || s.start >= b) return;
      if (s.start > x) out.push([x, s.start]);
      x = Math.max(x, s.end);
    });
    if (x < b) out.push([x, b]);
    return out;
  }

  // [[a, b], ...] sorted, with overlapping ranges joined, from ranges that start [a, b, ...].
  function merge(list) {
    var out = [];
    list.slice().sort(function (x, y) {
      return x[0] - y[0];
    }).forEach(function (x) {
      var last = out[out.length - 1];
      if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
      else out.push([x[0], x[1]]);
    });
    return out;
  }

  // "at 0:48, 1:05, 2:27 (+1 more)" for the repeats that bring a passage back.
  function atTimes(list) {
    return "at " + list.slice(0, LISTED).map(function (s) {
      return fmt(s.start);
    }).join(", ") + (list.length > LISTED ? " (+" + (list.length - LISTED) + " more)" : "");
  }

  function lowerBound(a, x) {
    var lo = 0, hi = a.length;
    while (lo < hi) {
      var m = (lo + hi) >> 1;
      if (a[m] < x) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  function palette() {
    var cs = getComputedStyle(document.documentElement);
    function v(name) {
      return cs.getPropertyValue(name).trim();
    }
    return {
      ink: v("--ink"), muted: v("--muted"), faint: v("--faint"), line: v("--line"), surface: v("--surface"),
      alt: v("--bg-alt"), zone: v("--prompt-zone"), keyW: v("--key-white"), keyB: v("--key-black"),
      kind: [v("--faint"), v("--return"), v("--restate"), v("--source")],
      sans: getComputedStyle(document.body).fontFamily
    };
  }

  function sizeCanvas(c) {
    var dpr = window.devicePixelRatio || 1;
    var w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    var ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  /* ---------- reading the data ---------- */

  /* The notes of a standard MIDI file, read as pretty_midi (and so SSRR) reads them: tempo from the first track
     only, note-offs (or note-ons at velocity 0) pairing with the note-ons of the same track, channel and pitch,
     drums (channel 10) left out. Returns { notes: [[onset s, duration s, pitch, velocity], ...], promptEnd }. */
  function parseMidi(buf) {
    var b = new Uint8Array(buf), pos = 0;
    function u32() {
      var v = ((b[pos] << 24) | (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3]) >>> 0;
      pos += 4;
      return v;
    }
    function u16() {
      var v = (b[pos] << 8) | b[pos + 1];
      pos += 2;
      return v;
    }
    function vlq() {
      var v = 0, c;
      do {
        c = b[pos++];
        v = v * 128 + (c & 0x7f);
      } while (c & 0x80 && pos < b.length);
      return v;
    }
    function tag() {
      var t = String.fromCharCode(b[pos], b[pos + 1], b[pos + 2], b[pos + 3]);
      pos += 4;
      return t;
    }
    if (tag() !== "MThd") throw new Error("not a MIDI file");
    var hlen = u32(), hpos = pos;
    u16();
    var ntrk = u16(), div = u16();
    pos = hpos + hlen;

    var tempos = [[0, 500000]], raw = [], texts = [], track = 0;
    while (track < ntrk && pos + 8 <= b.length) {
      var id = tag(), size = u32(), end = Math.min(b.length, pos + size);
      if (id !== "MTrk") {
        pos = end;
        continue;
      }
      var tick = 0, run = 0, open = {};
      while (pos < end) {
        tick += vlq();
        var st = b[pos];
        if (st & 0x80) {
          pos++;
          if (st < 0xf0) run = st;
        } else {
          st = run; // running status
        }
        if (st === 0xff) {
          var type = b[pos++], len = vlq(), data = b.subarray(pos, pos + len);
          pos += len;
          if (type === 0x51 && len === 3 && track === 0) tempos.push([tick, (data[0] << 16) | (data[1] << 8) | data[2]]);
          else if (type === 0x01 || type === 0x05) texts.push([tick, String.fromCharCode.apply(null, data)]);
        } else if (st === 0xf0 || st === 0xf7) {
          var skip = vlq(); // read first: vlq() moves pos past the length itself
          pos += skip;
        } else if (st >= 0x80 && st < 0xf0) {
          var hi = st & 0xf0, ch = st & 0x0f, d1 = b[pos++];
          var d2 = hi === 0xc0 || hi === 0xd0 ? 0 : b[pos++];
          var key = ch * 128 + d1;
          if (hi === 0x90 && d2 > 0) {
            (open[key] = open[key] || []).push([tick, d2]);
          } else if ((hi === 0x80 || hi === 0x90) && open[key]) {
            // One note-off closes every earlier note-on of its pitch; one at this very tick stays open.
            var keep = [];
            open[key].forEach(function (o) {
              if (o[0] !== tick) {
                if (ch !== 9) raw.push([o[0], tick, d1, o[1]]);
              } else keep.push(o);
            });
            if (keep.length && keep.length < open[key].length) open[key] = keep;
            else delete open[key];
          }
        } else {
          break; // not a file event: give up on this track
        }
      }
      pos = end;
      track++;
    }

    // Ticks to seconds, under the tempo map of the first track (or SMPTE time).
    tempos.sort(function (x, y) {
      return x[0] - y[0];
    });
    var smpte = div & 0x8000, map = [];
    var tpb = div, secAt = 0;
    tempos.forEach(function (tp, i) {
      if (i) {
        var prev = map[map.length - 1];
        secAt = prev[1] + ((tp[0] - prev[0]) * prev[2]) / 1e6 / tpb;
      }
      map.push([tp[0], secAt, tp[1]]);
    });
    function sec(t) {
      if (smpte) return t / ((256 - (div >> 8)) * (div & 0xff));
      var lo = 0, hi = map.length - 1;
      while (lo < hi) {
        var m = (lo + hi + 1) >> 1;
        if (map[m][0] <= t) lo = m;
        else hi = m - 1;
      }
      var seg = map[lo];
      return seg[1] + ((t - seg[0]) * seg[2]) / 1e6 / tpb;
    }
    var notes = raw.map(function (r) {
      var a = sec(r[0]);
      return [a, sec(r[1]) - a, r[2], r[3]];
    });
    notes.sort(function (x, y) {
      return x[0] - y[0] || x[2] - y[2];
    });
    var promptEnd = null;
    texts.forEach(function (x) {
      if (x[1].trim().toLowerCase() === "continuation" && promptEnd == null) promptEnd = sec(x[0]);
    });
    return { notes: notes, promptEnd: promptEnd };
  }

  /* Rows of a CSV file (RFC 4180, as Python's csv writes it) as objects keyed by the header. */
  function parseCsv(text) {
    var rows = [], row = [], f = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c !== '"') f += c;
        else if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else if (c === '"') q = true;
      else if (c === ",") {
        row.push(f);
        f = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(f);
        rows.push(row);
        row = [];
        f = "";
      } else f += c;
    }
    if (f || row.length) {
      row.push(f);
      rows.push(row);
    }
    var head = rows.shift() || [];
    return rows.map(function (r) {
      var o = {};
      head.forEach(function (h, k) {
        o[h] = r[k];
      });
      return o;
    });
  }

  function get(url, as) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + ": " + r.status);
      return r[as]();
    });
  }

  var tables = {}; // one fetch of a sections.csv for all its players

  /* The row of sections.csv for a MIDI file: the one whose midi_filename is its path relative to the CSV's folder,
     else the longest midi_filename the file's URL ends with (as /<midi_filename>), so that neither the order of
     the rows nor a shorter path such as lsd.mid beside prompt01/lsd.mid decides it. */
  function matchRow(rows, name, midiUrl) {
    var best = null;
    for (var i = 0; i < rows.length; i++) {
      var f = rows[i].midi_filename || "";
      if (f === name) return rows[i];
      if (f && midiUrl.slice(-f.length - 1) === "/" + f && (!best || f.length > best.midi_filename.length)) best = rows[i];
    }
    return best;
  }

  /* The roll's data for a MIDI file and the sections.csv that covers it: { notes, promptEnd, sections }.
     sections is null when the CSV is missing or has no row for the file. */
  function load(midiUrl, csvUrl) {
    var dir = csvUrl.replace(/[^/]*$/, "");
    var name = midiUrl.indexOf(dir) === 0 ? midiUrl.slice(dir.length) : midiUrl;
    tables[csvUrl] = tables[csvUrl] || get(csvUrl, "text").then(parseCsv);
    var sections = tables[csvUrl].then(
      function (rows) {
        var row = matchRow(rows, name, midiUrl);
        return row ? JSON.parse(row.sections) : null;
      },
      function () {
        return null;
      }
    );
    return Promise.all([get(midiUrl, "arrayBuffer").then(parseMidi), sections]).then(function (x) {
      return { notes: x[0].notes, promptEnd: x[0].promptEnd, sections: x[1] };
    });
  }

  /* The repeats of a piece and the blocks of its overview, from SSRR's sections. Returns { sections: the returns
     and restatements in time order, each { start, end, kind, earlier: SSRR's earlier passages, from: the blocks
     it brings back, shown: the same with neighbouring blocks between repeats joined, as named and outlined },
     blocks: the blocks some later repeat brings back, in time order, each { start, end, kind, later } }.

     Blocks are the same wherever the playhead is. Each return or restatement is one. The rest of the music the
     earlier passages cover is cut where those passages start and end, with edges closer than SNAP taken as one,
     since SSRR resolves nothing finer: an edge that near a section's edge is that edge, and edges that near each
     other meet at their mean. A repeat brings back the blocks its earlier passages cover, and the repeats before
     it that they overlap by at least SNAP, and is outlined on them: outlines, tints and bars share the blocks'
     edges. */
  function structure(all) {
    var secs = all
      .filter(function (s) {
        return KINDS[s.kind];
      })
      .map(function (s) {
        return { start: s.start, end: s.end, kind: KINDS[s.kind], earlier: s.earlier || [] };
      })
      .sort(function (a, b) {
        return a.start - b.start;
      });
    function overlap(e, b) {
      return Math.min(e[1], b.end) - Math.max(e[0], b.start);
    }

    // The parts of the earlier passages outside every repeat: [start, end, passage, its repeat].
    var parts = [];
    secs.forEach(function (s) {
      s.earlier.forEach(function (e) {
        outside(e[0], e[1], secs).forEach(function (x) {
          parts.push([x[0], x[1], e, s]);
        });
      });
    });
    // Where each of their edges is taken to be: at a section's edge within SNAP, else with the edges within SNAP
    // of it (counted from the first of them) at their mean, on SSRR's quarter-second frames.
    var fixed = [], to = {}, loose = [];
    all.forEach(function (s) {
      fixed.push(s.start, s.end);
    });
    parts.forEach(function (x) {
      [x[0], x[1]].forEach(function (t) {
        var best = null;
        fixed.forEach(function (f) {
          if (Math.abs(f - t) < SNAP && (best === null || Math.abs(f - t) < Math.abs(best - t))) best = f;
        });
        if (best === null) loose.push(t);
        else to[t] = best;
      });
    });
    loose.sort(function (a, b) {
      return a - b;
    });
    var group = [];
    function settle() {
      var mean = group.reduce(function (a, t) {
        return a + t;
      }, 0) / group.length;
      group.forEach(function (t) {
        to[t] = Math.round(mean * 4) / 4;
      });
      group = [];
    }
    loose.forEach(function (t) {
      if (group.length && t - group[0] >= SNAP) settle();
      group.push(t);
    });
    if (group.length) settle();
    parts = parts
      .map(function (x) {
        return [to[x[0]], to[x[1]], x[2], x[3]];
      })
      .filter(function (x) {
        return x[1] > x[0];
      });

    // The blocks: the repeats, and the stretches the parts cover, cut at every edge of a part.
    var cuts = [];
    parts.forEach(function (x) {
      if (cuts.indexOf(x[0]) < 0) cuts.push(x[0]);
      if (cuts.indexOf(x[1]) < 0) cuts.push(x[1]);
    });
    cuts.sort(function (a, b) {
      return a - b;
    });
    var blocks = secs.map(function (s) {
      return { start: s.start, end: s.end, kind: s.kind, later: [] };
    });
    merge(parts).forEach(function (r) {
      var at = [r[0]].concat(cuts.filter(function (t) {
        return t > r[0] && t < r[1];
      }), [r[1]]);
      for (var i = 0; i + 1 < at.length; i++) blocks.push({ start: at[i], end: at[i + 1], kind: SOURCE, later: [] });
    });

    secs.forEach(function (s) {
      // [{ block, match: its earlier passages that lie in the block, shifts: their transpositions, each once }]
      s.from = [];
      s.earlier.forEach(function (e) {
        var mine = parts.filter(function (x) {
          return x[2] === e && x[3] === s;
        });
        var got = blocks.filter(function (b) {
          if (b.start >= s.start) return false; // a figure repeated back to back runs on into its own repeat
          if (b.kind !== SOURCE) return overlap(e, b) >= SNAP;
          return mine.some(function (x) {
            return x[0] <= b.start && b.end <= x[1];
          });
        });
        // A passage too short to keep a block of its own (edges all within SNAP) is named by what it touches,
        // or else gets a block of its own after all.
        if (!got.length) {
          got = blocks.filter(function (b) {
            return b.start < s.start && overlap(e, b) > 0;
          });
        }
        if (!got.length) {
          outside(e[0], e[1], secs).forEach(function (x) {
            var b = { start: x[0], end: x[1], kind: SOURCE, later: [] };
            blocks.push(b);
            got.push(b);
          });
        }
        got.forEach(function (b) {
          var f = s.from.filter(function (y) {
            return y.block === b;
          })[0];
          if (!f) s.from.push(f = { block: b, match: [], shifts: [] });
          f.match.push(e);
          if (f.shifts.indexOf(e[2] || 0) < 0) f.shifts.push(e[2] || 0);
        });
      });
      s.from.forEach(function (f) {
        f.shifts.sort(function (a, b) {
          return a - b;
        });
      });
      s.from.sort(function (a, b) {
        return a.block.start - b.block.start;
      });
      s.from.forEach(function (f) {
        f.block.later.push(s);
      });
      // What is named and outlined: its blocks, neighbouring blocks of the music between repeats as one.
      s.shown = [];
      s.from.forEach(function (f) {
        var last = s.shown[s.shown.length - 1], b = f.block;
        if (last && last.kind === SOURCE && b.kind === SOURCE && last.end === b.start) {
          last.end = b.end;
          f.match.forEach(function (e) {
            if (last.match.indexOf(e) < 0) last.match.push(e);
          });
          f.shifts.forEach(function (k) {
            if (last.shifts.indexOf(k) < 0) last.shifts.push(k);
          });
          last.shifts.sort(function (a, c) {
            return a - c;
          });
        } else {
          s.shown.push({ start: b.start, end: b.end, kind: b.kind, match: f.match.slice(), shifts: f.shifts.slice() });
        }
      });
    });
    return {
      sections: secs,
      blocks: blocks
        .filter(function (b) {
          return b.later.length;
        })
        .sort(function (a, b) {
          return a.start - b.start;
        })
    };
  }

  /* ---------- drawing ---------- */

  function PianoRoll(player, data) {
    var self = this;
    this.p = player;
    this.cur = null;

    // Notes, as parallel arrays sorted by onset.
    var notes = (data.notes || []).slice().sort(function (a, b) {
      return a[0] - b[0];
    });
    var n = notes.length;
    this.n = n;
    this.on = new Float64Array(n);
    this.off = new Float64Array(n);
    this.pitch = new Uint8Array(n);
    this.vel = new Uint8Array(n);
    this.kind = new Uint8Array(n);
    this.maxDur = 0;
    var lo = 127, hi = 0;
    notes.forEach(function (x, i) {
      self.on[i] = x[0];
      self.off[i] = x[0] + Math.max(x[1], 0.02);
      self.pitch[i] = x[2];
      self.vel[i] = x[3];
      self.maxDur = Math.max(self.maxDur, x[1]);
      lo = Math.min(lo, x[2]);
      hi = Math.max(hi, x[2]);
    });
    // At least three octaves, two semitones of headroom, within the piano.
    lo -= 2;
    hi += 2;
    while (hi - lo < 36) {
      lo--;
      hi++;
    }
    this.lo = Math.max(21, lo);
    this.hi = Math.min(108, hi);

    // The repeats, and the blocks of the overview (see structure).
    var st = structure(data.sections || []);
    this.sections = st.sections;
    this.srcSpans = st.blocks;
    var k = 0, q = 0;
    for (var i = 0; i < n; i++) {
      var t = this.on[i];
      while (k < this.sections.length && this.sections[k].end <= t) k++;
      while (q < this.srcSpans.length && this.srcSpans[q].end <= t) q++;
      var s = this.sections[k], sp = this.srcSpans[q];
      if (s && s.start <= t) this.kind[i] = s.kind;
      else if (sp && sp.start <= t) this.kind[i] = SOURCE;
    }

    if (!player.promptEnd && data.promptEnd) player.setPromptEnd(data.promptEnd);

    // Overview: the whole piece inside the player's timeline.
    var track = player.track;
    track.classList.add("has-map");
    this.map = el("canvas", "roll-map");
    this.map.setAttribute("aria-hidden", "true");
    track.insertBefore(this.map, track.firstChild);
    this.srcs = el("div", "roll-srcs");
    track.appendChild(this.srcs);
    this.win = el("div", "roll-window");
    track.appendChild(this.win);
    this.tip = el("div", "roll-tip");
    this.tip.setAttribute("aria-hidden", "true");
    track.appendChild(this.tip);

    // Zoomed view, legend and what is playing now.
    var box = player.rollBox;
    box.classList.remove("is-loading");
    this.view = box.querySelector(".roll-view");
    this.view.setAttribute("aria-hidden", "true");
    var meta = el("div", "roll-meta");
    this.now = el("p", "roll-now");
    meta.appendChild(this.now);
    var legend = el("p", "roll-legend");
    legend.hidden = !data.sections; // not analysed: nothing to explain
    [
      [1, "Return", "comes back after other music"],
      [2, "Restatement", "played again straight away"],
      [SOURCE, "Repeated later", "brought back by a later return or restatement"]
    ].forEach(function (x) {
      var item = el("span", "roll-key");
      item.title = x[2];
      item.appendChild(el("i", "sw sw-" + x[0]));
      item.appendChild(document.createTextNode(x[1]));
      legend.appendChild(item);
    });
    var about = el("a", "roll-about", "found by SSRR");
    about.href = "https://github.com/emianity/SSRR";
    legend.appendChild(about);
    meta.appendChild(legend);
    box.appendChild(meta);

    // A chip per repeat section, after the player's own.
    this.sections.forEach(function (s) {
      player.addChip(s.start, NAMES[s.kind], { swatch: "sw sw-" + s.kind });
    });

    this.bind();
    this.col = palette();
    this.layout();
  }

  PianoRoll.prototype.bind = function () {
    var self = this;
    var track = this.p.track;

    // The zoomed view seeks to the time clicked.
    this.view.addEventListener("click", function (e) {
      var r = self.view.getBoundingClientRect();
      var x = e.clientX - r.left;
      if (x < KEY_W) return;
      var t = self.t0 + ((x - KEY_W) / (r.width - KEY_W)) * self.span;
      self.p.seek(Math.max(0, t), false);
    });

    // Hovering the timeline shows the time and section under the pointer.
    track.addEventListener("pointermove", function (e) {
      var d = self.p.audio && self.p.audio.duration;
      if (e.pointerType !== "mouse" || !d) return;
      var r = track.getBoundingClientRect();
      var f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      var s = self.sectionAt(f * d), later = self.laterAt(f * d);
      self.tip.textContent = fmt(f * d) + (s ? " · " + NAMES[s.kind] + " of " + self.sources(s) : "") +
        (later.length ? " · repeated later " + atTimes(later) : "");
      self.tip.style.left = f * 100 + "%";
      // Kept over the timeline near its ends.
      self.tip.style.transform = f < 0.25 ? "translateX(-12px)" : f > 0.75 ? "translateX(calc(12px - 100%))" : "";
      self.tip.classList.add("is-on");
    });
    track.addEventListener("pointerleave", function () {
      self.tip.classList.remove("is-on");
    });

    if ("ResizeObserver" in window) {
      var ro = new ResizeObserver(function () {
        self.layout();
        self.p.update();
      });
      ro.observe(this.view);
      ro.observe(track);
    }
    if (window.matchMedia) {
      var mq = window.matchMedia("(prefers-color-scheme: dark)");
      var redo = function () {
        self.col = palette();
        self.layout();
        self.p.update();
      };
      if (mq.addEventListener) mq.addEventListener("change", redo);
      else if (mq.addListener) mq.addListener(redo);
    }
  };

  PianoRoll.prototype.sectionAt = function (t) {
    for (var i = 0; i < this.sections.length; i++) {
      var s = this.sections[i];
      if (s.start <= t && t < s.end) return s;
    }
    return null;
  };

  // The repeats still to come that bring back the block at time t (the same anywhere in the block).
  PianoRoll.prototype.laterAt = function (t) {
    for (var i = 0; i < this.srcSpans.length; i++) {
      var b = this.srcSpans[i];
      if (b.start <= t && t < b.end) {
        return b.later.filter(function (s) {
          return s.start > t;
        });
      }
    }
    return [];
  };

  PianoRoll.prototype.sources = function (s) {
    var list = s.shown.slice(0, LISTED).map(blockSpan);
    return list.join(", ") + (s.shown.length > LISTED ? " (+" + (s.shown.length - LISTED) + " more)" : "");
  };

  /* Size both canvases and draw the overview, once per size or theme; the playhead parts are DOM. */
  PianoRoll.prototype.layout = function () {
    var d = this.p.audio && this.p.audio.duration;
    if (!d || !isFinite(d)) return;
    this.d = d;
    this.v = sizeCanvas(this.view); // sized here, so drawing each frame forces no layout
    this.span = Math.max(6, Math.min(14, (this.v.w - KEY_W) / 80)); // seconds shown in the zoomed view
    this.m = sizeCanvas(this.map);
    this.drawMap();
  };

  /* The overview: the blocks, drawn the same wherever the playhead is. */
  PianoRoll.prototype.drawMap = function () {
    var m = this.m, d = this.d;
    if (!m || !d) return;
    var ctx = m.ctx, W = m.w, H = m.h, C = this.col;
    if (!W) return;
    ctx.clearRect(0, 0, W, H);
    var X = function (t) {
      return (t / d) * W;
    };
    // Tints: repeats in their colour, blocks brought back (where not repeats themselves) in the source colour.
    var secs = this.sections;
    var srcs = this.srcSpans.filter(function (b) {
      return b.kind === SOURCE;
    });
    ctx.globalAlpha = 0.16;
    srcs.concat(secs).forEach(function (b) {
      ctx.fillStyle = C.kind[b.kind];
      ctx.fillRect(X(b.start), 0, X(b.end) - X(b.start), H);
    });
    // Edges: repeats along the top, blocks brought back along the bottom (both where they coincide).
    ctx.globalAlpha = 1;
    secs.forEach(function (s) {
      ctx.fillStyle = C.kind[s.kind];
      ctx.fillRect(X(s.start), 0, X(s.end) - X(s.start), 4);
    });
    ctx.fillStyle = C.kind[SOURCE];
    this.srcSpans.forEach(function (b) {
      ctx.fillRect(X(b.start), H - 4, X(b.end) - X(b.start), 4);
    });
    // Notes in the colour of the block they sound in, cut where it changes: a note held past a block's edge turns
    // plain there instead of running on in the block's colour.
    var bands = srcs.concat(secs).map(function (b) {
      return [b.start, b.end, b.kind];
    });
    bands.sort(function (a, b) {
      return a[0] - b[0];
    });
    var top = 6, bottom = H - 6, rows = this.hi - this.lo + 1;
    var rh = (bottom - top) / rows, nh = Math.max(1, rh);
    function piece(a, b, k, y, first) {
      var w = X(b) - X(a);
      if (w < 1 && !first) return; // a sliver past an edge; a note's first piece always shows
      ctx.fillStyle = C.kind[k];
      ctx.globalAlpha = k ? 0.95 : 0.6;
      ctx.fillRect(X(a), y, Math.max(1, w), nh);
    }
    for (var i = 0; i < this.n; i++) {
      var a = this.on[i], b = this.off[i], y = top + (this.hi - this.pitch[i]) * rh, x = a;
      for (var q = 0; q < bands.length && bands[q][0] < b; q++) {
        var bd = bands[q];
        if (bd[1] <= x) continue;
        if (bd[0] > x) {
          piece(x, bd[0], 0, y, x === a);
          x = bd[0];
        }
        var e = Math.min(b, bd[1]);
        piece(x, e, bd[2], y, x === a);
        x = e;
      }
      if (x < b) piece(x, b, 0, y, x === a);
    }
    ctx.globalAlpha = 1;
  };

  PianoRoll.prototype.draw = function (t) {
    if (!this.d) return;
    this.t0 = t - this.span * (1 - AHEAD);
    this.drawView(t);

    var d = this.d;
    var a = Math.max(0, this.t0), b = Math.min(d, this.t0 + this.span);
    this.win.style.left = (a / d) * 100 + "%";
    this.win.style.width = (Math.max(0, b - a) / d) * 100 + "%";

    // What plays now, or the next repeat; rebuilt only when that changes.
    var s = this.sectionAt(t);
    var next = null;
    if (!s) {
      for (var i = 0; i < this.sections.length; i++) {
        if (this.sections[i].start > t) {
          next = this.sections[i];
          break;
        }
      }
    }
    var later = this.laterAt(t);
    if (later.length) next = null;
    // A section is first "next", then "now": the key tells the two apart.
    var key = (s ? "now" + s.start : next ? "next" + next.start : "none") + "|" +
      later.map(function (x) {
        return x.start;
      }).join(",");
    if (key !== this.cur) {
      this.cur = key;
      this.showNow(s, next, later);
    }
  };

  PianoRoll.prototype.showNow = function (s, next, later) {
    var self = this, p = this.p, d = this.d;
    var now = this.now;
    now.textContent = "";
    this.srcs.textContent = "";
    function jump(label, t) {
      var b = el("button", "roll-jump", label);
      b.type = "button";
      b.addEventListener("click", function () {
        p.seek(t, true);
      });
      return b;
    }
    if (s) {
      var name = el("strong", "roll-kind");
      name.appendChild(el("i", "sw sw-" + s.kind));
      name.appendChild(document.createTextNode(NAMES[s.kind]));
      now.appendChild(name);
      now.appendChild(document.createTextNode(" of "));
      s.shown.slice(0, LISTED).forEach(function (f, i) {
        if (i) now.appendChild(document.createTextNode(", "));
        var b = jump(blockSpan(f), f.start);
        var k = f.shifts.length === 1 ? f.shifts[0] : 0;
        b.title = "Play the earlier passage" +
          (k ? " (it comes back " + Math.abs(k) + " semitones " + (k > 0 ? "higher" : "lower") + ")" : "") +
          ". SSRR matched " + f.match.map(function (e) {
            return span(e[0], e[1], e[2]); // as SSRR wrote it, each with its own transposition
          }).join(", ") + " of it" + (f.shifts.length > 1 ? ", at different transpositions." : ".");
        now.appendChild(b);
      });
      s.shown.forEach(function (f) {
        outline(f.start, f.end, SOURCE); // all it brings back, also what the text leaves out
      });
      if (s.shown.length > LISTED) now.appendChild(document.createTextNode(" (+" + (s.shown.length - LISTED) + " more)"));
    }
    if (later.length) {
      // This music comes back later: say where, and outline the repeats that bring it back.
      if (s) {
        now.appendChild(document.createTextNode(" · repeated later at "));
      } else {
        var src = el("strong", "roll-kind");
        src.appendChild(el("i", "sw sw-" + SOURCE));
        src.appendChild(document.createTextNode("Repeated later"));
        now.appendChild(src);
        now.appendChild(document.createTextNode(" at "));
      }
      later.slice(0, LISTED).forEach(function (r, i) {
        if (i) now.appendChild(document.createTextNode(", "));
        var b = jump(fmt(r.start), r.start);
        b.title = "Play the " + NAMES[r.kind].toLowerCase() + " that brings this back";
        now.appendChild(b);
      });
      later.forEach(function (r) {
        outline(r.start, r.end, r.kind);
      });
      if (later.length > LISTED) now.appendChild(document.createTextNode(" (+" + (later.length - LISTED) + " more)"));
    } else if (next) {
      now.appendChild(document.createTextNode("Next: "));
      now.appendChild(jump(NAMES[next.kind] + " at " + fmt(next.start), next.start));
    }

    function outline(a, b, kind) {
      var box = el("span", "roll-src sw-line-" + kind);
      box.style.left = (a / d) * 100 + "%";
      box.style.width = ((b - a) / d) * 100 + "%";
      self.srcs.appendChild(box);
    }
  };

  PianoRoll.prototype.drawView = function (t) {
    var v = this.v;
    if (!v || !v.w) return;
    var ctx = v.ctx, W = v.w, H = v.h, C = this.col;
    var x0 = KEY_W, pw = W - KEY_W, sp = this.span, pps = pw / sp;
    var t0 = this.t0, t1 = t0 + sp;
    var lo = this.lo, hi = this.hi, rh = H / (hi - lo + 1);
    function X(s) {
      return x0 + (s - t0) * pps;
    }
    function Y(p) {
      return (hi - p) * rh;
    }
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, 0, pw, H);
    ctx.clip();

    // Rows of the black keys, and a line under every C.
    ctx.fillStyle = C.alt;
    for (var p = lo; p <= hi; p++) if (BLACK[p % 12]) ctx.fillRect(x0, Y(p), pw, rh);
    ctx.fillStyle = C.line;
    for (p = lo; p <= hi; p++) if (p % 12 === 0) ctx.fillRect(x0, Y(p) + rh - 0.5, pw, 1);

    // Seconds, with a time every 5 s.
    ctx.font = "10px " + C.sans;
    ctx.textBaseline = "alphabetic";
    for (var s = Math.ceil(t0); s <= t1; s++) {
      if (s < 0) continue;
      ctx.fillStyle = C.line;
      ctx.globalAlpha = s % 5 ? 0.5 : 1;
      ctx.fillRect(X(s) - 0.5, 0, 1, H);
      ctx.globalAlpha = 1;
      if (s % 5 === 0) {
        ctx.fillStyle = C.faint;
        ctx.fillText(fmt(s), X(s) + 3, H - 4);
      }
    }

    // The prompt, then the repeat sections.
    var pe = this.p.promptEnd;
    if (pe > t0) {
      ctx.fillStyle = C.zone;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(X(Math.max(0, t0)), 0, X(pe) - X(Math.max(0, t0)), H);
      ctx.globalAlpha = 1;
    }
    var bands = [], srcBands = [], secs = this.sections;
    this.srcSpans.forEach(function (sp) {
      if (sp.end < t0 || sp.start > t1) return;
      var a = Math.max(X(sp.start), x0), b = Math.min(X(sp.end), W);
      ctx.fillStyle = C.kind[SOURCE];
      ctx.globalAlpha = 0.1;
      outside(sp.start, sp.end, secs).forEach(function (x) {
        var xa = Math.max(X(x[0]), x0), xb = Math.min(X(x[1]), W);
        if (xb > xa) ctx.fillRect(xa, 0, xb - xa, H);
      });
      ctx.globalAlpha = 1;
      ctx.fillRect(a, H - 3, b - a, 3);
      srcBands.push([a, b, sp]);
    });
    secs.forEach(function (sec) {
      if (sec.end < t0 || sec.start > t1) return;
      var a = Math.max(X(sec.start), x0), b = Math.min(X(sec.end), W);
      ctx.fillStyle = C.kind[sec.kind];
      ctx.globalAlpha = 0.1;
      ctx.fillRect(a, 0, b - a, H);
      ctx.globalAlpha = 1;
      ctx.fillRect(a, 0, b - a, 3);
      bands.push([a, b, sec]);
    });

    // Notes: past ones faded, sounding ones lit.
    var lit = [];
    var i = lowerBound(this.on, t0 - this.maxDur);
    for (; i < this.n && this.on[i] <= t1; i++) {
      if (this.off[i] < t0) continue;
      var x = X(this.on[i]), w = Math.max(2, (this.off[i] - this.on[i]) * pps - 1);
      var y = Y(this.pitch[i]) + 0.5, h = Math.max(2, rh - 1);
      var k = this.kind[i];
      if (this.on[i] <= t && t < this.off[i]) {
        lit.push(i);
        continue;
      }
      ctx.fillStyle = C.kind[k];
      ctx.globalAlpha = (this.off[i] <= t ? 0.35 : 0.8) * (0.55 + (0.45 * this.vel[i]) / 127);
      ctx.fillRect(x, y, w, h);
    }
    ctx.globalAlpha = 1;
    for (var j = 0; j < lit.length; j++) {
      i = lit[j];
      var kk = this.kind[i];
      var lx = X(this.on[i]), lw = Math.max(2, (this.off[i] - this.on[i]) * pps - 1);
      var ly = Y(this.pitch[i]) - 0.5, lh = Math.max(3, rh + 1);
      ctx.fillStyle = kk ? C.kind[kk] : C.ink;
      ctx.shadowColor = kk ? C.kind[kk] : C.faint;
      ctx.shadowBlur = 8;
      ctx.fillRect(lx, ly, lw, lh);
      ctx.shadowBlur = 0;
      if (kk) {
        ctx.strokeStyle = C.ink;
        ctx.lineWidth = 1.25;
        ctx.strokeRect(lx + 0.5, ly + 0.5, lw - 1, lh - 1);
      }
    }

    // Names, kept in view while they last: repeats at the top, passages brought back at the bottom.
    ctx.font = "600 11px " + C.sans;
    ctx.textBaseline = "middle";
    var self = this;
    function tag(a, b, y, kind, long, short) {
      var lx = a + 6, room = b - lx - 6, label = long;
      if (room < 40) return;
      var tw = ctx.measureText(label).width;
      if (tw + 26 > room) label = short;
      tw = ctx.measureText(label).width;
      if (tw + 26 > room) return;
      ctx.fillStyle = C.surface;
      ctx.globalAlpha = 0.88;
      ctx.fillRect(lx, y, tw + 22, 18);
      ctx.globalAlpha = 1;
      ctx.fillStyle = C.kind[kind];
      ctx.fillRect(lx + 6, y + 5, 8, 8);
      ctx.fillStyle = C.muted;
      ctx.fillText(label, lx + 18, y + 9.5);
    }
    bands.forEach(function (bd) {
      tag(bd[0], bd[1], 7, bd[2].kind, NAMES[bd[2].kind] + " of " + self.sources(bd[2]), NAMES[bd[2].kind]);
    });
    srcBands.forEach(function (bd) {
      // The repeats still ahead of the playhead (all of them once it has passed every one).
      var ahead = bd[2].later.filter(function (r) {
        return r.start > t;
      });
      tag(bd[0], bd[1], H - 30, SOURCE, NAMES[SOURCE] + " " + atTimes(ahead.length ? ahead : bd[2].later), NAMES[SOURCE]);
    });

    // Playhead.
    var px = X(t);
    ctx.fillStyle = C.ink;
    ctx.globalAlpha = 0.7;
    ctx.fillRect(px - 0.75, 0, 1.5, H);
    ctx.globalAlpha = 1;
    ctx.restore();

    // Keyboard, with the sounding keys lit.
    var on = {};
    lit.forEach(function (n) {
      on[self.pitch[n]] = self.kind[n] ? C.kind[self.kind[n]] : C.ink;
    });
    ctx.fillStyle = C.keyW;
    ctx.fillRect(0, 0, KEY_W, H);
    for (p = lo; p <= hi; p++) {
      if (!BLACK[p % 12] && on[p]) {
        ctx.fillStyle = on[p];
        ctx.fillRect(0, Y(p), KEY_W, rh);
      }
      if (p % 12 === 0 || p % 12 === 5) {
        ctx.fillStyle = C.line;
        ctx.fillRect(0, Y(p) + rh - 0.5, KEY_W, 1);
      }
    }
    for (p = lo; p <= hi; p++) {
      if (!BLACK[p % 12]) continue;
      ctx.fillStyle = on[p] || C.keyB;
      ctx.fillRect(0, Y(p), KEY_W * 0.62, rh);
    }
    ctx.fillStyle = C.line;
    ctx.fillRect(KEY_W - 1, 0, 1, H);
  };

  PianoRoll.load = load;
  PianoRoll.parseMidi = parseMidi;
  PianoRoll.parseCsv = parseCsv;
  PianoRoll.matchRow = matchRow;
  PianoRoll.structure = structure;
  window.PianoRoll = PianoRoll;
})();
