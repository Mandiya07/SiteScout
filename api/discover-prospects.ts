import { invokeExpressApp } from "./_bridge.js";

export default async function handler(req: any, res: any) {
  try {
    // Ensure req.url matches the discover-prospects route inside the Express router
    if (!req.url || req.url === "/" || req.url === "/api" || req.url.startsWith("/api/discover-prospects") || req.url.startsWith("/discover-prospects")) {
      req.url = "/api/discover-prospects";
    }
    return await invokeExpressApp(req, res);
  } catch (err: any) {
    console.error("[api/discover-prospects] Invocation error:", err?.message || err);
    if (res && !res.headersSent) {
      res.status(500).json({ error: err?.message || "Internal server error" });
    }
  }
}
