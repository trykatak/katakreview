import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import { isLiveChecklistCommentBody, TODO_SPINNER_URL } from "./leapingComment.ts";
import { createTodoTracker } from "./todoTracking.ts";

describe("to-do list in a progress comment", () => {
  it("takes its spinner from an asset that ships in this repo, under this release's tag", () => {
    const { host, pathname } = new URL(TODO_SPINNER_URL);
    expect(host).toBe("raw.githubusercontent.com");
    const [owner, repo, tag, ...asset] = pathname.slice(1).split("/");
    expect([owner, repo, tag]).toEqual(["trykatak", "katakreview", `v${packageJson.version}`]);
    expect(existsSync(join(import.meta.dirname, "..", ...asset))).toBe(true);
  });

  it("is live while an item is in progress, and not once the list completes", async () => {
    const bodies: string[] = [];
    const tracker = createTodoTracker(async (body) => {
      bodies.push(body);
    });
    tracker.update({ todos: [{ content: "read the diff", status: "in_progress" }] });
    await tracker.flush();
    tracker.update({ todos: [{ content: "read the diff", status: "completed" }] });
    await tracker.flush();
    tracker.cancel();

    expect(bodies.map(isLiveChecklistCommentBody)).toEqual([true, false]);
  });

  it("still counts a list katakreview 1.0.0 left in progress as live", () => {
    expect(
      isLiveChecklistCommentBody(
        `- [ ] <img src="https://uploads.pullfrog.com/Progress%20Indicator.gif" width="11" /> read the diff`
      )
    ).toBe(true);
  });

  it("counts a list another release left in progress as live, and not the same asset on another host", () => {
    const other = TODO_SPINNER_URL.replace(`v${packageJson.version}`, "v9.9.9");
    expect(other).not.toBe(TODO_SPINNER_URL);
    expect(isLiveChecklistCommentBody(`<picture><img src="${other}" width="12" height="12" /></picture>`)).toBe(
      true
    );
    expect(isLiveChecklistCommentBody(`<img src="https://example.com/v1.1.0/assets/todo-spinner.svg">`)).toBe(
      false
    );
  });
});
