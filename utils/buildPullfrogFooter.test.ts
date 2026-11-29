import { describe, expect, it } from "vitest";
import { buildPullfrogFooter } from "./buildPullfrogFooter.ts";

const clamped = {
  model: "anthropic/claude-opus",
  clamped: { from: "anthropic/claude-opus", reason: "card" as const },
};
const trial = {
  model: "anthropic/claude-opus",
  clamped: { from: "anthropic/claude-opus", reason: "trial" as const, creditsLeftUsd: 1 },
};

describe("buildPullfrogFooter provider-key links", () => {
  it("lead to the owner's providers page", () => {
    expect(buildPullfrogFooter({ ...clamped, owner: "acme" })).toContain(
      "[provider key](https://katak.review/orgs/acme/providers)"
    );
    expect(buildPullfrogFooter({ ...trial, owner: "acme" })).toContain(
      "[Connect a provider →](https://katak.review/orgs/acme/providers)"
    );
  });

  it("lead to the console home when the account is unknown, never to an empty org path", () => {
    const key = buildPullfrogFooter(clamped);
    const connect = buildPullfrogFooter(trial);
    expect(key).toContain("[provider key](https://katak.review/dashboard)");
    expect(connect).toContain("[Connect a provider →](https://katak.review/dashboard)");
    expect(`${key}${connect}`).not.toContain("/orgs//");
  });
});
