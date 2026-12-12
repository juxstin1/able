// Tiny argv parser. node:util parseArgs treats "-12" as a short flag, and `able set ... -12` must work.
// Only "--" prefixed tokens are flags; everything else is positional.
export interface Parsed {
  pos: string[];
  flags: Record<string, string | true>;
  all: Record<string, string[]>; // every value of a repeated --flag, in order
}

/** `bool` lists the flags that take no value; every other --flag consumes the next token (or --flag=value). */
export function parseArgs(args: string[], bool: string[] = []): Parsed {
  const pos: string[] = [];
  const flags: Parsed["flags"] = {};
  const all: Parsed["all"] = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--") || a === "--") {
      pos.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (eq > 0) flags[name] = a.slice(eq + 1);
    else if (bool.includes(name)) flags[name] = true;
    else {
      const v = args[++i];
      if (v === undefined) throw new Error(`--${name} needs a value`);
      flags[name] = v;
    }
    if (typeof flags[name] === "string") (all[name] ??= []).push(flags[name] as string);
  }
  return { pos, flags, all };
}

export const str = (p: Parsed, n: string): string | undefined => {
  const v = p.flags[n];
  return typeof v === "string" ? v : undefined;
};
export const num = (p: Parsed, n: string, d?: number): number | undefined => {
  const v = str(p, n);
  if (v === undefined) return d;
  const x = Number(v);
  if (!Number.isFinite(x)) throw new Error(`--${n} must be a number, got "${v}"`);
  return x;
};
/** A flag that must be one of a fixed set of words; undefined when absent. */
export function oneOf<T extends string>(p: Parsed, n: string, values: readonly T[]): T | undefined {
  const v = str(p, n);
  if (v === undefined) return undefined;
  if (!(values as readonly string[]).includes(v)) throw new Error(`--${n} must be one of ${values.join(", ")}, got "${v}"`);
  return v as T;
}
