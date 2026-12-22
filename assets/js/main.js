/* MusicReturn project page: renders the demos listed in demos.js and
   drives the audio players. The piano roll under a player is roll.js.
   No dependencies. */
(function () {
  "use strict";

  var ICON_PLAY =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  var ICON_PAUSE =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>';

  /* ---------- small helpers ---------- */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function fmt(t) {
    if (!isFinite(t) || t < 0) return "–:––";
    t = Math.floor(t);
    var h = Math.floor(t / 3600);
    var m = Math.floor((t % 3600) / 60);
    var s = String(t % 60).padStart(2, "0");
    return h ? h + ":" + String(m).padStart(2, "0") + ":" + s : m + ":" + s;
  }

  /* ---------- audio player ---------- */

  var current = null; // the player that is playing, if any

  // Only attach sources once a player is near the viewport.
  var lazy =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          function (entries) {
            entries.forEach(function (entry) {
              if (entry.isIntersecting) {
                lazy.unobserve(entry.target);
                entry.target._player.load();
              }
            });
          },
          { rootMargin: "400px 0px" }
        )
      : null;

  function Player(opts) {
    var self = this;
    this.src = opts.src;
    this.markers = (opts.markers || []).slice().sort(function (a, b) {
      return a[0] - b[0];
    });
    this.promptEnd = opts.promptEnd || 0;
    this.loaded = false;
    this.missing = false;
    this.dragging = false;
    this.raf = 0;

    var root = el("div", "player");
    root._player = this;
    this.root = root;

    var btn = el("button", "player-btn");
    btn.type = "button";
    btn.innerHTML = ICON_PLAY;
    btn.setAttribute("aria-label", "Play " + opts.label);
    this.btn = btn;
    this.label = opts.label;
    this.trackName = opts.trackName || opts.label;
    this.played = false;

    var track = el("div", "player-track");
    track.tabIndex = 0;
    track.setAttribute("role", "slider");
    track.setAttribute("aria-label", "Seek " + opts.label);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "0");
    track.setAttribute("aria-valuenow", "0");
    this.track = track;

    var rail = el("div", "player-rail");
    this.zone = el("div", "player-prompt");
    this.fill = el("div", "player-fill");
    rail.appendChild(this.zone);
    rail.appendChild(this.fill);
    track.appendChild(rail);
    this.ticks = el("div", "player-ticks");
    track.appendChild(this.ticks);

    this.time = el("span", "player-time", "–:––");

    var row = el("div", "player-row");
    row.appendChild(btn);
    row.appendChild(track);
    row.appendChild(this.time);
    root.appendChild(row);

    if (opts.midi) {
      var a = el("a", "player-midi", "MIDI");
      a.href = this.src.replace(/\.[^./]+$/, ".mid");
      a.setAttribute("download", "");
      a.setAttribute("aria-label", "Download MIDI: " + opts.label);
      row.appendChild(a);
    }

    // Piano roll (roll.js): space is kept for it until its data loads.
    this.rollUrl = opts.roll && window.PianoRoll ? opts.roll : null;
    if (this.rollUrl) {
      this.rollBox = el("div", "roll is-loading");
      this.rollBox.appendChild(el("canvas", "roll-view"));
      root.appendChild(this.rollBox);
    }

    // The boundary between prompt and continuation gets its own chip, first.
    this.chips = el("div", "player-chips");
    this.chips.hidden = true;
    root.appendChild(this.chips);
    if (this.promptEnd > 0) this.addChip(this.promptEnd, "Continuation starts", { boundary: true });
    this.markers.forEach(function (m) {
      self.addChip(m[0], m[1]);
    });

    btn.addEventListener("click", function () {
      self.toggle();
    });
    this.bindTrack();

    if (lazy) lazy.observe(root);
    else this.load();
  }

  // A clickable time under the player. opts: boundary (the prompt's end),
  // swatch (class of a colour key), first (put it before the others).
  Player.prototype.addChip = function (t, label, opts) {
    var self = this;
    opts = opts || {};
    var chip = el("button", opts.boundary ? "chip is-boundary" : "chip");
    chip.type = "button";
    chip.appendChild(el("span", "chip-time", fmt(t)));
    if (opts.swatch) chip.appendChild(el("i", opts.swatch));
    chip.appendChild(document.createTextNode(label));
    chip.addEventListener("click", function () {
      self.seek(t, true);
    });
    if (opts.first || opts.boundary) this.chips.insertBefore(chip, this.chips.firstChild);
    else this.chips.appendChild(chip);
    this.chips.hidden = false;
  };

  Player.prototype.setPromptEnd = function (t) {
    this.promptEnd = t;
    this.addChip(t, "Continuation starts", { boundary: true });
    this.layout();
  };

  Player.prototype.loadRoll = function () {
    var self = this;
    window.PianoRoll.load(this.rollUrl.midi, this.rollUrl.csv)
      .then(function (data) {
        self.roll = new window.PianoRoll(self, data);
        self.update();
      })
      .catch(function () {
        if (!self.rollBox) return;
        if (location.protocol === "file:") {
          // A page opened as a file may not read other files: say so, rather than drop the roll unseen.
          self.rollBox.className = "roll";
          self.rollBox.textContent = "";
          self.rollBox.appendChild(
            el("p", "roll-note", "The piano roll needs the page served over HTTP: in the site folder run " +
              "npx http-server -c-1 and open http://localhost:8080 (see README).")
          );
          return;
        }
        // No MIDI for this clip: the plain player stays.
        self.rollBox.remove();
        self.rollBox = null;
      });
  };

  Player.prototype.load = function () {
    if (this.audio) return;
    var self = this;
    var audio = new Audio();
    audio.preload = "metadata";
    this.audio = audio;

    audio.addEventListener("loadedmetadata", function () {
      self.loaded = true;
      self.root.classList.add("is-ready");
      self.track.setAttribute("aria-valuemax", String(Math.floor(audio.duration)));
      self.layout();
      self.update();
      if (self.rollUrl && !self.roll) self.loadRoll();
    });
    audio.addEventListener("error", function () {
      self.setMissing();
    });
    audio.addEventListener("play", function () {
      // Google Analytics, if loaded: once per player per visit, not on every resume.
      if (!self.played) {
        self.played = true;
        if (typeof window.gtag === "function") window.gtag("event", "audio_play", { audio_title: self.trackName });
      }
      if (current && current !== self) current.audio.pause();
      current = self;
      self.root.classList.add("is-playing");
      self.btn.innerHTML = ICON_PAUSE;
      self.btn.setAttribute("aria-label", "Pause " + self.label);
      self.tick();
    });
    audio.addEventListener("pause", function () {
      self.stopped();
    });
    audio.addEventListener("ended", function () {
      self.stopped();
    });
    audio.addEventListener("timeupdate", function () {
      if (!self.raf) self.update();
    });

    audio.src = this.src;
  };

  Player.prototype.setMissing = function () {
    this.missing = true;
    this.root.classList.add("is-missing");
    this.btn.disabled = true;
    this.btn.setAttribute("aria-label", this.label + ": audio coming soon");
    this.track.tabIndex = -1;
    this.track.setAttribute("aria-disabled", "true");
    this.time.textContent = "Coming soon";
    this.root.querySelectorAll(".chip, .player-midi").forEach(function (n) {
      n.hidden = true;
    });
    if (this.rollBox) this.rollBox.remove();
    this.rollBox = null;
    this.rollUrl = null;
  };

  Player.prototype.stopped = function () {
    if (current === this) current = null;
    this.root.classList.remove("is-playing");
    this.btn.innerHTML = ICON_PLAY;
    this.btn.setAttribute("aria-label", "Play " + this.label);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.update();
  };

  Player.prototype.toggle = function () {
    if (this.missing) return;
    if (!this.audio) this.load();
    if (this.audio.paused) {
      var p = this.audio.play();
      if (p && p.catch) p.catch(function () {});
    } else {
      this.audio.pause();
    }
  };

  Player.prototype.seek = function (t, play) {
    if (this.missing) return;
    if (!this.audio) this.load();
    var self = this;
    var go = function () {
      self.audio.currentTime = Math.max(0, Math.min(t, self.audio.duration || t));
      self.update();
      if (play && self.audio.paused) self.toggle();
    };
    if (this.loaded) go();
    else this.audio.addEventListener("loadedmetadata", go, { once: true });
  };

  Player.prototype.tick = function () {
    var self = this;
    this.update();
    this.raf = requestAnimationFrame(function () {
      self.tick();
    });
  };

  Player.prototype.update = function () {
    if (!this.audio || !this.loaded) return;
    var d = this.audio.duration;
    var t = this.audio.currentTime;
    this.fill.style.width = (d ? (t / d) * 100 : 0) + "%";
    this.time.textContent = fmt(t) + " / " + fmt(d);
    this.track.setAttribute("aria-valuenow", String(Math.floor(t)));
    this.track.setAttribute("aria-valuetext", fmt(t) + " of " + fmt(d));
    if (this.roll) this.roll.draw(t);
  };

  // Place the prompt shading and marker ticks once the duration is known.
  Player.prototype.layout = function () {
    var d = this.audio.duration;
    if (!d || !isFinite(d)) return;
    var self = this;
    if (this.roll) this.roll.layout();
    this.ticks.textContent = "";
    if (this.promptEnd > 0) {
      this.zone.style.width = Math.min(100, (this.promptEnd / d) * 100) + "%";
      this.zone.title = "Prompt (0:00–" + fmt(this.promptEnd) + ")";
      if (this.promptEnd < d) {
        var edge = el("span", "player-tick is-boundary");
        edge.style.left = (this.promptEnd / d) * 100 + "%";
        edge.title = "Continuation starts at " + fmt(this.promptEnd);
        this.ticks.appendChild(edge);
      }
    }
    this.markers.forEach(function (m) {
      if (m[0] > d) return;
      var tick = el("span", "player-tick");
      tick.style.left = (m[0] / d) * 100 + "%";
      tick.title = fmt(m[0]) + " " + m[1];
      self.ticks.appendChild(tick);
    });
  };

  Player.prototype.bindTrack = function () {
    var self = this;
    var track = this.track;

    function fraction(e) {
      var r = track.getBoundingClientRect();
      return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    }

    track.addEventListener("pointerdown", function (e) {
      if (self.missing) return;
      if (!self.loaded) {
        self.toggle();
        return;
      }
      self.dragging = true;
      track.setPointerCapture(e.pointerId);
      self.audio.currentTime = fraction(e) * self.audio.duration;
      self.update();
    });
    track.addEventListener("pointermove", function (e) {
      if (!self.dragging) return;
      self.audio.currentTime = fraction(e) * self.audio.duration;
      self.update();
    });
    ["pointerup", "pointercancel"].forEach(function (type) {
      track.addEventListener(type, function () {
        self.dragging = false;
      });
    });

    track.addEventListener("keydown", function (e) {
      if (self.missing || !self.loaded) return;
      var a = self.audio;
      var step = e.shiftKey ? 30 : 5;
      switch (e.key) {
        case "ArrowLeft":
        case "ArrowDown":
          a.currentTime = Math.max(0, a.currentTime - step);
          break;
        case "ArrowRight":
        case "ArrowUp":
          a.currentTime = Math.min(a.duration, a.currentTime + step);
          break;
        case "Home":
          a.currentTime = 0;
          break;
        case "End":
          a.currentTime = Math.max(0, a.duration - 1);
          break;
        case " ":
        case "Enter":
          self.toggle();
          break;
        default:
          return;
      }
      e.preventDefault();
      self.update();
    });
  };

  /* ---------- page rendering ---------- */

  var cfg = window.MUSICRETURN_DEMOS;
  if (!cfg) return;

  var root = (cfg.audioRoot || "assets/audio").replace(/\/+$/, "");
  var ext = cfg.audioExt || "mp3";
  var systems = cfg.systems || {};

  function srcFor(sectionId, item, key) {
    var custom = item.files && item.files[key];
    return root + "/" + (custom || sectionId + "/" + item.id + "/" + key + "." + ext);
  }

  function systemInfo(key) {
    return systems[key] || { label: key };
  }

  function badge(tag) {
    if (tag === "ours") return el("span", "badge badge-ours", "Ours");
    if (tag === "reference") return el("span", "badge badge-ref", "Reference");
    return null;
  }

  // A piano roll is drawn from <system>.mid beside the audio, with the
  // sections in the section folder's sections.csv (from SSRR), when the
  // item, or else its section, sets roll: true.
  function hasRoll(section, item) {
    return item.roll != null ? !!item.roll : !!section.roll;
  }

  function makePlayer(sectionId, item, key, label, withPrompt) {
    var src = srcFor(sectionId, item, key);
    var section = cfg.sections[sectionId];
    return new Player({
      src: src,
      roll: key !== "prompt" && hasRoll(section, item)
        ? { midi: src.replace(/\.[^./]+$/, ".mid"), csv: root + "/" + sectionId + "/sections.csv" }
        : null,
      label: label,
      trackName: (item.title || item.id) + (key === "prompt" ? " (prompt)" : ""),
      markers: item.markers && item.markers[key],
      promptEnd: withPrompt ? item.promptEnd : 0,
      midi: !!item.midi
    }).root;
  }

  function itemHead(item) {
    var head = el("header", "demo-head");
    head.appendChild(el("h4", null, item.title || item.id));
    if (item.note) head.appendChild(el("p", "demo-note", item.note));
    return head;
  }

  function renderCompare(sectionId, section) {
    var frag = document.createDocumentFragment();
    (section.items || []).forEach(function (item) {
      var card = el("article", "demo-card");
      card.id = sectionId + "-" + item.id;
      card.appendChild(itemHead(item));

      var rows = el("div", "demo-rows");

      if (item.prompt !== false) {
        var pr = el("div", "demo-row is-prompt");
        var pl = el("div", "demo-label");
        pl.appendChild(el("span", "demo-name", "Prompt"));
        pl.appendChild(el("span", "demo-detail", "Given to every system"));
        pr.appendChild(pl);
        pr.appendChild(makePlayer(sectionId, item, "prompt", "the prompt", false));
        rows.appendChild(pr);
      }

      (section.systems || []).forEach(function (key) {
        var info = systemInfo(key);
        var row = el("div", "demo-row");
        if (info.tag) row.classList.add("is-" + info.tag);
        var label = el("div", "demo-label");
        var name = el("span", "demo-name", info.label);
        var b = badge(info.tag);
        if (b) name.appendChild(b);
        label.appendChild(name);
        if (info.detail) label.appendChild(el("span", "demo-detail", info.detail));
        row.appendChild(label);
        row.appendChild(makePlayer(sectionId, item, key, info.label + ", " + (item.title || item.id), true));
        rows.appendChild(row);
      });

      card.appendChild(rows);
      frag.appendChild(card);
    });
    return frag;
  }

  function renderGallery(sectionId, section) {
    var frag = document.createDocumentFragment();
    (section.items || []).forEach(function (item) {
      var card = el("article", "gallery-card");
      if (hasRoll(section, item)) card.classList.add("has-roll");
      card.id = sectionId + "-" + item.id;
      card.appendChild(itemHead(item));
      if (item.prompt !== false && section.prompt !== false) {
        card.appendChild(el("p", "gallery-sub", "Prompt"));
        card.appendChild(makePlayer(sectionId, item, "prompt", "the prompt for " + (item.title || item.id), false));
        card.appendChild(el("p", "gallery-sub", "Continuation"));
      }
      (section.systems || []).forEach(function (key) {
        var info = systemInfo(key);
        card.appendChild(makePlayer(sectionId, item, key, info.label + ", " + (item.title || item.id), item.prompt !== false));
      });
      frag.appendChild(card);
    });
    return frag;
  }

  document.querySelectorAll("[data-demo-section]").forEach(function (host) {
    var id = host.getAttribute("data-demo-section");
    var section = cfg.sections && cfg.sections[id];
    if (!section) return;
    var layout = host.getAttribute("data-layout") || "compare";
    host.appendChild(layout === "gallery" ? renderGallery(id, section) : renderCompare(id, section));
  });

  /* ---------- citation copy button ---------- */

  document.querySelectorAll("[data-copy]").forEach(function (btn) {
    var target = document.getElementById(btn.getAttribute("data-copy"));
    if (!target || !navigator.clipboard) {
      btn.hidden = true;
      return;
    }
    btn.addEventListener("click", function () {
      navigator.clipboard.writeText(target.textContent.trim()).then(function () {
        var old = btn.textContent;
        btn.textContent = "Copied";
        setTimeout(function () {
          btn.textContent = old;
        }, 1600);
      });
    });
  });
})();
