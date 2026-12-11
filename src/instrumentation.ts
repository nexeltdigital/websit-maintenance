export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Hostinger/lsnode can throw EEXIST when Node lazily creates process.stdin.
    // fd 0 is an already-open socket there, so uv_pipe_open(0) fails. Replace
    // fd 0 with /dev/null and provide a harmless dummy stdin stream.
    try {
      const fs = await import("node:fs");
      if (process.platform !== "win32") {
        try {
          fs.closeSync(0);
          const fd = fs.openSync("/dev/null", "r");
          if (fd !== 0) {
            try {
              fs.closeSync(fd);
            } catch {
              // ignore
            }
          }
        } catch {
          // ignore
        }
      }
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
