import type { Ableton } from "ableton-js";

/** What a command gets from the daemon. Commands never open their own Live connection. */
export interface Ctx {
  cwd: string; // the client's working directory: resolve relative file args against it
  stdin: string | null; // piped stdin, when the client forwarded any
  log(msg: string): void; // streamed to the client's stderr while the command runs
  live(): Promise<Ableton>; // lazy: offline commands never trigger a connection
  exec(argv: string[], stdin?: string | null): Promise<unknown>; // run another command with the daemon's retry rules (for `batch`)
}

export interface Command {
  summary: string; // one line for the `able help` list
  usage: string;
  help?: string; // longer text for `able help <command>`
  run(args: string[], ctx: Ctx): Promise<unknown>;
}
