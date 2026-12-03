import { invokeExpressApp } from "../server";

export default function handler(req: any, res: any) {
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

  return invokeExpressApp(req, res);
}
