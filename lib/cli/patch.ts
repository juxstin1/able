// `able patch` and `able patches` (docs/specs/09): put a sourced recipe (catalog/patches/<id>.yaml) on a
// track, and list / check the recipes. Order, as everywhere in the CLI: everything that can be checked
// offline is checked before Live is touched (recipe, load paths, names against catalog/params); then
// devices are loaded; then EVERY value of the instrument and its fx is resolved; only then is anything
// set, in one batch. One bad value sets nothing (a loaded device stays loaded, like a failed `tune`).
import type { Ableton } from "ableton-js";
import type { Track } from "ableton-js/ns/track";
import type { Device } from "ableton-js/ns/device";
import { batch, deviceParams, getOp, results, setOp, type Op } from "../batch.js";
import { loadAndConfirm } from "../browser.js";
import { loadEntry } from "../catalog.js";
import { localDate } from "../yamlstore.js";
import {
  PATCH_DEVICES, checkRecipe, findRecipe, loadParams, loadRecipes, markNamesChecked, planValues, rel, resolveDisplays, writeParams,
  type ParamSpec, type RawValue, type Recipe,
} from "../patches.js";
import { parseArgs, str } from "./args.js";
import { visible } from "./refs.js";
import { parseLoad } from "./tracks.js";
import type { Command } from "./types.js";

const deviceName = (catalogId: string) => loadEntry(catalogId).name;

/** Load a catalog device onto the track and hand back the Device that appeared. */
async function loadDevice(live: Ableton, track: Track, catalogId: string): Promise<Device> {
  const { root, segs, uri } = parseLoad(catalogId);
  const before = new Set((await track.get("devices")).map((d) => d.raw.id));
  await loadAndConfirm(live, track, root, segs, uri);
  const fresh = (await track.get("devices")).filter((d) => !before.has(d.raw.id));
  if (!fresh.length) throw new Error(`loaded ${catalogId} onto "${track.raw.name}" but cannot find it in the device list`);
  return fresh[fresh.length - 1];
}

/** A loaded device's parameter list in the catalog/params shape, plus the ids to set them by. */
export async function liveSpecs(live: Ableton, deviceId: string): Promise<(ParamSpec & { id: string })[]> {
  const ps = await deviceParams(live, deviceId);
  const q = ps.filter((p) => p.is_quantized);
  const ops = q.map((p) => getOp("device-parameter", p.id, "value_items"));
  const items = results(ops, await batch(live, ops)) as unknown[];
  const byId = new Map(q.map((p, i) => [p.id, Array.isArray(items[i]) ? (items[i] as unknown[]).map(String) : []]));
  return ps.map((p) => {
    const it = byId.get(p.id);
    return { id: p.id, name: p.name, min: p.min, max: p.max, quantized: p.is_quantized, ...(it?.length ? { items: it } : {}) };
  });
}

/** Offline: every catalog id loadable, every name known where catalog/params has the device. Throws, naming all of it. */
export function preflight(recipes: Recipe[]) {
  const errors: string[] = [];
  for (const r of recipes) {
    const ids = [PATCH_DEVICES[r.device], ...r.fx.map((s) => s.device)];
    for (const id of ids) {
      try {
        parseLoad(id);
      } catch (e) {
        errors.push(`${r.id}: ${(e as Error).message}`);
      }
    }
    errors.push(...checkRecipe(r).errors.map((e) => `${r.id}: ${e}`));
  }
  if (errors.length) throw new Error(`nothing touched - ${[...new Set(errors)].join("; ")}`);
}

interface DevicePlan {
  label: string; // "Drift" or "fx[0] saturator"
  catalogId: string;
  name: string; // the device's name on the track
  ops: Op[];
  names: string[]; // param name per op
}
export interface PreparedPatch {
  recipe: Recipe;
  track: Track;
  trackName: string;
  plans: DevicePlan[];
  loaded: string[];
  display: { device: string; param: string; asked: string; shown: string }[];
}

/**
 * Load what is missing and resolve every value - sets nothing. Rules for an existing track: one the
 * tools did not name (`owned` false) or one with a different instrument needs `force`; an audio
 * track never works. The recipe's device already on the track is reused, as is each fx device found
 * after it by name, so a rerun loads nothing twice.
 */
export async function preparePatch(live: Ableton, track: Track, trackName: string, recipe: Recipe, o: { force: boolean; owned: boolean; created: boolean }): Promise<PreparedPatch> {
  if (!(await track.get("has_midi_input"))) throw new Error(`track "${trackName}" is an audio track; ${recipe.device} needs a MIDI track`);
  const instId = PATCH_DEVICES[recipe.device];
  const cls = loadParams(instId)?.class ?? null;
  const devices = await track.get("devices");
  const isInst = (d: Device) => d.raw.name === recipe.device || (cls !== null && (d.raw as any).class_name === cls);
  let inst = devices.find(isInst);
  if (!o.created && !o.force) {
    if (!o.owned) throw new Error(`track "${trackName}" was not made by these tools (they name theirs "Patch <id>"); --force applies ${recipe.id} to it anyway`);
    const other = devices.find((d) => !isInst(d) && !["audio_effect", "midi_effect"].includes((d.raw as any).type));
    if (!inst && other) throw new Error(`track "${trackName}" has ${visible(other.raw.name)}, not ${recipe.device}; --force loads ${recipe.device} onto it`);
  }
  const loaded: string[] = [];
  if (!inst) {
    inst = await loadDevice(live, track, instId);
    loaded.push(inst.raw.name);
  }
  // fx: reuse a device of that name after the instrument (each one claimed once), else load it
  const after = (await track.get("devices")).filter((d) => d.raw.id !== inst!.raw.id);
  const claimed = new Set<string>();
  const fxDevices: Device[] = [];
  for (const step of recipe.fx) {
    const want = deviceName(step.device);
    let d = after.find((x) => x.raw.name === want && !claimed.has(x.raw.id));
    if (!d) {
      d = await loadDevice(live, track, step.device);
      loaded.push(d.raw.name);
    }
    claimed.add(d.raw.id);
    fxDevices.push(d);
  }

  const targets: { label: string; catalogId: string; device: Device; values: Record<string, RawValue> }[] = [
    { label: recipe.device, catalogId: instId, device: inst, values: recipe.params },
    ...recipe.fx.map((s, i) => ({ label: `fx[${i}] ${s.device}`, catalogId: s.device, device: fxDevices[i], values: s.params })),
  ];
  const errors: string[] = [];
  const plans: DevicePlan[] = [];
  const asks: { plan: DevicePlan; key: string; name: string; spec: ParamSpec & { id: string }; text: string }[] = [];
  for (const t of targets) {
    const specs = await liveSpecs(live, t.device.raw.id);
    const idOf = new Map(specs.map((s) => [s.name, s.id]));
    const r = planValues(t.label, specs, t.values);
    errors.push(...r.errors);
    const plan: DevicePlan = { label: t.label, catalogId: t.catalogId, name: t.device.raw.name, ops: [], names: [] };
    for (const f of r.fixed) {
      plan.ops.push(setOp("device-parameter", idOf.get(f.name)!, "value", f.value));
      plan.names.push(f.name);
    }
    for (const a of r.display) asks.push({ plan, key: `${plans.length}:${a.name}`, name: a.name, spec: a.spec as ParamSpec & { id: string }, text: a.text });
    plans.push(plan);
  }
  const display: PreparedPatch["display"] = [];
  if (asks.length) {
    const keyed = new Map(asks.map((a) => [a.key, a]));
    const { resolved, errors: de } = await resolveDisplays(
      asks.map((a) => ({ key: a.key, name: a.name, min: a.spec.min, max: a.spec.max, quantized: a.spec.quantized, text: a.text })),
      async (q) => {
        const ops = q.map((x) => ({ ns: "device-parameter", nsid: keyed.get(x.key)!.spec.id, name: "str_for_value", args: [x.value] }));
        return (await batch(live, ops)).map((r) => (r.ok ? String(r.result) : new Error(r.error)));
      },
    );
    errors.push(...de.map((e) => `${asks.find((a) => e.startsWith(`"${a.name}"`))?.plan.label ?? recipe.device}: ${e}`));
    for (const a of asks) {
      const r = resolved.get(a.key);
      if (!r) continue;
      a.plan.ops.push(setOp("device-parameter", a.spec.id, "value", r.value));
      a.plan.names.push(a.name);
      display.push({ device: a.plan.label, param: a.name, asked: a.text, shown: r.shown });
    }
  }
  if (errors.length) throw new Error(`${recipe.id}: nothing set - ${errors.join("; ")}${loaded.length ? ` (loaded ${loaded.join(", ")} on "${trackName}"; it stays)` : ""}`);
  return { recipe, track, trackName, plans, loaded, display };
}

/** Set everything prepared, instrument first then fx in recipe order, in one batch. A param Live refuses (disabled) is listed, not fatal. */
export async function commitPatch(live: Ableton, p: PreparedPatch) {
  const ops = p.plans.flatMap((x) => x.ops);
  const res = await batch(live, ops);
  const skipped: string[] = [];
  const counts = p.plans.map(() => 0);
  let k = 0;
  p.plans.forEach((plan, i) =>
    plan.ops.forEach((_, j) => {
      const r = res[k++];
      if (r.ok) counts[i]++;
      else skipped.push(`${plan.label} "${plan.names[j]}" (${r.error})`);
    }),
  );
  return {
    device: p.plans[0].name,
    set: counts[0],
    fx: p.plans.slice(1).map((plan, i) => ({ device: plan.catalogId, name: plan.name, set: counts[i + 1] })),
    ...(p.loaded.length ? { loaded: p.loaded } : {}),
    ...(p.display.length ? { display: p.display } : {}),
    ...(skipped.length ? { skipped } : {}),
  };
}

// ---- able patch

export const patch: Command = {
  summary: "put a sound recipe (catalog/patches/<id>.yaml) on a track: load the synth + fx, set every param",
  usage: "able patch <id> [--track t] [--force]",
  help: [
    '  Default track: "Patch <id>", created if missing (reused on a rerun). --track t names another; a track',
    "  that does not exist yet is created. An existing track the tools did not name \"Patch ...\", or one with a",
    "  different instrument, needs --force. The recipe's synth is loaded if the track lacks it, then each fx.",
    '  Values: item names ("Saw"), display strings ("320 Hz", found with Live\'s str_for_value), "NN%" of',
    "  min..max, raw numbers. Every value is checked before any is set; one bad value sets nothing.",
    "  Output: {track, device, set, fx: [{device, name, set}], loaded?, display?: [{param, asked, shown}], skipped?}.",
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args, ["force"]);
    if (p.pos.length !== 1) throw new Error(this.usage);
    const recipe = findRecipe(p.pos[0]);
    preflight([recipe]);
    const force = !!p.flags.force;
    const trackArg = str(p, "track");
    const name = trackArg ?? `Patch ${recipe.id}`;
    const live = await ctx.live();
    const tracks = await live.song.get("tracks");
    let track = tracks.find((t) => visible(t.raw.name) === name.trim());
    if (!track && trackArg !== undefined && /^\d+$/.test(trackArg.trim())) {
      track = tracks[Number(trackArg)];
      if (!track) throw new Error(`no track ${trackArg} (there are ${tracks.length})`);
    }
    const created = !track;
    if (!track) {
      track = await live.song.createMidiTrack(-1);
      await track.set("name", name);
    }
    const trackName = visible(track.raw.name) || name;
    const prepared = await preparePatch(live, track, trackName, recipe, { force, created, owned: trackName.startsWith("Patch ") });
    return { track: trackName, ...(created ? { created: true } : {}), ...(await commitPatch(live, prepared)) };
  },
};

// ---- able patches

const row = (r: Recipe) => ({
  id: r.id, name: r.name, device: r.device, role: r.role, artists: r.artists, genre: r.genre, part: r.play.part,
  params: Object.keys(r.params).length, fx: r.fx.map((s) => s.device), confidence: r.confidence, names_checked: r.names_checked, untested: r.untested,
});

/** --check over a set of recipes: ok ids, failures with every reason, and devices that have no params file. */
function checkAll(recipes: Recipe[]) {
  const ok: string[] = [];
  const failed: { id: string; file: string; errors: string[] }[] = [];
  const unchecked: { id: string; devices: string[] }[] = [];
  for (const r of recipes) {
    const c = checkRecipe(r);
    if (c.errors.length) failed.push({ id: r.id, file: rel(r.file), errors: c.errors });
    else if (c.unchecked.length) unchecked.push({ id: r.id, devices: c.unchecked });
    else ok.push(r.id);
  }
  return { ok, failed, unchecked };
}

function failure(head: string, failed: { id: string; file: string; errors: string[] }[], invalid: { file: string; error: string }[], tail: string[] = []) {
  const lines = [head, ...invalid.map((x) => `  ${x.error}`), ...failed.flatMap((f) => [`  ${f.id} (${f.file}):`, ...f.errors.map((e) => `    ${e}`)]), ...tail];
  return new Error(lines.join("\n"));
}

export const patches: Command = {
  summary: "list sound recipes (catalog/patches); --check validates param names offline, --check-live against Live",
  usage: "able patches [--device d] [--artist a] [--role r] [--check] [--check-live]",
  help: [
    "  Filters: --device (Drift | Meld | Operator | Wavetable, or the catalog id), --artist (substring),",
    "  --role (sub, bass, lead, pad, keys, pluck, stab, chord, fx, texture).",
    "  --check: every recipe's param names, items and ranges against catalog/params/<device>.json. A miss exits 1",
    "  listing the 3 closest names; a device with no params file is reported as unchecked.",
    '  --check-live (needs Live): loads each device the recipes use on a "Patch Lab <Device>" track (made if',
    "  missing, reused otherwise), dumps its params to catalog/params/<device>.json, validates every recipe, and",
    "  sets names_checked: true in the files that pass - that one line only.",
    "  A recipe file that does not parse is listed under invalid (and fails --check).",
  ].join("\n"),
  async run(args, ctx) {
    const p = parseArgs(args, ["check", "check-live"]);
    if (p.pos.length) throw new Error(this.usage);
    const dev = str(p, "device")?.trim().toLowerCase();
    const artist = str(p, "artist")?.trim().toLowerCase();
    const role = str(p, "role")?.trim();
    const { recipes: all, invalid } = loadRecipes();
    const recipes = all.filter(
      (r) => (!dev || r.device.toLowerCase() === dev || PATCH_DEVICES[r.device] === dev) && (!artist || r.artists.some((a) => a.toLowerCase().includes(artist))) && (!role || r.role === role),
    );

    if (p.flags["check-live"]) {
      const live = await ctx.live();
      const ids = [...new Set(recipes.flatMap((r) => [PATCH_DEVICES[r.device], ...r.fx.map((s) => s.device)]))];
      const dumped: { device: string; file: string; count: number; track: string }[] = [];
      const skipped: string[] = [];
      for (const id of ids) {
        let entry: { name: string; kind: string };
        try {
          entry = loadEntry(id) as { name: string; kind: string };
          parseLoad(id);
        } catch (e) {
          skipped.push(`${id} (${(e as Error).message})`);
          continue;
        }
        const name = `Patch Lab ${entry.name}`;
        let t = (await live.song.get("tracks")).find((x) => visible(x.raw.name) === name);
        if (!t) {
          t = entry.kind === "instrument" ? await live.song.createMidiTrack(-1) : await live.song.createAudioTrack(-1);
          await t.set("name", name);
        }
        const d = (await t.get("devices")).find((x) => x.raw.name === entry.name) ?? (await loadDevice(live, t, id));
        const specs = (await liveSpecs(live, d.raw.id)).map(({ id: _id, ...s }) => s);
        const file = writeParams(id, { device: d.raw.name, class: (d.raw as any).class_name ?? null, count: specs.length, source: `live dump ${localDate()} (able patches --check-live)`, params: specs });
        dumped.push({ device: id, file: rel(file), count: specs.length, track: name });
      }
      const { ok, failed, unchecked } = checkAll(recipes);
      const marked = ok.filter((id) => markNamesChecked(recipes.find((r) => r.id === id)!.file));
      const out = { dumped, ok, marked, ...(unchecked.length ? { unchecked } : {}), ...(skipped.length ? { skipped } : {}) };
      if (failed.length || invalid.length)
        throw failure(`patches --check-live: ${failed.length + invalid.length} recipe(s) fail (names_checked set on ${marked.length ? marked.join(", ") : "none"}):`, failed, invalid, [`  dumped: ${dumped.map((x) => `${x.file} (${x.count})`).join(", ") || "none"}`]);
      return out;
    }

    if (p.flags.check) {
      const { ok, failed, unchecked } = checkAll(recipes);
      if (failed.length || invalid.length)
        throw failure(`patches --check: ${failed.length + invalid.length} recipe(s) fail:`, failed, invalid, unchecked.length ? [`  unchecked (no catalog/params file): ${unchecked.map((u) => `${u.id} [${u.devices.join(", ")}]`).join(", ")}`] : []);
      return { checked: recipes.length, ok, ...(unchecked.length ? { unchecked } : {}) };
    }

    return { count: recipes.length, patches: recipes.map(row), ...(invalid.length ? { invalid } : {}) };
  },
};
