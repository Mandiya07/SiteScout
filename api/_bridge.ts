import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

let cachedInvoke: ((req: any, res: any) => Promise<void>) | null = null;

export async function invokeExpressApp(req: any, res: any): Promise<void> {
  if (!cachedInvoke) {
    const loadErrors: string[] = [];

    if (process.env.VERCEL) {
      const candidates: string[] = [];
      try {
        // Explicit static URL helps @vercel/nft trace api/_server.cjs directly in ESM builds
        const besideModule = fileURLToPath(new URL("./_server.cjs", import.meta.url));
        candidates.push(besideModule);
      } catch {
        // Ignore if import.meta.url is unavailable in a CJS test context
      }
      if (typeof __dirname === "string") {
        candidates.push(path.resolve(__dirname, "_server.cjs"));
      }
      candidates.push(
        path.resolve(process.cwd(), "api/_server.cjs"),
        path.resolve(process.cwd(), "_server.cjs"),
        path.resolve(process.cwd(), "dist/server.cjs")
      );

      const uniqueCandidates = Array.from(new Set(candidates));
      for (const candidate of uniqueCandidates) {
        if (!fs.existsSync(candidate)) {
          loadErrors.push(`${candidate}: missing`);
          continue;
        }
        try {
          const reqFn = createRequire(candidate);
          const loaded = reqFn(candidate);
          const invokeFn = loaded?.invokeExpressApp || loaded?.default?.invokeExpressApp;
          if (typeof invokeFn === "function") {
            cachedInvoke = invokeFn;
            break;
          }
          loadErrors.push(`${candidate}: missing invokeExpressApp export`);
        } catch (loadErr: any) {
          const msg = loadErr?.message || String(loadErr);
          loadErrors.push(`${candidate}: ${msg}`);
          console.warn(`[api/_bridge] Failed to load prebuilt bundle '${candidate}':`, msg);
        }
      }

      if (!cachedInvoke) {
        throw new Error(
          `Vercel server bundle unavailable (cwd=${process.cwd()}, details=${loadErrors.join(" | ")})`
        );
      }
    } else {
      const devEntry = ["..", "server.ts"].join("/");
      const serverMod = await import(/* @vite-ignore */ devEntry);
      cachedInvoke = serverMod.invokeExpressApp;
    }
  }

  return cachedInvoke!(req, res);
}
