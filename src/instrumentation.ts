export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Hostinger/lsnode keeps fd 0 as a live socket to the supervisor. Never
    // close it (the supervisor restarts the app if it sees EOF). Instead make
    // process.stdin harmless so a lazy stdin init cannot throw `open EEXIST`.
    try {
      const { Readable } = await import("node:stream");
      const dummy = new Readable({ read() {} });
      Object.defineProperty(process, "stdin", {
        value: dummy,
        writable: true,
        configurable: true,
        enumerable: true,
      });
      // lsnode's process.getStdin() throws `open EEXIST`; short-circuit it.
      Object.defineProperty(process, "getStdin", {
        value: () => dummy,
        writable: true,
        configurable: true,
      });
    } catch {
      // ignore
    }

    // Process scans and send the daily report inside the app server process.
    // This replaces the need for a separate worker or per-minute host cron.
    try {
      const { startInProcessScheduler } = await import("./lib/scheduler");
      startInProcessScheduler();
    } catch (error) {
      console.error("[instrumentation] failed to start in-process scheduler:", error);
    }
  }
}
