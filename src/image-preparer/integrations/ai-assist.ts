/**
 * AI Assist — optional, online-only mask suggestion.
 *
 * Sends the uploaded image to the configured vision provider and asks for
 * conservative background/tolerance/feather suggestions. This feature requires
 * internet access and a user-supplied API key; it is entirely optional and the
 * core editor never depends on it.
 *
 * Providers supported: Anthropic (Claude), Google Gemini, and any
 * OpenAI-compatible endpoint (OpenAI, OpenRouter, …).
 */

import type { AppSettings, AiProviderId } from "../settings/settings";
import { AI_PROVIDER_DEFAULTS } from "../settings/settings";
import { MAX_FEATHER_RADIUS } from "../image-processing/background-mask";
import { httpFetch } from "../utils/environment";

export type AiSuggestion = {
  background: string;
  tolerance: number;
  feather: number;
  note: string;
};

export class AiAssistError extends Error {}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === "string") {
        const comma = result.indexOf(",");
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      } else {
        reject(new AiAssistError("Could not read image data."));
      }
    };
    reader.onerror = () => reject(new AiAssistError("Could not read image data."));
    reader.readAsDataURL(file);
  });
}

function parseSuggestions(raw: string): AiSuggestion {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new AiAssistError("AI did not return JSON suggestions.");
  const parsed = JSON.parse(match[0]) as Record<string, unknown>;
  const background =
    typeof parsed.background === "string" && /^#[0-9a-f]{6}$/i.test(parsed.background)
      ? parsed.background
      : "#ffffff";
  return {
    background,
    tolerance: Math.max(1, Math.min(160, Number(parsed.tolerance) || 28)),
    feather: Math.max(0, Math.min(MAX_FEATHER_RADIUS, Number(parsed.feather) || 2)),
    note:
      typeof parsed.note === "string"
        ? parsed.note.slice(0, 300)
        : "AI analysed the background and edge contrast.",
  };
}

function extractText(payload: unknown, provider: AiProviderId): string {
  if (provider === "anthropic") {
    const content = (payload as { content?: Array<{ type?: string; text?: string }> })?.content ?? [];
    return content
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("");
  }
  if (provider === "gemini") {
    const candidates = (payload as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    })?.candidates ?? [];
    return candidates
      .flatMap((candidate) => candidate.content?.parts ?? [])
      .map((part) => part.text ?? "")
      .join("");
  }
  // OpenAI-compatible
  const choices = (payload as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  })?.choices ?? [];
  const content = choices[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => part.text ?? "").join("");
  return "";
}

async function callAnthropic(
  baseUrl: string,
  apiKey: string,
  model: string,
  input: { system: string; prompt: string; imageBase64: string; mimeType: string; maxTokens: number },
): Promise<string> {
  const response = await httpFetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
      "x-api-key": apiKey,
    },
    body: JSON.stringify({
      model,
      max_tokens: input.maxTokens,
      system: input.system,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: input.mimeType, data: input.imageBase64 },
            },
            { type: "text", text: input.prompt },
          ],
        },
      ],
    }),
  });
  if (!response.ok) throw new AiAssistError(`Anthropic vision: ${await response.text()}`);
  return extractText(await response.json(), "anthropic");
}

async function callGemini(
  baseUrl: string,
  apiKey: string,
  model: string,
  input: { system: string; prompt: string; imageBase64: string; mimeType: string; maxTokens: number },
): Promise<string> {
  const url = `${baseUrl}/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await httpFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType: input.mimeType, data: input.imageBase64 } }, { text: input.prompt }],
        },
      ],
      generationConfig: { maxOutputTokens: input.maxTokens },
      systemInstruction: { parts: [{ text: input.system }] },
    }),
  });
  if (!response.ok) throw new AiAssistError(`Gemini vision: ${await response.text()}`);
  return extractText(await response.json(), "gemini");
}

async function callOpenAiCompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  input: { system: string; prompt: string; imageBase64: string; mimeType: string; maxTokens: number; providerLabel: string },
): Promise<string> {
  const response = await httpFetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      max_tokens: input.maxTokens,
      messages: [
        { role: "system", content: input.system },
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: { url: `data:${input.mimeType};base64,${input.imageBase64}` },
            },
            { type: "text", text: input.prompt },
          ],
        },
      ],
    }),
  });
  if (!response.ok) throw new AiAssistError(`${input.providerLabel} vision: ${await response.text()}`);
  return extractText(await response.json(), "openai");
}

export async function analyzeBackgroundWithAi(
  file: File,
  settings: AppSettings,
): Promise<AiSuggestion> {
  if (!settings.aiEnabled) {
    throw new AiAssistError("AI assistance is disabled. Enable it in Settings.");
  }
  if (!settings.aiApiKey.trim()) {
    throw new AiAssistError("No AI API key is saved. Add one in Settings.");
  }
  if (!settings.aiModel.trim()) {
    throw new AiAssistError("No AI model is configured. Add one in Settings.");
  }
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new AiAssistError("Unsupported image type.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new AiAssistError("Image exceeds the 10 MB AI limit.");
  }

  const provider = settings.aiProvider;
  const defaults = AI_PROVIDER_DEFAULTS[provider];
  const base64 = await fileToBase64(file);

  const prompt =
    "Inspect the outer background and thin object edges. Return exactly one JSON object with: " +
    `background (six-digit hex), tolerance (1-160 RGB distance), feather (0-${MAX_FEATHER_RADIUS} pixel edge-softening radius), note (brief). ` +
    "Choose conservative values that preserve thin metal brackets and dark outlines. Do not include markdown.";
  const system = "You analyse product photos for deterministic background removal. Return JSON only.";
  const input = {
    system,
    prompt,
    imageBase64: base64,
    mimeType: file.type,
    maxTokens: 350,
    providerLabel: provider,
  };

  let raw: string;
  try {
    if (provider === "anthropic") {
      raw = await callAnthropic(defaults.baseUrl, settings.aiApiKey, settings.aiModel, input);
    } else if (provider === "gemini") {
      raw = await callGemini(defaults.baseUrl, settings.aiApiKey, settings.aiModel, input);
    } else {
      raw = await callOpenAiCompatible(defaults.baseUrl, settings.aiApiKey, settings.aiModel, input);
    }
  } catch (error) {
    if (error instanceof AiAssistError) throw error;
    throw new AiAssistError(error instanceof Error ? error.message : "AI analysis failed.");
  }

  if (!raw.trim()) {
    throw new AiAssistError("AI returned an empty response.");
  }
  try {
    return parseSuggestions(raw);
  } catch (error) {
    if (error instanceof AiAssistError) throw error;
    throw new AiAssistError("AI returned an unreadable response.");
  }
}
