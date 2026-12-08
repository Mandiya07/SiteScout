import fs from "fs";
import path from "path";
import { createRequire } from "module";

let cachedInvoke: ((req: any, res: any) => Promise<void>) | null = null;

export async function invokeExpressApp(req: any, res: any): Promise<void> {
  if (!cachedInvoke) {
    if (process.env.VERCEL) {
      const candidates = [
        path.resolve(process.cwd(), "api/_server.cjs"),
        path.resolve(process.cwd(), "_server.cjs"),
        path.resolve(process.cwd(), "dist/server.cjs")
      ];
      if (typeof __dirname === "string") {
        candidates.unshift(path.resolve(__dirname, "_server.cjs"));
      }
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          try {
            const reqFn = createRequire(candidate);
            const loaded = reqFn(candidate);
            if (typeof loaded?.invokeExpressApp === "function") {
              cachedInvoke = loaded.invokeExpressApp;
              break;
            }
          } catch (loadErr: any) {
            console.warn(`[api/_bridge] Failed to load prebuilt bundle '${candidate}':`, loadErr?.message || loadErr);
          }
        }
      }
    }

    if (!cachedInvoke) {
      const devEntry = ["..", "server"].join("/");
      const serverMod = await import(/* @vite-ignore */ devEntry);
      cachedInvoke = serverMod.invokeExpressApp;
    }
  }

  return cachedInvoke!(req, res);
}
