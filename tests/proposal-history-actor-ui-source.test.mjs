import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync("apps/web/src/components/research-proposals/proposal-detail-workspace.tsx", "utf8");

test("history never names the viewer on an event whose actor the API hides", () => {
  const body = source.slice(source.indexOf("function getSubmissionActorName"), source.indexOf("function getAttachmentUploaderName"));
  assert.match(body, /event\.actorId && account\?\.id === event\.actorId/);
  assert.doesNotMatch(body, /submittedById/);
});
