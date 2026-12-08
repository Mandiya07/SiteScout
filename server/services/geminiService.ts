import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

let aiInstance: GoogleGenAI | null = null;

export function isApiKeyConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim() || process.env.VITE_GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  return !!(key && key !== "MY_GEMINI_API_KEY" && key !== "MOCK_KEY" && key !== "");
}

export function getGeminiClient(): GoogleGenAI {
  if (!aiInstance) {
    const key = process.env.GEMINI_API_KEY?.trim() || process.env.VITE_GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || "";
    const isProduction = process.env.NODE_ENV === "production";

    if (!isApiKeyConfigured()) {
      if (isProduction && !process.env.VERCEL) {
        throw new Error("GEMINI_API_KEY is not configured in production environment. Live AI provider is required.");
      }
      console.log("[Gemini Config Notice] GEMINI_API_KEY is not configured. Fallback active.");
    }

    aiInstance = new GoogleGenAI({
      apiKey: key && key !== "MY_GEMINI_API_KEY" ? key : "DEV_FALLBACK_KEY",
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return aiInstance;
}

let quotaCooldownUntil = 0;
const QUOTA_COOLDOWN_MS = 60 * 1000;

function safeErrorToString(error: unknown): string {
  if (typeof error === "string") return error;
  if (!error || typeof error !== "object") return String(error ?? "");
  const msg = typeof (error as any).message === "string" ? (error as any).message : "";
  const status = (error as any).status ?? (error as any).code ?? "";
  try {
    return `${msg} ${status} ${JSON.stringify(error, Object.getOwnPropertyNames(error))}`;
  } catch {
    try {
      return `${msg} ${status} ${String(error)}`;
    } catch {
      return msg || String(status) || "Unknown error";
    }
  }
}

export function isQuotaExceededError(error: any): boolean {
  if (!error) return false;
  if (error?.status === 429 || error?.code === 429 || error?.error?.code === 429) return true;
  const errorStr = safeErrorToString(error);
  return (
    errorStr.includes("Quota exceeded") ||
    errorStr.includes("exceeded your current quota") ||
    errorStr.includes("RESOURCE_EXHAUSTED") ||
    errorStr.includes("resource_exhausted")
  );
}

export function isGeminiQuotaCoolingDown(): boolean {
  return Date.now() < quotaCooldownUntil;
}

export function getGeminiQuotaCooldownSeconds(): number {
  return Math.max(0, Math.ceil((quotaCooldownUntil - Date.now()) / 1000));
}

export function resetGeminiQuotaCooldown(): void {
  quotaCooldownUntil = 0;
}

// Robust wrapper with exponential backoff retries, shared quota cooldown, and active backup model fallback
export async function generateContentWithRetry(params: any, maxRetries = 2, initialDelayMs = 500): Promise<any> {
  if (isGeminiQuotaCoolingDown()) {
    const waitSec = getGeminiQuotaCooldownSeconds();
    const cooldownErr: any = new Error(
      `Gemini API quota cooldown active (${waitSec}s remaining). Check your plan/billing details or wait a moment before retrying.`
    );
    cooldownErr.status = 429;
    cooldownErr.code = 429;
    throw cooldownErr;
  }

  const ai = getGeminiClient();
  let delay = initialDelayMs;
  let lastError: any = null;
  const originalModel = params.model || "gemini-4-hydrogen";
  const candidateModels = [originalModel, "gemini-4-hydrogen", "gemini-3.1-flash-lite"];
  const modelsToTry = Array.from(new Set(candidateModels));

  for (const modelName of modelsToTry) {
    delay = initialDelayMs; // reset backoff for each new model candidate
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(`[Gemini API Service] Requesting ${modelName} (Attempt ${attempt}/${maxRetries})...`);
        const response = await ai.models.generateContent({
          ...params,
          model: modelName,
        });
        quotaCooldownUntil = 0;
        return response;
      } catch (error: any) {
        lastError = error;
        const statusLabel = error?.status || error?.code || error?.error?.code || "unavailable";
        console.log(`[Gemini SDK Service Status] ${modelName} - status ${statusLabel} (attempt ${attempt}/${maxRetries})`);

        if (isQuotaExceededError(error)) {
          quotaCooldownUntil = Date.now() + QUOTA_COOLDOWN_MS;
          console.log(`[Gemini API Service] Quota/rate limit (429 RESOURCE_EXHAUSTED) on ${modelName}. Entering 60s cooldown to preserve quota.`);
          throw error;
        }

        if (error?.status === 400 || error?.status === 401 || error?.status === 403 || error?.status === 404) {
          console.log(`[Gemini API Service Early Exit] Non-transient status ${error.status} on ${modelName}. Switching to backup model.`);
          break; // Switch to next model immediately
        }

        const errorStr = safeErrorToString(error);
        const isHighDemand =
          error?.status === 503 ||
          error?.code === 503 ||
          error?.error?.code === 503 ||
          error?.error?.status === "UNAVAILABLE" ||
          errorStr.includes("503") ||
          errorStr.includes("high demand") ||
          errorStr.includes("UNAVAILABLE") ||
          errorStr.includes("overloaded");

        if (isHighDemand) {
          console.log(`[Gemini API Service Early Exit] High demand detected for ${modelName}. Switching to next backup model candidate.`);
          break;
        }

        if (attempt < maxRetries) {
          const jitter = Math.floor(Math.random() * 150);
          const actualDelay = delay + jitter;
          console.log(`[Gemini API Service] Transient issue on ${modelName}. Retrying in ${actualDelay}ms...`);
          await new Promise((resolve) => setTimeout(resolve, actualDelay));
          delay = Math.floor(delay * 1.5);
        } else if (modelsToTry.indexOf(modelName) < modelsToTry.length - 1) {
          console.log(`[Gemini API Service] Max retries reached for ${modelName}. Switching to next model fallback in 500ms...`);
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
    }
  }
  throw lastError;
}
