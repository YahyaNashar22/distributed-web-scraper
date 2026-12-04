import { spawn } from "node:child_process";
import { setup } from "./setup.mjs";

await setup();
const args = process.argv.slice(2);
const child = spawn(
  "docker",
  [
    "compose",
    ...(args.includes("--demo") ? ["--profile", "demo"] : []),
    "up",
    "--build",
    ...args.filter((arg) => arg !== "--demo"),
  ],
  { stdio: "inherit", cwd: new URL("..", import.meta.url) },
);
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
