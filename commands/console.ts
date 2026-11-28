import { spawnSync } from "node:child_process";
import arg from "arg";
import { resolveTarget, scopeArgs } from "./_configuration.ts";
import { orgConsoleUrl, repoConsoleUrl } from "../utils/consoleUrl.ts";

export async function runCli(input: { args: string[]; prog: string; showHelp?: boolean }) {
  const args = arg({ ...scopeArgs, "--no-browser": Boolean }, { argv: input.args });
  if (input.showHelp || args["--help"]) {
    console.log(
      `usage: ${input.prog} console [--org OWNER | --repo OWNER/REPO] [--no-browser]\n\nopen the selected console; defaults to the current GitHub repository.\nwithout a terminal, only print its URL.`
    );
    return;
  }
  if (args._.length) throw new Error("console accepts --org OWNER or --repo OWNER/REPO");
  const target = resolveTarget({ org: args["--org"], repo: args["--repo"] });
  const url = target.repo
    ? repoConsoleUrl({ owner: target.owner, name: target.repo })
    : orgConsoleUrl(target.owner);
  console.log(url);
  if (args["--no-browser"] || !process.stdout.isTTY) return;
  const result =
    process.platform === "win32"
      ? spawnSync("rundll32.exe", ["url.dll,FileProtocolHandler", url], { stdio: "ignore" })
      : spawnSync(process.platform === "darwin" ? "open" : "xdg-open", [url], {
          stdio: "ignore",
        });
  if (result.error || result.status !== 0)
    console.error("could not open a browser; open the URL above");
}
