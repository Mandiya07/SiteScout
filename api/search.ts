import { invokeExpressApp } from "../server";

export default function handler(req: any, res: any) {
  // Ensure req.url matches the search route inside the Express router
  if (!req.url || req.url === "/" || req.url === "/api" || req.url.startsWith("/api/search") || req.url.startsWith("/search")) {
    req.url = "/api/search";
  }
  return invokeExpressApp(req, res);
}
