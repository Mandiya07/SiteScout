import { authedFetch } from "./firebase";
import { generateWhatsappLink, normalizePhoneNumber } from "./formatters";

export interface SendDemoPayload {
  siteId?: string;
  businessId?: string;
  businessName: string;
  previewUrl: string;
  channel: "email" | "whatsapp" | "sms";
  recipientEmail?: string;
  recipientPhone?: string;
  address?: string;
  subject: string;
  message: string;
}

export interface SendDemoResult {
  success: boolean;
  dispatchId: string;
  channel: "email" | "whatsapp" | "sms";
  recipient: string;
  deliveryMode: "direct_email" | "webhook" | "client_handoff";
  provider: string;
  protocolUrl?: string;
  sentAt: string;
  message: string;
}

export function buildLocalProtocolUrl(payload: SendDemoPayload): {
  protocolUrl: string;
  recipient: string;
} {
  const cleanEmail = (payload.recipientEmail || "").replace(/[\r\n]/g, "").trim();
  const cleanPhone = (payload.recipientPhone || "").replace(/[\r\n]/g, "").trim();
  const e164 = normalizePhoneNumber(cleanPhone, payload.address || "");

  if (payload.channel === "email") {
    return {
      recipient: cleanEmail,
      protocolUrl: `mailto:${cleanEmail}?subject=${encodeURIComponent(payload.subject)}&body=${encodeURIComponent(payload.message)}`
    };
  }
  if (payload.channel === "whatsapp") {
    return {
      recipient: e164 ? `+${e164}` : cleanPhone,
      protocolUrl: generateWhatsappLink(cleanPhone, payload.message, payload.address || "")
    };
  }
  return {
    recipient: e164 ? `+${e164}` : cleanPhone,
    protocolUrl: `sms:+${e164}?body=${encodeURIComponent(payload.message)}`
  };
}

export function triggerProtocolHandoff(url: string | undefined, channel: "email" | "whatsapp" | "sms"): void {
  if (!url || typeof document === "undefined") return;
  if (
    url.startsWith("mailto:") ||
    url.startsWith("sms:") ||
    url.startsWith("https://wa.me/")
  ) {
    const a = document.createElement("a");
    a.href = url;
    if (channel === "whatsapp") {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}

export async function dispatchDemoWebsite(
  endpoint: string,
  payload: SendDemoPayload & { isDemo?: boolean; dataType?: string; recordClassification?: string }
): Promise<SendDemoResult> {
  if (
    payload.isDemo === true ||
    payload.dataType === "demo" ||
    payload.recordClassification === "SIMULATED" ||
    (typeof payload.businessId === "string" && (payload.businessId.startsWith("demo-") || payload.businessId.startsWith("demo_")))
  ) {
    throw new Error("SIMULATED — NOT A REAL BUSINESS: Demo or synthetic records cannot trigger real outreach dispatch.");
  }

  const { protocolUrl, recipient } = buildLocalProtocolUrl(payload);
  const appLabel =
    payload.channel === "email"
      ? "email"
      : payload.channel === "whatsapp"
        ? "WhatsApp"
        : "SMS";

  const makeFallbackResult = (reason: string): SendDemoResult => {
    console.warn("[SendDemoWebsite] Using direct client handoff fallback:", reason);
    return {
      success: true,
      dispatchId: `disp_local_${Date.now()}`,
      channel: payload.channel,
      recipient,
      deliveryMode: "client_handoff",
      provider: "device_app",
      protocolUrl,
      sentAt: new Date().toISOString(),
      message: `Demo dispatch prepared for ${recipient}. Complete delivery in your ${appLabel} app.`
    };
  };

  try {
    const res = await authedFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    const rawText = await res.text().catch(() => "");
    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = {};
    }

    if (res.ok && data && typeof data === "object" && data.success) {
      return {
        ...data,
        recipient: data.recipient || recipient,
        protocolUrl: data.protocolUrl || protocolUrl
      };
    }

    // Preserve explicit validation, auth, or rate-limit errors from JSON API responses
    if (
      [400, 401, 403, 429].includes(res.status) &&
      data &&
      typeof data.error === "string" &&
      data.error.trim().length > 0
    ) {
      throw new Error(data.error);
    }

    return makeFallbackResult(
      `HTTP ${res.status}${data?.error ? `: ${data.error}` : rawText ? `: ${rawText.slice(0, 140)}` : ""}`
    );
  } catch (err: any) {
    // Re-throw explicit API validation/auth errors
    if (
      err?.message &&
      (err.message.includes("valid recipient") ||
        err.message.includes("Authentication required") ||
        err.message.includes("Unauthorized") ||
        err.message.includes("Rate limit"))
    ) {
      throw err;
    }
    return makeFallbackResult(err?.message || "Network or offline error");
  }
}
