// Imported in place of both ableton-js and the two filesystem reads in lib/live.ts.
// No socket, real server port file or Ableton process is involved.
export const server = {
  present: true,
  start: async (): Promise<void> => {},
  events: [] as string[],
};

export function existsSync() {
  return server.present;
}

export function statSync() {
  return { mtime: { toLocaleTimeString: () => "mock startup" } };
}

export class Ableton {
  constructor(readonly options: { commandTimeoutMs: number }) {
    server.events.push("create");
  }
  async start() {
    server.events.push("start");
    return server.start();
  }
  async close() {
    server.events.push("close");
  }
}
