import { invokeExpressApp } from "./_bridge.js";

export default async function handler(req: any, res: any) {
  try {
    if (
      !req.url ||
      req.url === "/" ||
      req.url === "/api" ||
      req.url.startsWith("/api/enrich-contacts") ||
      req.url.startsWith("/enrich-contacts")
    ) {
      req.url = "/api/enrich-contacts";
    }

    return await invokeExpressApp(req, res);
  } catch (err: any) {
    console.error("[api/enrich-contacts] Invocation error:", err?.message || err);
    if (res && !res.headersSent) {
      res.status(500).json({ error: err?.message || "Internal server error" });
    }
  }
}
