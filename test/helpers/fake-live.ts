// An in-memory stand-in for an ableton-js connection: enough of Song / Track / ClipSlot / Clip /
// Device / DeviceParameter / Scene for the CLI commands and lib helpers, plus the raw
// sendCommand path (get_prop / set_prop and the patched "batch" namespace) that lib/batch.ts and
// lib/cli/path.ts use. Everything a command does is visible afterwards on the objects themselves.
let seq = 0;
const nid = (p: string) => `${p}${++seq}`;
const sleep0 = () => Promise.resolve();

interface Lom {
  lom(prop: string): unknown;
  lomSet?(prop: string, value: unknown): void;
}

export class FakeParam implements Lom {
  raw: { id: string; name: string; value: number; is_quantized: boolean };
  /** Quantized params: their value_items. `display`: Live's str_for_value for this param; without it the
   *  param answers str_for_value like a Remote Script that does not expose it. */
  constructor(name: string, value: number, public min: number, public max: number, opts: { quantized?: boolean; disabled?: boolean; items?: string[]; display?: (v: number) => string } = {}) {
    this.raw = { id: nid("p"), name, value, is_quantized: !!opts.quantized || !!opts.items };
    this.disabled = !!opts.disabled;
    this.items = opts.items ?? [];
    if (opts.display) this.str_for_value = opts.display;
  }
  disabled: boolean;
  items: string[];
  str_for_value?: (v: number) => string;
  get value() {
    return this.raw.value;
  }
  lom(prop: string) {
    if (prop === "min") return this.min;
    if (prop === "max") return this.max;
    if (prop === "value_items") return [...this.items];
    return (this.raw as any)[prop];
  }
  lomSet(prop: string, value: unknown) {
    if (prop === "value" && this.disabled) throw new Error(`${this.raw.name.trim()} is disabled`);
    (this.raw as any)[prop] = value;
  }
  async get(prop: string) {
    return this.lom(prop);
  }
  async set(prop: string, value: unknown) {
    this.lomSet(prop, value);
  }
}

export class FakeDevice implements Lom {
  raw: { id: string; name: string; class_name: string };
  constructor(name: string, public params: FakeParam[] = [], className = "FakeDevice") {
    this.raw = { id: nid("d"), name, class_name: className };
  }
  lom(prop: string) {
    if (prop === "parameters") return this.params.map((p) => ({ ...p.raw }));
    return (this.raw as any)[prop];
  }
  async get(prop: string) {
    if (prop === "parameters") return this.params;
    return this.lom(prop);
  }
}

export interface FakeNote {
  pitch: number;
  time: number;
  duration: number;
  velocity: number;
  muted?: boolean;
}

export class FakeClip implements Lom {
  raw: { id: string; name: string; start_time: number; end_time: number; is_midi_clip: boolean };
  notes: FakeNote[] = [];
  constructor(name: string, start: number, length: number, midi = true) {
    this.raw = { id: nid("k"), name, start_time: start, end_time: start + length, is_midi_clip: midi };
  }
  lom(prop: string) {
    if (prop === "notes") return this.notes.map((n) => [n.pitch, n.time, n.duration, n.velocity, !!n.muted]);
    if (prop === "length") return this.raw.end_time - this.raw.start_time;
    return (this.raw as any)[prop];
  }
  lomSet(prop: string, value: unknown) {
    (this.raw as any)[prop] = value;
  }
  async get(prop: string) {
    return this.lom(prop);
  }
  async set(prop: string, value: unknown) {
    this.lomSet(prop, value);
  }
  async setNotes(notes: FakeNote[]) {
    this.notes = notes;
  }
}

export class FakeSlot implements Lom {
  id = nid("c");
  constructor(public clip: FakeClip | null = null) {}
  get raw() {
    return { id: this.id, has_clip: !!this.clip };
  }
  lom(prop: string) {
    if (prop === "clip") return this.clip ? { ...this.clip.raw } : null;
    return (this.raw as any)[prop];
  }
  async get(prop: string) {
    return prop === "clip" ? this.clip : this.lom(prop);
  }
  async deleteClip() {
    this.clip = null;
  }
  async createClip(length: number) {
    if (this.clip) throw new Error("slot already has a clip");
    this.clip = new FakeClip("", 0, length);
  }
}

export class FakeTrack implements Lom {
  raw: { id: string; name: string; mute: boolean; solo: boolean };
  slots: FakeSlot[] = [];
  arrangement: FakeClip[] = [];
  deleted: string[] = [];
  constructor(name: string, public devices: FakeDevice[] = [], slotCount = 0, public midi = true) {
    this.raw = { id: nid("t"), name, mute: false, solo: false };
    for (let i = 0; i < slotCount; i++) this.slots.push(new FakeSlot());
  }
  lom(prop: string) {
    if (prop === "devices") return this.devices.map((d) => ({ ...d.raw }));
    if (prop === "clip_slots") return this.slots.map((s) => s.raw);
    if (prop === "arrangement_clips") return this.arrangement.map((c) => ({ ...c.raw }));
    if (prop === "has_midi_input") return this.midi;
    return (this.raw as any)[prop];
  }
  lomSet(prop: string, value: unknown) {
    (this.raw as any)[prop] = value;
  }
  async get(prop: string) {
    if (prop === "devices") return this.devices;
    if (prop === "clip_slots") return this.slots;
    if (prop === "arrangement_clips") return this.arrangement;
    return this.lom(prop);
  }
  async set(prop: string, value: unknown) {
    this.lomSet(prop, value);
  }
  async deleteClip(id: string) {
    this.deleted.push(id);
    this.arrangement = this.arrangement.filter((c) => c.raw.id !== id);
  }
  async createMidiClip(start: number, length: number) {
    const c = new FakeClip("", start, length);
    this.arrangement.push(c);
    return c;
  }
  /** Like Track.duplicateClipToArrangement: a copy of a (Session) clip - name, notes, length - at `time`. */
  async duplicateClipToArrangement(clip: FakeClip, time: number) {
    const c = new FakeClip(clip.raw.name, time, clip.raw.end_time - clip.raw.start_time);
    c.notes = clip.notes.map((n) => ({ ...n }));
    this.arrangement.push(c);
    return c;
  }
}

export class FakeScene implements Lom {
  raw: { id: string; name: string };
  fired = 0;
  constructor(name = "") {
    this.raw = { id: nid("s"), name };
  }
  lom(prop: string) {
    return (this.raw as any)[prop];
  }
  lomSet(prop: string, value: unknown) {
    (this.raw as any)[prop] = value;
  }
  async set(prop: string, value: unknown) {
    this.lomSet(prop, value);
  }
  async fire() {
    this.fired++;
  }
}

/** A browser entry: folders hold children, leaves are loadable. */
export class FakeBrowserItem {
  raw: { id: string; name: string; uri: string; is_loadable: boolean; is_folder: boolean; is_device: boolean };
  children: FakeBrowserItem[] = [];
  constructor(name: string, folder: boolean) {
    this.raw = { id: nid("b"), name, uri: `fake:${name}`, is_loadable: !folder, is_folder: folder, is_device: !folder };
  }
  async get(prop: string) {
    return prop === "children" ? this.children : (this.raw as any)[prop];
  }
}

export class FakeLive {
  tracks: FakeTrack[] = [];
  scenes: FakeScene[] = [];
  master = new FakeTrack("Master");
  tempo = 120;
  playing = false;
  /** Every transport / structure call, in order: "createScene", "stopAllClips", "startPlaying"... */
  calls: string[] = [];
  /** When true, the "batch" namespace answers like an unpatched Remote Script. */
  noBatch = false;
  batchCalls = 0;
  /** song.beginUndoStep / endUndoStep, in order: "begin" / "end". */
  undoSteps: string[] = [];
  /** The focused document view (application.view.showView) and the playhead (song current_song_time).
   *  Kept out of `calls` too. Delete `application` on an instance to fake a Live without the view API. */
  view: string = "Session";
  songTime = 0;
  /** Browser contents per root, as "Folder/Leaf" paths. loadItem puts makeDevice(leaf) on the selected track
   *  and logs "<track> <- <root path>" in `loaded`. Replace makeDevice to give a device its parameters. */
  browserItems: Record<string, string[]> = {
    drums: ["Garage Kit.adg", "909 Core Kit.adg", "Slow Trap Kit.adg", "Boom Bap Kit.adg"],
    instruments: ["Operator", "Electric"],
  };
  makeDevice = (name: string) => new FakeDevice(name.replace(/\.(adg|adv)$/i, ""));
  loaded: string[] = [];
  selectedTrack?: string;
  private browserRoot(root: string): FakeBrowserItem[] {
    const top: FakeBrowserItem[] = [];
    for (const path of this.browserItems[root] ?? []) {
      let level = top;
      const segs = path.split("/");
      segs.forEach((seg, i) => {
        let it = level.find((x) => x.raw.name === seg);
        if (!it) level.push((it = new FakeBrowserItem(seg, i < segs.length - 1)));
        level = it.children;
      });
    }
    return top;
  }
  application: { view: { showView(v: string): Promise<void> }; browser: { get(root: string): Promise<FakeBrowserItem[]>; loadItem(item: FakeBrowserItem): Promise<void> } } = {
    view: { showView: async (v: string) => void (this.view = v) },
    browser: {
      get: async (root: string) => this.browserRoot(root),
      loadItem: async (item: FakeBrowserItem) => {
        const t = this.tracks.find((x) => x.raw.id === this.selectedTrack);
        if (!t) throw new Error("fake browser: no selected track");
        t.devices.push(this.makeDevice(item.raw.name));
        this.loaded.push(`${t.raw.name} <- ${item.raw.name}`);
      },
    },
  };

  constructor(init: { tracks?: FakeTrack[]; scenes?: number | string[]; tempo?: number } = {}) {
    this.tracks = init.tracks ?? [];
    const sc = init.scenes ?? 0;
    this.scenes = typeof sc === "number" ? Array.from({ length: sc }, () => new FakeScene()) : sc.map((n) => new FakeScene(n));
    if (init.tempo) this.tempo = init.tempo;
  }

  song = {
    get: async (prop: string): Promise<any> => {
      await sleep0();
      // Fresh arrays, like ableton-js: a list read before a create must not grow under the caller.
      if (prop === "tracks") return [...this.tracks];
      if (prop === "scenes") return [...this.scenes];
      if (prop === "master_track") return this.master;
      if (prop === "tempo") return this.tempo;
      if (prop === "is_playing") return this.playing;
      if (prop === "current_song_time") return this.songTime;
      throw new Error(`fake song has no ${prop}`);
    },
    set: async (prop: string, value: any) => {
      if (prop === "tempo") this.tempo = value;
      else if (prop === "current_song_time") this.songTime = value;
      else throw new Error(`fake song cannot set ${prop}`);
    },
    createMidiTrack: async () => this.addTrack(true),
    createAudioTrack: async () => this.addTrack(false),
    createScene: async () => {
      this.calls.push("createScene");
      const s = new FakeScene();
      this.scenes.push(s);
      for (const t of this.tracks) t.slots.push(new FakeSlot());
      return s;
    },
    stopAllClips: async () => void this.calls.push("stopAllClips"),
    view: { set: async (prop: string, value: any) => void (prop === "selected_track" && (this.selectedTrack = value)) },
    stopPlaying: async () => {
      this.calls.push("stopPlaying");
      this.playing = false;
    },
    startPlaying: async () => {
      this.calls.push("startPlaying");
      this.playing = true;
    },
    // Kept out of `calls` so tests that compare the transport call list are unaffected.
    beginUndoStep: async () => void this.undoSteps.push("begin"),
    endUndoStep: async () => void this.undoSteps.push("end"),
  };

  private addTrack(midi: boolean) {
    this.calls.push(midi ? "createMidiTrack" : "createAudioTrack");
    const t = new FakeTrack("", [], this.scenes.length, midi);
    this.tracks.push(t);
    return t;
  }

  private objects(): Map<string, Lom> {
    const m = new Map<string, Lom>();
    const add = (id: string, o: Lom) => m.set(id, o);
    for (const t of [...this.tracks, this.master]) {
      add(t.raw.id, t);
      for (const d of t.devices) {
        add(d.raw.id, d);
        for (const p of d.params) add(p.raw.id, p);
      }
      for (const s of t.slots) {
        add(s.id, s);
        if (s.clip) add(s.clip.raw.id, s.clip);
      }
      for (const c of t.arrangement) add(c.raw.id, c);
    }
    for (const s of this.scenes) add(s.raw.id, s);
    return m;
  }

  private songLom(prop: string): unknown {
    if (prop === "tempo") return this.tempo;
    if (prop === "is_playing") return this.playing;
    if (prop === "tracks") return this.tracks.map((t) => ({ ...t.raw }));
    if (prop === "return_tracks") return [];
    if (prop === "scenes") return this.scenes.map((s) => ({ ...s.raw }));
    if (prop === "master_track") return { ...this.master.raw };
    throw new Error(`fake song has no ${prop}`);
  }

  private one(op: { ns: string; nsid?: string; name: string; args?: any }): unknown {
    if (op.ns === "song") {
      if (op.name === "get_prop") return this.songLom(op.args.prop);
      if (op.name === "set_prop" && op.args.prop === "tempo") return void (this.tempo = op.args.value);
      throw new Error(`fake song: unsupported ${op.name}`);
    }
    const o = this.objects().get(op.nsid ?? "");
    if (!o) throw new Error(`no object ${op.nsid}`);
    if (op.name === "get_prop") return o.lom(op.args.prop);
    if (op.name === "set_prop") {
      if (!o.lomSet) throw new Error(`${op.ns} is read-only here`);
      o.lomSet(op.args.prop, op.args.value);
      return null;
    }
    // A Live API method through the Remote Script's generic fallback (list args are spread), worded as
    // the script words a miss. Only str_for_value is modelled.
    if (op.name === "str_for_value") {
      const fn = (o as any).str_for_value;
      if (typeof fn !== "function") throw new Error(`Function call failed: ${op.name} doesn't exist or isn't callable`);
      return fn(...(Array.isArray(op.args) ? op.args : []));
    }
    throw new Error(`fake: unsupported ${op.ns}.${op.name}`);
  }

  async sendCommand(cmd: { ns: string; nsid?: string; name: string; args?: any }): Promise<any> {
    await sleep0();
    if (cmd.ns === "batch") {
      if (this.noBatch) throw new Error("No handler for namespace batch");
      this.batchCalls++;
      return (cmd.args.ops as any[]).map((op) => {
        try {
          return { ok: true, result: this.one(op) };
        } catch (e) {
          return { ok: false, error: (e as Error).message };
        }
      });
    }
    return this.one(cmd);
  }
}

/** A daemon-style command context around a fake Live, as lib/daemon.ts builds for each request. */
export function fakeCtx(live: FakeLive | null, stdin: string | null = null, cwd = process.cwd()) {
  const logs: string[] = [];
  let liveCalls = 0;
  const ctx = {
    cwd,
    stdin,
    log: (m: string) => void logs.push(m),
    async live() {
      liveCalls++;
      if (!live) throw new Error("this command should not need Live");
      return live as any;
    },
    exec: async (_argv: string[], _stdin?: string | null): Promise<unknown> => {
      throw new Error("exec not wired in this context");
    },
    logs,
    get liveCalls() {
      return liveCalls;
    },
  };
  return ctx;
}
