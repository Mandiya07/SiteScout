import { invokeExpressApp } from "./_bridge.js";

export default async function handler(req: any, res: any) {
  try {
    // Ensure req.url matches the search route inside the Express router
    if (!req.url || req.url === "/" || req.url === "/api" || req.url.startsWith("/api/search") || req.url.startsWith("/search")) {
      req.url = "/api/search";
    }
    return await invokeExpressApp(req, res);
  } catch (err: any) {
    console.error("[api/search] Invocation error:", err?.message || err);
    if (res && !res.headersSent) {
      res.status(500).json({ error: err?.message || "Internal server error" });
    }
  }
}
