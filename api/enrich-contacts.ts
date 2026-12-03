import { invokeExpressApp } from "../server";

export default function handler(req: any, res: any) {
  if (
    !req.url ||
    req.url === "/" ||
    req.url === "/api" ||
    req.url.startsWith("/api/enrich-contacts") ||
    req.url.startsWith("/enrich-contacts")
  ) {
    req.url = "/api/enrich-contacts";
  }

  return invokeExpressApp(req, res);
}
