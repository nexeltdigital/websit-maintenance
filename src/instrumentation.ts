export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Hostinger/lsnode can throw EEXIST when Node lazily creates process.stdin.
    // Provide a harmless dummy stream so builtin module facade init doesn't crash.
    try {
      const { Readable } = await import("node:stream");
      const dummy = new Readable({ read() {} });
      Object.defineProperty(process, "stdin", {
        value: dummy,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    } catch {
      // ignore
    }
  }
}
