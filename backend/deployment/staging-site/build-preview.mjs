import {mkdir, readFile, writeFile} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const projectRoot = new URL("../../../", import.meta.url);
const configPreview = `window.ZHENGMAI_CONFIG = Object.freeze({
  searchEndpoint: "",
  liveSearchEnabled: false,
  supabaseUrl: "https://tcpwezjcuzuawvijqukl.supabase.co",
  supabasePublishableKey: ""
});
`;

export async function buildStagingPreview(destination, {windows = false} = {}) {
  if (!destination) throw new Error("Specify a new local output directory");
  const target = resolve(destination);
  const manifest = await readFile(new URL("site-files.json", projectRoot), "utf8");
  const siteFiles = Object.keys(JSON.parse(manifest));
  for (const file of siteFiles) {
    if (!file.split("/").every(part => /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i.test(part))) {
      throw new Error("Invalid public file manifest");
    }
  }
  const allowed = windows
    ? [...siteFiles, "site-files.json", "start-windows.bat", "start-windows.ps1"]
    : [...siteFiles, ".nojekyll"];
  const files = await Promise.all(allowed.map(async file => ({
    file,
    content:file === "public-config.js" ? configPreview : await readFile(new URL(file, projectRoot))
  })));
  // Only create a fresh destination. Previous deliveries remain available.
  await mkdir(target);
  for (const {file, content} of files) {
    const output = resolve(target, file);
    await mkdir(dirname(output), {recursive:true});
    await writeFile(output, content, {flag:"wx"});
  }
  return {target, files:allowed};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [destination, mode, ...extra] = process.argv.slice(2);
    if (extra.length || (mode && mode !== "--windows")) throw new Error("Usage: node build-preview.mjs <new-directory> [--windows]");
    const {target, files} = await buildStagingPreview(destination, {windows:mode === "--windows"});
    console.log(`Prepared ${files.length} public files in ${target}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

