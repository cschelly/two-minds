import fs from "node:fs";
import fsp from "node:fs/promises";
import { afterEach, beforeEach, vi } from "vitest";

/**
 * Captures everything written to the console, stdout and stderr, and makes any
 * filesystem write throw. Tests then assert the sentinel keys appear nowhere.
 */
export function installLeakGuard() {
  const captured: string[] = [];
  const fsWrites: string[] = [];
  beforeEach(() => {
    captured.length = 0;
    fsWrites.length = 0;
    for (const m of ["log", "info", "warn", "error", "debug", "trace"] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void captured.push(a.map(String).join(" ")));
    for (const s of [process.stdout, process.stderr]) {
      const orig = s.write.bind(s);
      vi.spyOn(s, "write").mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
        captured.push(String(chunk));
        return (orig as (...x: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof s.write);
    }
    const rec = (name: string) => (...a: unknown[]) => {
      fsWrites.push(`${name}:${a.map(String).join(" ")}`);
      throw new Error(`unexpected fs write via ${name}`);
    };
    for (const fn of ["writeFileSync", "appendFileSync", "createWriteStream", "writeSync", "openSync"] as const)
      vi.spyOn(fs, fn).mockImplementation(rec(fn) as never);
    for (const fn of ["writeFile", "appendFile", "open"] as const) vi.spyOn(fsp, fn).mockImplementation(rec(fn) as never);
  });
  afterEach(() => vi.restoreAllMocks());
  return { captured, fsWrites };
}
