#!/usr/bin/env node

import "./utils/legacyEnv.ts";
import { runPullfrogCli } from "./runCli.ts";

await runPullfrogCli({
  cliArgs: ["gha"],
});
