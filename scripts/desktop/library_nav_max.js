/* Injected at document start by the isolated macOS Library regression test. */
(() => {
  "use strict";

  const fixture = "NavMaxFixture";
  const testDuration = 360;
  const clickTimeout = 10_000;
  const meterWindow = 3_000;
  const switches = 8;
  const effectTimeouts = { glint: 18_000, neon: 40_000 };
  const seriesBudget = switches * clickTimeout + effectTimeouts.glint + effectTimeouts.neon + 2 * meterWindow;
  const tracks = '[data-library-views] button[aria-label="Tracks"]';
  const energy = '[data-library-views] button[data-tour="view-energy"]';
  const table = "[data-library-table]";
  const map = "[data-library-view=energy],[data-library-view-kept=energy]";
  const split = "[data-library-split][data-library-split-part=set]";
  const search = 'input[aria-label="Αναζήτηση στη συλλογή"]';
  const popup = "[data-loudness-button]";
  const bar = popup + ' span[style*="scaleX"]';
  const transport = "[data-deck-transport=A] [data-playback-toggle]";
  const elapsed = '[data-deck-times=A] [aria-label="Χρόνος αναπαραγωγής"]';
  const report = { samples: {}, windows: {}, cache: {}, effects: { glint: [], neon: [] } };
  const $ = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const now = () => performance.now();
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const send = (status, reason, extra = {}) => {
    window.webkit.messageHandlers.navMax.postMessage(JSON.stringify({ status, reason, ...extra }));
  };
  const require = (condition, reason, status = "UNKNOWN") => {
    if (!condition) throw Object.assign(new Error(reason), { status });
  };
  let hidden = document.visibilityState !== "visible";
  let frames = 0;
  let lastFrame;
  let longestFrameGap = 0;
  document.addEventListener("visibilitychange", () => { hidden ||= document.hidden; });
  function frame(time) {
    if (lastFrame !== undefined) longestFrameGap = Math.max(longestFrameGap, time - lastFrame);
    lastFrame = time;
    frames++;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // The graph is unchanged up to the final edge. Do not expose the mute node to the app.
  let outputError;
  let outputChecks = 0;
  const outputs = new Map();
  function installMute() {
    const prototype = AudioNode.prototype;
    const connect = prototype.connect;
    const disconnect = prototype.disconnect;
    function verify(destination, sink) {
      require(sink.context === destination.context && sink.gain.value === 0, "Η τελική έξοδος δεν είναι σε σίγαση");
      // A repeated native connect to the same input is idempotent.
      require(connect.call(sink, destination) === destination, "Ο κόμβος σίγασης δεν συνδέθηκε στην έξοδο");
    }
    prototype.connect = function (destination, ...args) {
      if (!(destination instanceof AudioDestinationNode)) return connect.apply(this, arguments);
      try {
        let sink = outputs.get(destination);
        if (!sink) {
          sink = destination.context.createGain();
          sink.gain.value = 0;
          sink.channelCount = destination.channelCount;
          sink.channelCountMode = "explicit";
          sink.channelInterpretation = destination.channelInterpretation;
        }
        require(this.context === sink.context, "Μη αναμενόμενη σύνδεση προς άλλη έξοδο ήχου");
        verify(destination, sink);
        require(connect.call(this, sink, ...args) === sink, "Η τελική σύνδεση δεν περνά από τη σίγαση");
        outputs.set(destination, sink);
        outputChecks++;
        return destination;
      } catch (error) {
        outputError = error.message;
        throw error;
      }
    };
    prototype.disconnect = function (destination, ...args) {
      if (destination instanceof AudioDestinationNode && outputs.has(destination)) {
        return disconnect.call(this, outputs.get(destination), ...args);
      }
      return disconnect.apply(this, arguments);
    };
  }
  function checkMute() {
    require(!outputError && outputs.size > 0, outputError || "Λείπει η τελική έξοδος ήχου");
    for (const sink of outputs.values()) require(sink.gain.value === 0, "Άλλαξε το τελικό gain σίγασης");
  }
  function probeMute() {
    checkMute();
    for (const [destination, sink] of outputs) {
      const probe = destination.context.createGain();
      const start = outputChecks;
      require(probe.connect(destination, 0, 0) === destination, "Απέτυχε η δοκιμή τελικής σίγασης");
      probe.disconnect(destination, 0, 0);
      probe.connect(destination);
      probe.disconnect();
      require(outputs.get(destination) === sink && outputChecks === start + 2, "Ασυνεπής επανασύνδεση τελικής σίγασης");
    }
  }

  let masterContext;
  let stretchContext;
  let workletError;
  let workletReady = false;
  const meters = [];
  let meterMessages = 0;
  let invalidMessages = 0;
  let lastPlayLogged;
  let playLoggedCount = 0;
  window.addEventListener("cratemind:play-logged", () => { lastPlayLogged = now(); playLoggedCount++; });
  function observeWorklet() {
    window.AudioWorkletNode = new Proxy(window.AudioWorkletNode, {
      construct(target, args, newTarget) {
        const node = Reflect.construct(target, args, newTarget);
        if (args[1] === "signalsmith-stretch") stretchContext = args[0];
        if (args[1] === "cratemind-master-me") {
          masterContext = args[0];
          node.port.addEventListener("message", ({ data }) => {
            if (data?.ready) workletReady = true;
            if (data?.error) workletError = String(data.error);
            if (!data?.meters) return;
            meterMessages++;
            const { lufsOut, limiterDb, brickwallDb } = data.meters;
            if (![lufsOut, limiterDb, brickwallDb].every(Number.isFinite)) {
              invalidMessages++;
              return;
            }
            if (lufsOut <= -69.9) return;
            const scale = Number(Math.min(1, Math.max(0, -(limiterDb + brickwallDb) / 12)).toFixed(3));
            meters.push({ at: now(), scale });
          });
        }
        return node;
      },
    });
  }

  function visible(element) {
    if (!element?.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.visibility === "visible" && style.display !== "none";
  }
  function checkVisible() {
    require(!hidden && !document.hidden, "Η σελίδα έχασε την ορατότητα");
    require(innerWidth === 2304 && innerHeight === 1334 && [1, 2].includes(devicePixelRatio),
      "Άλλαξε το viewport ή το devicePixelRatio");
  }
  async function until(predicate, timeout, reason, status = "UNKNOWN") {
    const deadline = now() + timeout;
    while (now() < deadline) {
      checkVisible();
      const value = predicate();
      if (value) return value;
      await delay(50);
    }
    require(false, reason, status);
  }
  function clickable(element, label, status) {
    require(visible(element) && !element.disabled && element.getAttribute("aria-disabled") !== "true", label + " · μη διαθέσιμο", status);
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    require(element.contains(hit), label + " · καλύπτεται από άλλο στοιχείο", status);
    return element;
  }
  function seconds() {
    const value = $(elapsed)?.textContent.trim();
    if (!/^\d+(?::\d{2}){1,2}$/.test(value ?? "")) return NaN;
    return value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
  }
  function playing() {
    return $(transport)?.getAttribute("aria-label") === "Παύση" && masterContext?.state === "running";
  }
  function playback() {
    checkMute();
    require(playing() && stretchContext === masterContext && !workletError, workletError || "Το Deck A δεν παίζει μέσω StretchDeck");
    require(Number.isFinite(seconds()) && seconds() < testDuration, "Άγνωστος χρόνος ή απρόσμενο τέλος του WAV");
  }
  function budget(name, milliseconds) {
    const elapsedSeconds = seconds();
    require(Number.isFinite(elapsedSeconds) && (testDuration - elapsedSeconds) * 1000 > milliseconds,
      "Ανεπαρκές υπόλοιπο WAV πριν από " + name);
    (report.budgets ??= {})[name] = { elapsedSeconds, milliseconds };
  }

  function observeMotion(canvas) {
    let resting = canvas.style.display === "none";
    const observer = new MutationObserver(() => {
      if (canvas.style.display === "none") resting = true;
      else if (resting && visible(canvas) && !canvas.matches(":hover")) {
        resting = false;
        report.effects.neon.push(now());
      }
    });
    observer.observe(canvas, { attributes: true, attributeFilter: ["style"] });
    document.addEventListener("animationstart", event => {
      if (event.animationName === "cm-wordmark-glint") report.effects.glint.push(now());
    });
  }

  function scaleAt(element) {
    const value = element?.style.transform.match(/^scaleX\(([\d.]+)\)$/);
    return value ? Number(value[1]) : null;
  }
  const matches = [];
  let observedBar;
  function verifyBar() {
    require(observedBar?.isConnected && $(bar) === observedBar && visible(observedBar),
      "Η ορατή μπάρα MAX χάθηκε ή αντικαταστάθηκε", "FAIL");
  }
  function observeBar(element) {
    let previous = scaleAt(element);
    const observer = new MutationObserver(() => {
      const scale = scaleAt(element);
      if (previous === scale) return;
      previous = scale;
      if (!(scale > 0 && scale < 1)) return;
      const at = now();
      // React's commit may follow delivery. Match the first observed DOM change to recent real packets.
      for (let i = meters.length - 1; i >= 0 && at - meters[i].at <= 500; i--) {
        if (meters[i].scale === scale) {
          matches.push({ at, scale, packetAt: meters[i].at });
          break;
        }
      }
    });
    observer.observe(element, { attributes: true, attributeFilter: ["style"] });
    return observer;
  }

  async function json(path) {
    const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    require(response.ok, "Αποτυχία HTTP " + response.status + " στο " + path);
    return response.json();
  }
  async function stats() {
    const { tracks, counts } = await json("/__nav_max/stats");
    require(Number.isInteger(tracks) && Number.isInteger(counts), "Λείπουν οι μετρητές του fixture");
    return { tracks, counts };
  }
  const rowCount = () => Number($(table + " [role=table]")?.getAttribute("aria-rowcount"));
  const busy = () => Boolean($("[data-search-busy=true]"));
  function energyContent(expectedTotal) {
    const node = $(map);
    const coverage = node && all("[data-reveal]", node);
    const total = coverage?.[0]?.textContent.replace(/[^\d]/g, "");
    return coverage?.length >= 5 && !$("[aria-busy=true]", node) &&
      (expectedTotal === undefined ? Number(total) > 0 : Number(total) === expectedTotal);
  }
  function setState() {
    const node = $(split);
    if (!node) return null;
    const positions = all("[data-set-position]", node).map(row => Number(row.dataset.setPosition));
    const pairs = all("[data-pair-pills]", node).length;
    return { node, positions, pairs, first: $("[data-set-position='0']", node) };
  }
  function completeSet(state) {
    return state && visible(state.node) && state.positions.length === 150 &&
      state.positions.every((position, index) => position === index) && state.pairs === 149;
  }

  let kept;
  function verifyView(toEnergy, before, expectedRows, maxOn) {
    checkVisible();
    const expected = new URLSearchParams(before);
    expected.delete("section");
    if (toEnergy) expected.set("view", "energy");
    else expected.delete("view");
    require(location.pathname === "/library" && new URLSearchParams(location.search).toString() === expected.toString(),
      "Άλλαξε απρόσμενα το URL της προβολής", "FAIL");

    const tableNode = $(table);
    const mapNode = $(map);
    if (kept) {
      require(tableNode === kept.table && mapNode === kept.map, "Αντικαταστάθηκε ο πίνακας ή ο χάρτης ενέργειας", "FAIL");
      const state = setState();
      require(completeSet(state) && state.node === kept.set.node && state.first === kept.set.first,
        "Άλλαξε το ενεργό set ή το split", "FAIL");
      require($(popup)?.getAttribute("aria-expanded") === "false" && Boolean($(bar)) === maxOn,
        "Άλλαξε η κατάσταση του popup ή του MAX", "FAIL");
      if (maxOn) verifyBar();
      require(!document.querySelector("[data-split-mix-line], [data-mix-line]"), "Ενεργοποιήθηκε το Automix", "FAIL");
      playback();
    }
    require(Boolean(tableNode?.inert) === toEnergy && (tableNode?.getAttribute("aria-hidden") === "true") === toEnergy,
      "Λάθος διαδραστικότητα πίνακα", "FAIL");
    if (toEnergy) {
      require(visible(mapNode) && !visible(tableNode), "Λάθος ορατότητα προβολής ενέργειας", "FAIL");
      if (kept && expectedRows === 4513) require(energyContent(4512), "Λείπει το περιεχόμενο του χάρτη ενέργειας", "FAIL");
    } else {
      require(visible(tableNode) && (!mapNode || getComputedStyle(mapNode).display === "none"),
        "Λάθος ορατότητα προβολής Tracks", "FAIL");
      if (kept) require(rowCount() === expectedRows && visible($(table + " [data-track-index]")),
        "Λάθος πλήθος ή κενός πίνακας Tracks", "FAIL");
    }
  }

  function pressed(selector) { return $(selector)?.getAttribute("aria-pressed"); }
  function committed(toEnergy) {
    return pressed(energy) === String(toEnergy) && pressed(tracks) === String(!toEnergy) &&
      ($(table)?.inert === toEnergy) &&
      Boolean($("[data-library-view=energy]")) === toEnergy;
  }
  async function clickView(toEnergy, mode, samples = [], effect, expectedRows = 4513, maxOn = mode !== "MAX off") {
    const direction = toEnergy ? "Tracks → Energy" : "Energy → Tracks";
    const before = location.search;
    const target = toEnergy ? energy : tracks;
    let triggeredAt;
    if (effect) {
      // The next natural cycle, including the next rest-to-lit edge for the neon canvas.
      const timings = report.effects[effect];
      const seen = timings.length;
      triggeredAt = await until(() => timings.length > seen && timings.at(-1), effectTimeouts[effect],
        "Δεν ξεκίνησε φυσικά το εφέ " + effect);
    }
    const sample = { direction, effect: effect ?? null, triggeredAt, query: new URLSearchParams(before).get("q") };
    samples.push(sample);
    try {
      checkVisible();
      require(committed(!toEnergy), "Λάθος αρχική προβολή για " + direction, "FAIL");
      if (mode === "MAX on") verifyBar();
      const button = clickable($(target), direction, "FAIL");
      const marker = () => ({
        glint: Boolean($("[data-glint] .cm-wordmark")),
        neon: $("[data-page-mark] canvas")?.style.display === "",
        meterMessages, frames, elapsedSeconds: seconds(),
      });
      sample.before = marker();
      if (effect) require(sample.before[effect], "Το εφέ έληξε πριν από το click " + effect);
      await new Promise((resolve, reject) => {
        let start;
        const observer = new MutationObserver(() => {
          if (!committed(toEnergy)) return;
          sample.milliseconds = now() - start;
          observer.disconnect();
          clearTimeout(timeout);
          send("PROGRESS", mode + " " + direction + " · DOM commit", { switching: false, sample });
          resolve();
        });
        observer.observe(document.body, {
          subtree: true, childList: true, attributes: true,
          attributeFilter: ["aria-pressed", "inert", "data-library-view", "data-library-view-kept"],
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(Object.assign(new Error("Δεν ολοκληρώθηκε το " + direction + " σε 10 s"), { status: "FAIL" }));
        }, clickTimeout);
        send("PROGRESS", mode + " " + direction, { switching: true, sample });
        start = performance.now();
        button.click();
      });
      sample.after = marker();
      verifyView(toEnergy, before, expectedRows, maxOn);
    } catch (error) {
      sample.failure = error.message;
      throw error;
    }
  }

  function startWindows(name, maxOn) {
    const windows = report.windows[name] = [];
    const sample = () => ({ at: now(), meters: meters.length, matches: matches.length,
      meterMessages, frames, seconds: seconds() });
    let snapshot = sample();
    let stopped = false;
    // Keep observing across clicks and effect waits. The final window covers the final click.
    return {
      async run() {
        do {
          await delay(meterWindow);
          checkVisible();
          playback();
          const next = sample();
          const window = {
            from: snapshot.at, to: next.at, withSignal: next.meters - snapshot.meters,
            messages: next.meterMessages - snapshot.meterMessages, frames: next.frames - snapshot.frames,
            deckSeconds: next.seconds - snapshot.seconds,
          };
          if (maxOn) {
            const source = meters.slice(snapshot.meters, next.meters);
            const matched = matches.slice(snapshot.matches, next.matches).filter(match => match.packetAt >= snapshot.at);
            window.sourceScales = new Set(source.filter(({ scale }) => scale > 0 && scale < 1).map(({ scale }) => scale)).size;
            window.matchedScales = new Set(matched.map(({ scale }) => scale)).size;
          }
          windows.push(window);
          require(window.frames > 0 && window.deckSeconds > 0, "Έλειψε η πρόοδος των frames ή του deck στο " + name);
          require(maxOn ? window.withSignal >= 45 : window.messages === 0,
            "Μη έγκυρα μηνύματα MAX στο " + name, maxOn ? "UNKNOWN" : "FAIL");
          if (maxOn) {
            verifyBar();
            require(window.sourceScales >= 2 && invalidMessages === 0, "Ανεπαρκές μεταβαλλόμενο σήμα MAX στο παράθυρο 3 s");
            require(window.matchedScales >= 2, "Η ορατή μπάρα MAX δεν ακολούθησε τις μετρήσεις στο παράθυρο 3 s", "FAIL");
          }
          snapshot = next;
        } while (!stopped);
      },
      stop() { stopped = true; },
    };
  }

  async function series(name, maxOn) {
    const samples = report.samples[name] = [];
    const baseline = await stats();
    const logBaseline = playLoggedCount;
    const windows = startWindows(name, maxOn);
    const monitoring = windows.run();
    // Reject promptly if a guardrail fails while waiting for an effect or a commit.
    const clicks = (async () => {
      for (let i = 0; i < switches; i++) {
        const effect = ({ 0: "glint", 3: "neon" })[i];
        await clickView(i % 2 === 0, name, samples, effect);
      }
    })();
    try { await Promise.race([clicks, monitoring]); }
    finally { windows.stop(); }
    await monitoring;
    const end = await stats();
    report.cache[name] = { before: baseline, after: end };
    require(logBaseline === playLoggedCount, "Το ιστορικό ακύρωσε τις ζεστές προβολές");
    require(baseline.tracks === end.tracks && baseline.counts === end.counts,
      "Οι ζεστές προβολές ζήτησαν ξανά τη λίστα ή τα counts", "FAIL");
  }

  async function applySearch(query) {
    const input = $(search);
    require(input && input.form, "Λείπει η αναζήτηση συλλογής", "FAIL");
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await delay(0);
    input.form.requestSubmit();
    input.blur();
  }

  async function smoke() {
    const name = "Αναζήτηση, επιλογή και scroll";
    budget(name, 70_000);
    const query = "sort:bpm limit:150";
    await applySearch(query);
    await until(() => rowCount() === 151 && !busy() && new URLSearchParams(location.search).get("q") === query,
      15_000, "Η δοκιμαστική αναζήτηση δεν φόρτωσε 150 tracks", "FAIL");
    const viewport = $(table + " [data-table-fade]");
    require(viewport?.scrollHeight > viewport?.clientHeight, "Η δοκιμαστική αναζήτηση δεν έχει scroll", "FAIL");
    viewport.scrollBy(0, Math.min(540, Math.floor(viewport.clientHeight / 2)));
    const row = await until(() => {
      if (!viewport.scrollTop) return;
      return all("[data-track-index]", viewport).find(element => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return element.contains(hit);
      });
    }, 3_000, "Λείπει ορατή γραμμή μετά το scroll", "FAIL");
    row.click();
    await until(() => row.getAttribute("aria-selected") === "true", 10_000, "Δεν επιλέχθηκε η γραμμή", "FAIL");
    const scrollTop = viewport.scrollTop;
    require(scrollTop > 0, "Η επιλογή μηδένισε το scroll", "FAIL");
    report.smoke = { query, scrollTop, rowIndex: row.getAttribute("aria-rowindex"), samples: [] };
    // The energy view may legitimately remount once after the new search.
    const warmed = kept;
    kept = null;
    await clickView(true, name, report.smoke.samples, undefined, 151, false);
    await until(() => energyContent(150), 15_000, "Ο χάρτης δεν δείχνει τα αποτελέσματα της αναζήτησης", "FAIL");
    kept = { ...warmed, map: $(map) };
    await clickView(false, name, report.smoke.samples, undefined, 151, false);
    require(viewport.scrollTop > 0 && Math.abs(viewport.scrollTop - scrollTop) <= 1 &&
      row.isConnected && row.getAttribute("aria-selected") === "true",
    "Δεν διατηρήθηκε η ίδια γραμμή και θέση scroll", "FAIL");
  }

  function timing(samples) {
    const result = {};
    for (const direction of ["Tracks → Energy", "Energy → Tracks"]) {
      const times = samples.filter(sample => sample.direction === direction).map(sample => sample.milliseconds).sort((a, b) => a - b);
      const median = (times[1] + times[2]) / 2;
      result[direction] = {
        median, max: times.at(-1), nearFiveSeconds: times.filter(ms => ms >= 5000 && ms <= 5200).length,
        pass: times.length === 4 && median <= 1000 && times.at(-1) <= 2000,
      };
    }
    return result;
  }

  async function run() {
    performance.setResourceTimingBufferSize(2048);
    installMute();
    observeWorklet();
    report.viewport = { width: innerWidth, height: innerHeight, devicePixelRatio };
    send("PROGRESS", "Προετοιμασία σελίδας", report.viewport);
    await until(() => visible($(tracks)) && document.documentElement.hasAttribute("data-see-through") &&
      $("[data-page-mark] canvas"), 30_000, "Δεν φόρτωσε η Library με διαφάνεια και neon λογότυπο");
    const root = document.documentElement;
    const seeThrough = {
      "--cm-see-through-solid": "0.1",
      "--cm-see-through-top": "0",
      "--cm-see-through-keep": "0",
      "--cm-see-through-views": "0",
      "--cm-see-through-cards": "0",
      "--cm-see-through-lanes": "0",
      "--cm-wave-clear": "0",
    };
    report.seeThrough = Object.fromEntries(Object.keys(seeThrough).map(key => [key, getComputedStyle(root).getPropertyValue(key).trim()]));
    require(Object.keys(seeThrough).every(key => report.seeThrough[key] === seeThrough[key]), "Λάθος τιμές διαφάνειας");
    require(!root.hasAttribute("data-reduce-motion") && !matchMedia("(prefers-reduced-motion: reduce)").matches,
      "Το σύστημα ή η εφαρμογή έχει ενεργή μειωμένη κίνηση");
    observeMotion($("[data-page-mark] canvas"));
    require(!$("[data-tour-bubble]"), "Εμφανίστηκε ο οδηγός");
    require(location.pathname === "/library" && new URLSearchParams(location.search).get("q") === fixture &&
      pressed(tracks) === "true", "Λάθος αρχική διαδρομή του fixture");

    window.dispatchEvent(new CustomEvent("cratemind:midi-status", { detail: { connected: true } }));
    const mixButton = 'button[aria-label="Αναπαραγωγή ως μίξη"],button[title="Αναπαραγωγή ως μίξη"]';
    await until(() => visible($('[aria-label="Crossfader"]')) && document.body.textContent.includes("Deck B άδειο") &&
      !$("[data-deck-transport=B]") && completeSet(setState()) &&
      visible($(mixButton)),
    20_000, "Λείπει το crossfader, το κενό Deck B ή το ενεργό set των 150 tracks");
    require($('[aria-label="Crossfader"]').getAttribute("aria-valuenow") === "0", "Το crossfader δεν είναι στο κέντρο");
    require(!document.querySelector("[data-split-mix-line], [data-mix-line]"), "Το Automix είναι ενεργό");
    const row = await until(() => all(table + " [data-track-index]").find(element => element.textContent.includes(fixture)),
      20_000, "Δεν βρέθηκε το WAV στη συλλογή");
    clickable(row, "Γραμμή WAV").click();
    const load = await until(() => $('button[aria-label="Φόρτωση στο Deck A"]'), 15_000, "Λείπει η φόρτωση Deck A από τον inspector");
    clickable(load, "Φόρτωση Deck A").click();
    const play = await until(() => $(transport), 15_000, "Λείπει το play του Deck A");
    require(play.getAttribute("aria-label") === "Αναπαραγωγή", "Το Deck A ξεκίνησε χωρίς το κουμπί play");
    await until(() => outputs.size > 0, 15_000, "Δεν συνδέθηκε η έξοδος ήχου");
    probeMute();
    budget("warm-up", 120_000);
    send("PROGRESS", "Φόρτωση και βαθμονόμηση WAV", { outputChecks });
    clickable(play, "Αναπαραγωγή Deck A").click();

    await until(() => workletReady && playing() && stretchContext === masterContext && meters.length >= 45,
      30_000, workletError || "Το WAV, το StretchDeck ή το MAX δεν έδωσε ενεργό σήμα");
    playback();
    report.audio = { sampleRate: masterContext.sampleRate, decodedBytes: testDuration * masterContext.sampleRate * 2 * 4 };
    require(report.audio.decodedBytes <= 400 * 1024 * 1024, "Το WAV υπερβαίνει τα 400 MiB του StretchDeck");
    const audio = performance.getEntriesByType("resource")
      .map(entry => new URL(entry.name)).find(url => url.origin === location.origin && /^\/api\/tracks\/\d+\/audio$/.test(url.pathname));
    require(audio, "Δεν καταγράφηκε GET για το πραγματικό WAV");
    const loudness = await json(audio.pathname.replace(/\/audio$/, "/playback-loudness"));
    require(loudness.status === "ready" && Number.isFinite(loudness.gain_db), "Λείπει η μετρημένη ένταση του WAV");
    report.audio.loudness = loudness;
    const calibration = await until(() => {
      const partial = [...new Set(meters.map(({ scale }) => scale).filter(scale => scale > 0 && scale < 1))];
      return partial.length >= 2 && partial;
    }, 12_000, "Το WAV δεν δίνει δύο μη κορεσμένες τιμές");
    report.audio.calibration = calibration;

    clickable($("[data-library-search] [data-search-clear]"), "Καθαρισμός αναζήτησης").click();
    await until(() => !new URLSearchParams(location.search).has("q") && rowCount() === 4513 && !busy(),
      25_000, "Δεν φόρτωσε ο πλήρης πίνακας 4.512 tracks");
    await until(() => lastPlayLogged && seconds() >= 30, 65_000, "Δεν ολοκληρώθηκαν η πρώτη καταγραφή ακρόασης και τα 30 s στο Deck A");
    send("PROGRESS", "Πρώτο play-logged και πλήρης πίνακας", { elapsedSeconds: seconds() });
    await clickView(true, "Warm-up");
    await until(() => energyContent(4512), 25_000, "Δεν ολοκληρώθηκαν τα counts της Ενέργειας");
    await clickView(false, "Warm-up");
    kept = { table: $(table), map: $(map), set: setState() };
    observedBar = $(bar);
    require(visible(observedBar) && $(popup).getAttribute("aria-expanded") === "false", "Λείπει η κλειστή ένδειξη MAX");
    const observer = observeBar(observedBar);
    budget("MAX on", seriesBudget);
    await series("MAX on", true);
    observer.disconnect();

    clickable($(popup), "Άνοιγμα έντασης ακρόασης").click();
    const toggle = await until(() => $('[role=switch][aria-label=Maximizer]'), 5_000, "Λείπει ο κανονικός διακόπτης MAX", "FAIL");
    require(toggle.getAttribute("aria-checked") === "true", "Το MAX απενεργοποιήθηκε πρόωρα", "FAIL");
    require($('[aria-label="Στόχος έντασης"][role=slider]')?.getAttribute("aria-valuenow") === "-9" &&
      $('[aria-label="Οροφή"][role=slider]')?.getAttribute("aria-valuenow") === "-1", "Λάθος στόχος ή οροφή MAX");
    clickable(toggle, "Απενεργοποίηση MAX", "FAIL").click();
    await until(() => toggle.getAttribute("aria-checked") === "false" && !$(bar), 5_000, "Η ένδειξη MAX δεν έσβησε", "FAIL");
    clickable($(popup), "Κλείσιμο έντασης ακρόασης", "FAIL").click();
    await until(() => $(popup)?.getAttribute("aria-expanded") === "false", 5_000, "Δεν έκλεισε το popup", "FAIL");
    await delay(600);
    budget("MAX off", seriesBudget);
    await series("MAX off", false);
    await smoke();

    const on = timing(report.samples["MAX on"]);
    const off = timing(report.samples["MAX off"]);
    report.timing = { on, off, ratio: Object.fromEntries(Object.keys(on).map(direction => [direction, on[direction].median / off[direction].median])) };
    require(Object.values(off).every(direction => direction.pass), "Υπέρβαση ορίων χρόνου και με MAX off", "FAIL");
    require(Object.values(on).every(direction => direction.pass), "Υπέρβαση ορίων χρόνου με MAX on και έγκυρο MAX off", "FAIL");
  }

  (async () => {
    let status = "PASS";
    let reason = "Οκτώ ζεστές εναλλαγές εντός ορίων με MAX on και MAX off";
    try { await run(); }
    catch (error) {
      status = hidden || outputError ? "UNKNOWN" : error.status || "UNKNOWN";
      reason = String(error.message);
    }
    const duration = now();
    report.frames = { count: frames, perSecond: frames * 1000 / duration, longestGap: longestFrameGap };
    report.final = { elapsedSeconds: seconds(), playLoggedCount, lastPlayLogged, outputChecks, meterMessages, invalidMessages, workletReady };
    send(status, reason, report);
  })();
})();
