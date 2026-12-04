import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
// Parser/kernel regressions need NumPy; the PokerKit-only rules venv is not this test environment.
const python =
  process.env.RIVERLINE_PIO_PYTHON ??
  resolve(
    ".artifacts/solver/oracle-venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
  );
if (!existsSync(python))
  throw Error(
    "PIO tests need the existing oracle Python environment; set RIVERLINE_PIO_PYTHON to its interpreter. No dependencies are installed automatically.",
  );
const child = spawn(
  python,
  ["-m", "unittest", "discover", "-s", "tests/pio_cfr", "-p", "test_*.py"],
  { stdio: "inherit", windowsHide: true },
);
child.on("error", (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    if (process.platform === "win32" && child.pid)
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      }).on("error", () => child.kill());
    else child.kill();
  });
