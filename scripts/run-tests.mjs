import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const temporaryDirectory = mkdtempSync(join(tmpdir(), "ashlandbot-tests-"));
const testDatabasePath = join(temporaryDirectory, "tests.sqlite");
const selectedTests = process.argv.slice(2);
const testFiles = selectedTests.length > 0
  ? selectedTests.map((file) => resolve(file))
  : readdirSync(resolve("tests"))
      .filter((file) => file.endsWith(".test.mjs"))
      .sort()
      .map((file) => resolve("tests", file));

const isolatedEnvironment = {
  ...process.env,
  APP_ENV: "production",
  SQLITE_DB_PATH: testDatabasePath,
  ASHLAND_SKIP_ENV_FILE: "true",
};

try {
  rmSync(resolve("dist"), { recursive: true, force: true });
  const build = spawnSync(process.execPath, [resolve("node_modules/typescript/bin/tsc")], {
    cwd: process.cwd(),
    env: isolatedEnvironment,
    stdio: "inherit",
  });
  if (build.status !== 0) {
    process.exitCode = build.status ?? 1;
  } else {
    const tests = spawnSync(process.execPath, ["--test", ...testFiles], {
      cwd: process.cwd(),
      env: isolatedEnvironment,
      stdio: "inherit",
    });
    process.exitCode = tests.status ?? 1;
  }
} finally {
  rmSync(temporaryDirectory, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 50,
  });
}
