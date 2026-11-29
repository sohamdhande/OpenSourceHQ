import { describe, expect, it } from "vitest";
import { extractReferencedIssues } from "@/features/tasks/task-pr-sync";

describe("extractReferencedIssues", () => {
  it("extracts #issue numbers and GitHub URLs from PR title and body", () => {
    const res = extractReferencedIssues(
      "Fix #42: handle webhook retries",
      "Closes #108 and addresses https://github.com/nstsdc/opensourcehq/issues/215."
    );
    expect(res.issueNumbers).toEqual([42, 108]);
    expect(res.urls).toEqual(["https://github.com/nstsdc/opensourcehq/issues/215"]);
  });
});

