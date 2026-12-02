// Groove pool control.
//   tsx scripts/groove.ts pool                                  list grooves in the pool with their amounts
//   tsx scripts/groove.ts global 1.0                             global amount (0..1.3)
//   tsx scripts/groove.ts dial "Swing 16" --timing 0.6 [--quantize 0 --random 0 --velocity 0]
//   tsx scripts/groove.ts apply "Swing 16" --tracks "UKG Drums,UKG Bass" [--scene 4]   set clip groove on those tracks
//   tsx scripts/groove.ts clear --tracks "UKG Drums" (--scene 4 | --all)   --all = every clip on those tracks
//   tsx scripts/groove.ts show --tracks "UKG Drums,UKG Bass"     which groove each clip has
//   tsx scripts/groove.ts justin "Swing 16" --tracks "..."       = dial timing .6 + apply + global 1.0
// dial and justin edit the pool groove itself, so every clip in the set that uses that groove changes, not just these tracks.
import { withLive, print } from "../lib/live.js";
import { groovePool, findGroove, setGrooveParams, setGlobalGroove, clipGroove, setClipGroove, clipsOnTracks, JUSTIN_DEFAULT } from "../lib/groove.js";

const args = process.argv.slice(2);
const cmd = args[0];
const usage = "usage: groove.ts pool | global <amt> | dial <groove> --timing .6 | apply <groove> --tracks a,b [--scene n] | clear --tracks a (--scene n | --all) | show --tracks a | justin <groove> --tracks a,b";
const BOOL_FLAGS = new Set(["--all"]);
const flag = (n: string) => {
  const i = args.indexOf(`--${n}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) throw new Error(`--${n} needs a value`);
  return v;
};
// A number flag must parse: Number("abc") is NaN, and NaN written to Live is worse than an error.
const num = (n: string, lo: number, hi: number) => {
  const v = flag(n);
  if (v === undefined) return undefined;
  const x = Number(v);
  if (v.trim() === "" || !Number.isFinite(x) || x < lo || x > hi) throw new Error(`--${n} must be a number in ${lo}..${hi}, got "${v}"`);
  return x;
};
// Positionals: skip every "--flag value" pair (and boolean flags, which take no value).
const pos: string[] = [];
for (let i = 1; i < args.length; i++) {
  if (args[i].startsWith("--")) {
    if (!BOOL_FLAGS.has(args[i])) i++;
  } else pos.push(args[i]);
}
const tracks = flag("tracks")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
const scene = num("scene", 1, 9999);
if (scene !== undefined && !Number.isInteger(scene)) throw new Error("--scene must be a whole number (1-based)");
const all = args.includes("--all");

const needTracks = () => {
  if (!tracks.length) throw new Error(`${cmd} needs --tracks "a,b". ${usage}`);
};
const needGroove = () => {
  if (!pos[0]) throw new Error(`${cmd} needs a groove name. ${usage}`);
};

// Validate everything that doesn't need Live before connecting.
const params = { timing: num("timing", 0, 1), quantize: num("quantize", 0, 1), random: num("random", 0, 1), velocity: num("velocity", -1, 1) };
const globalOverride = num("global", 0, 1.3);
let globalAmt: number | undefined;
if (cmd === "global") {
  globalAmt = pos[0] === undefined ? NaN : Number(pos[0]);
  if (pos[0] === undefined || pos[0].trim() === "" || !Number.isFinite(globalAmt) || globalAmt < 0 || globalAmt > 1.3)
    throw new Error(`global needs a number in 0..1.3, got "${pos[0] ?? ""}"`);
}
if (cmd === "dial") {
  needGroove();
  if (Object.values(params).every((v) => v === undefined)) throw new Error("dial needs at least one of --timing --quantize --random --velocity");
}
if (cmd === "apply" || cmd === "justin") (needGroove(), needTracks());
if (cmd === "show") needTracks();
if (cmd === "clear") {
  needTracks();
  if (scene === undefined && !all) throw new Error("clear without --scene would wipe the groove from every clip on those tracks; pass --scene N, or --all if that is what you want");
}

print(
  await withLive(async (live) => {
    // clipsOnTracks matches names exactly and skips the rest, so a typo would "succeed" having touched nothing.
    const checkTracks = async () => {
      const names = (await live.song.get("tracks")).map((t) => t.raw.name);
      const unknown = tracks.filter((n) => !names.includes(n));
      if (unknown.length) throw new Error(`no track named ${unknown.map((n) => `"${n}"`).join(", ")}`);
    };
    switch (cmd) {
      case "pool":
        return { global: await live.song.get("groove_amount"), pool: await groovePool(live) };
      case "global":
        await setGlobalGroove(live, globalAmt!);
        return { global: await live.song.get("groove_amount") };
      case "dial": {
        const g = await findGroove(live, pos[0]);
        console.error(`note: "${g.name}" is a shared pool groove; this changes every clip in the set that uses it.`);
        await setGrooveParams(live, g, params);
        return (await groovePool(live)).find((x) => x.id === g.id);
      }
      case "apply":
      case "clear":
      case "justin": {
        await checkTracks();
        const g = cmd === "clear" ? null : await findGroove(live, pos[0]);
        if (cmd === "justin" && g) {
          console.error(`note: "${g.name}" is a shared pool groove; its timing/quantize/random/velocity change for every clip that uses it, and the global amount changes for the whole set.`);
          await setGrooveParams(live, g, { timing: params.timing ?? JUSTIN_DEFAULT.timing, quantize: JUSTIN_DEFAULT.quantize, random: JUSTIN_DEFAULT.random, velocity: JUSTIN_DEFAULT.velocity });
          await setGlobalGroove(live, globalOverride ?? JUSTIN_DEFAULT.global);
        }
        const clips = (await clipsOnTracks(live, tracks)).filter((c) => scene === undefined || c.slot === scene - 1);
        if (!clips.length) console.error("note: no clips matched those tracks/scene; nothing was set.");
        for (const c of clips) await setClipGroove(c.clip, g);
        return { groove: g?.name ?? null, clips: clips.map((c) => `${c.track}[${c.slot + 1}]`), global: await live.song.get("groove_amount") };
      }
      case "show": {
        await checkTracks();
        const clips = await clipsOnTracks(live, tracks);
        const rows = [];
        for (const c of clips) rows.push({ track: c.track, slot: c.slot + 1, name: await c.clip.get("name"), groove: (await clipGroove(c.clip))?.name ?? null });
        return rows;
      }
      default:
        return usage;
    }
  }),
);
