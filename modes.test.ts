import { describe, expect, it } from "vitest";
import { computeModes } from "./modes.ts";

function selfAuthors(botLogin: string | undefined): string[] | null {
  const incremental = computeModes({ agentId: "opencode", ...(botLogin && { botLogin }) }).find(
    (mode) => mode.name === "IncrementalReview"
  );
  // every `author=` code span of its own; the `comment author=<login> id=…` tag is a longer span
  return incremental?.prompt?.match(/`author=[^\s`]+`/g) ?? null;
}

describe("computeModes", () => {
  it("names the run's bot as the only thread author that is its own", () => {
    expect(selfAuthors("acme-review[bot]")).toEqual(["`author=acme-review[bot]`"]);
  });

  it("falls back to katak's App bot when the run context names none", () => {
    expect(selfAuthors(undefined)).toEqual(["`author=katak-review[bot]`"]);
  });
});
