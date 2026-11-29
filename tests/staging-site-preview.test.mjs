import assert from "node:assert/strict";
import {mkdtemp, readdir, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {buildStagingPreview} from "../backend/deployment/staging-site/build-preview.mjs";

test("Staging previews contain only approved website files and a blank key", async () => {
  const root = await mkdtemp(join(tmpdir(), "zhengmai-preview-"));
  try {
    const website = await buildStagingPreview(join(root, "site"));
    const portable = await buildStagingPreview(join(root, "portable"), {windows:true});
    const content = [
      "index.html", "implementation.html", "style.css", "public-config.js", "app.mjs",
      "services.mjs", "cloud-storage.mjs", "auth-session-coordinator.mjs", "favicon.svg", "backend/supabase/functions/_shared/markets.json"
    ];
    for (const [result, additional] of [
      [website, [".nojekyll"]],
      [portable, ["site-files.json", "start-windows.bat", "start-windows.ps1"]]
    ]) {
      const tree = await readdir(result.target, {recursive:true, withFileTypes:true});
      const fileCount = tree.filter(entry => entry.isFile()).length;
      assert.deepEqual(result.files.toSorted(), [...content, ...additional].sort());
      assert.equal(fileCount, result.files.length);
      if (portable === result) {
        const launcher = await readFile(join(result.target, "start-windows.ps1"));
        assert.deepEqual([...launcher.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
      }
      const config = await readFile(join(result.target, "public-config.js"), "utf8");
      assert.ok(config.includes("https://tcpwezjcuzuawvijqukl.supabase.co"));
      assert.match(config,/liveSearchEnabled:\s*false/);
      assert.ok(/supabasePublishableKey:\s*""/.test(config));
      assert.ok(!/sb_(?:secret|publishable)_[\w-]+/.test(config));
      const userGuide = await readFile(join(result.target, "implementation.html"), "utf8");
      assert.ok(userGuide.includes("返回工作台"));
      assert.ok(!userGuide.includes("./backend/README.md"));
      const page = await readFile(join(result.target, "index.html"), "utf8");
      const app = await readFile(join(result.target, "app.mjs"), "utf8");
      assert.match(page, /class="tag" id="workspace-mode"/);
      assert.match(app, /\$\("workspace-mode"\)\.textContent = state\.page === "search"/);
      assert.match(page, /id="workspace-storage-label"/);
      assert.match(app, /\$\("workspace-storage-label"\)\.textContent = repository\.isCloudUser\(\)/);
      await assert.rejects(buildStagingPreview(result.target), {code:"EEXIST"});
    }
  } finally {
    await rm(root, {recursive:true, force:true});
  }
});
