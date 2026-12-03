// Many Live operations in one round trip. Live's Remote Script answers on its tick (~12ms each), so
// 585 sequential reads cost seconds; as one "batch" command they cost one tick. Needs
// remote-script/patch-batch.py installed; without it every op goes out as its own command instead
// (parallel, bounded), so everything still works, only slower.
import type { Ableton } from "ableton-js";
import { Namespace } from "ableton-js/ns/index";

export interface Op {
  ns: string; // "song" | "track" | "device" | "device-parameter" | "clip_slot" | "clip" | "scene" | ...
  nsid?: string; // object id (from a .raw); omitted for singletons like song
  name: string; // command: "get_prop" | "set_prop" | a handler method | a Live API method
  args?: Record<string, unknown> | unknown[];
}
export type OpResult = { ok: true; result: any } | { ok: false; error: string };

export const getOp = (ns: string, nsid: string | undefined, prop: string): Op => ({ ns, nsid, name: "get_prop", args: { prop } });
export const setOp = (ns: string, nsid: string | undefined, prop: string, value: unknown): Op => ({ ns, nsid, name: "set_prop", args: { prop, value } });

const FALLBACK_PARALLEL = 16;
// Per process: once Live says there is no batch handler, stop asking. A new daemon/process asks again,
// so installing the patch only needs the control surface toggled, not a repo-side change.
let missing = false;
export const batchAvailable = () => !missing;

/** Run ops in order inside one Live tick. Results line up with ops; one failing op does not fail the rest. */
export async function batch(live: Ableton, ops: Op[]): Promise<OpResult[]> {
  if (!ops.length) return [];
  if (!missing) {
    try {
      return (await new Namespace(live, "batch").sendCommand("run", { ops })) as OpResult[];
    } catch (e) {
      if (!/No handler for namespace/.test((e as Error).message)) throw e;
      missing = true;
    }
  }
  return runIndividually(live, ops);
}

async function runIndividually(live: Ableton, ops: Op[]): Promise<OpResult[]> {
  const out = new Array<OpResult>(ops.length);
  let next = 0;
  const worker = async () => {
    while (next < ops.length) {
      const i = next++;
      const { ns, nsid, name, args } = ops[i];
      try {
        out[i] = { ok: true, result: await live.sendCommand({ ns, nsid, name, args: args as any }) };
      } catch (e) {
        out[i] = { ok: false, error: (e as Error).message };
      }
    }
  };
  // Fallback order is NOT guaranteed (parallel). Callers that depend on op order (a mode switch
  // before the params it gates) should set those in separate batches until the patch is in.
  await Promise.all(Array.from({ length: Math.min(FALLBACK_PARALLEL, ops.length) }, worker));
  return out;
}

/** Results of a batch where every op must succeed; the first failure throws with its op index. */
export function results(ops: Op[], res: OpResult[]): any[] {
  return res.map((r, i) => {
    if (!r.ok) throw new Error(`${ops[i].ns}.${ops[i].name}${ops[i].args && "prop" in (ops[i].args as object) ? `(${(ops[i].args as any).prop})` : ""} failed: ${r.error}`);
    return r.result;
  });
}

/** One get_prop per entry, one round trip. */
export async function getProps(live: Ableton, items: { ns: string; nsid?: string; prop: string }[]): Promise<any[]> {
  const ops = items.map((x) => getOp(x.ns, x.nsid, x.prop));
  return results(ops, await batch(live, ops));
}

export interface ParamInfo {
  id: string;
  name: string; // trimmed - Live pads some names
  value: number;
  min: number;
  max: number;
  is_quantized: boolean;
}

/**
 * Every parameter of a device with name/value/min/max/is_quantized. Name, value and is_quantized come
 * free with the parameter list; min and max are two reads per parameter, sent as one batch.
 */
export async function deviceParams(live: Ableton, deviceId: string): Promise<ParamInfo[]> {
  const [list] = await getProps(live, [{ ns: "device", nsid: deviceId, prop: "parameters" }]);
  const ops: Op[] = [];
  for (const p of list as { id: string }[]) ops.push(getOp("device-parameter", p.id, "min"), getOp("device-parameter", p.id, "max"));
  const mm = results(ops, await batch(live, ops));
  return (list as { id: string; name: string; value: number; is_quantized: boolean }[]).map((p, i) => ({
    id: p.id,
    name: p.name.trim(),
    value: p.value,
    min: mm[i * 2],
    max: mm[i * 2 + 1],
    is_quantized: p.is_quantized,
  }));
}
