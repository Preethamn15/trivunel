import { appendFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";

const childProcess = createRequire(import.meta.url)("node:child_process");
const spawn = childProcess.spawn;
childProcess.spawn = (...args) => {
  const [executable, argv, options] = args;
  const child = spawn(...args);
  child.once("spawn", () => {
    if (process.env.PAUSE_TEST_CLI === "1") child.kill("SIGSTOP");
    appendFileSync(process.env.TEST_CLI_PIDS, `${JSON.stringify({
      pid: child.pid, executable, argv, cwd: options.cwd, shell: options.shell, environmentKeys: Object.keys(options.env),
    })}\n`, { mode: 0o600 });
  });
  return child;
};
syncBuiltinESMExports();
