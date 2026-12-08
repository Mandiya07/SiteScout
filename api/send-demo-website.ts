import { invokeExpressApp } from "./_bridge.js";

export default async function handler(req: any, res: any) {
  try {
    // Ensure req.url matches the send-demo-website route inside the Express router
    if (
      !req.url ||
      req.url === "/" ||
      req.url === "/api" ||
      req.url.startsWith("/api/send-demo-website") ||
      req.url.startsWith("/send-demo-website")
    ) {
      req.url = "/api/send-demo-website";
    }

    return await invokeExpressApp(req, res);
  } catch (err: any) {
    console.error("[api/send-demo-website] Invocation error:", err?.message || err);
    if (res && !res.headersSent) {
      res.status(500).json({ error: err?.message || "Internal server error" });
    }
  }
}
