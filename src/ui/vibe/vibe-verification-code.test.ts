import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const stylesheet = readFileSync(
  new URL("../../app/vibe-components.css", import.meta.url),
  "utf8",
);

test("验证码根节点不参与行盒基线计算", () => {
  const controlRule =
    /\.vibe-verification-code__control\s*\{([^}]*)\}/u.exec(stylesheet)?.[1] ?? "";

  assert.match(controlRule, /(?:^|[;\n])\s*display:\s*(?:block|flex)\s*;/u);
});
