import { test } from "node:test";
import assert from "node:assert/strict";
import { recipeContent } from "../js/ai.js";

test("a caption is sent as text", () => {
  assert.equal(recipeContent({ caption: "Tarte aux pommes" }), "Caption:\n\nTarte aux pommes");
});

test("photographed pages are sent as images, in order", () => {
  const content = recipeContent({ pages: ["data:image/jpeg;base64,AAAA", "data:image/jpeg;base64,BBBB"] });
  assert.deepEqual(content.map((b) => b.type), ["image", "image", "text"]);
  assert.deepEqual(content[0].source, { type: "base64", media_type: "image/jpeg", data: "AAAA" });
  assert.equal(content[1].source.data, "BBBB");
});
