import { spawn } from "node:child_process";

const child = spawn(
  process.execPath,
  ["--import", "tsx", "src/index.ts"],
  {
    cwd: process.cwd(),
    stdio: "inherit",
    env: {
      ...process.env,
      APP_ENV: "development",
      APP_ENV_FILE: process.env.APP_ENV_FILE || ".env.development",
    },
  },
);

child.once("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exitCode = code ?? 1;
});
