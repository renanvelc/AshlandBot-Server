import { spawn } from "node:child_process";

const child = spawn(
  process.execPath,
  ["dist/index.js"],
  {
    cwd: process.cwd(),
    stdio: "inherit",
    env: {
      ...process.env,
      APP_ENV: "production",
      APP_ENV_FILE: process.env.APP_ENV_FILE || ".env",
    },
  },
);

child.once("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exitCode = code ?? 1;
});
