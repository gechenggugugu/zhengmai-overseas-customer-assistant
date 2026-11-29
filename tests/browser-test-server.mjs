import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const siteFiles = JSON.parse(await readFile(new URL("../site-files.json", import.meta.url), "utf8"));

createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://127.0.0.1").pathname;
    if (pathname === "/public-config.js") {
      response.writeHead(200, {"content-type":"text/javascript; charset=utf-8", "cache-control":"no-store"});
      response.end('globalThis.ZHENGMAI_CONFIG = {searchEndpoint:"/mock-search", liveSearchEnabled:true, browserTestMode:true, supabaseUrl:"https://supabase.invalid", supabasePublishableKey:"browser-test-key"};');
      return;
    }
    const mockScript = pathname === "/browser-test-mock.js";
    const relative = pathname === "/" || pathname === "/browser-test" ? "index.html" : decodeURIComponent(pathname.slice(1));
    const mime = mockScript ? "text/javascript; charset=utf-8" : Object.hasOwn(siteFiles, relative) && siteFiles[relative];
    if (!mime) throw new Error("not_found");
    let body = await readFile(resolve(root, mockScript ? "tests/browser-test-mock.js" : relative));
    if (relative === "index.html") {
      body = Buffer.from(body.toString("utf8").replace('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js" integrity="sha384-A97u3Qnt9GZHURO9YJZRe7VQgGUeFzcv6I1oIGnUTxQrCxnpQMwR0/G8F2zt9abZ" crossorigin="anonymous"></script>', '<script src="/browser-test-mock.js"></script>'));
    }
    response.writeHead(200, {"content-type":mime, "cache-control":"no-store"});
    response.end(body);
  } catch {
    response.writeHead(404, {"content-type":"text/plain; charset=utf-8"});
    response.end("Not found");
  }
}).listen(4174, "127.0.0.1", () => console.log("Browser test fixture: http://127.0.0.1:4174/browser-test"));
