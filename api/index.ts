import { invokeExpressApp } from "./_bridge.js";

export default async function handler(req: any, res: any) {
  try {
    // Restore original /api/* path when Vercel rewrites /api/(.*) -> /api/index?__path=$1
    try {
      const parsed = new URL(req.url || "/", "http://localhost");
      const rewrittenPath = parsed.searchParams.get("__path");
      if (rewrittenPath !== null) {
        parsed.searchParams.delete("__path");
        const remainingSearch = parsed.searchParams.toString();
        const normalizedPath = rewrittenPath.replace(/^\/+/, "");
        req.url = `/api/${normalizedPath}${remainingSearch ? `?${remainingSearch}` : ""}`;
      } else if (
        !req.url ||
        req.url === "/" ||
        req.url === "/api" ||
        req.url === "/api/index" ||
        req.url.startsWith("/api/index?")
      ) {
        const originalHeader =
          req.headers?.["x-vercel-original-url"] ||
          req.headers?.["x-forwarded-uri"] ||
          req.headers?.["x-invoke-path"];
        if (
          typeof originalHeader === "string" &&
          originalHeader.startsWith("/api/") &&
          !originalHeader.startsWith("/api/index")
        ) {
          req.url = originalHeader;
        }
      }
    } catch {
      // Keep existing req.url if URL parsing fails
    }

    return await invokeExpressApp(req, res);
  } catch (err: any) {
    console.error("[api/index] Invocation error:", err?.message || err);
    if (res && !res.headersSent) {
      res.status(500).json({ error: err?.message || "Internal server error" });
    }
  }
}
