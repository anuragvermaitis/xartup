import type { NextApiRequest, NextApiResponse } from 'next';
import OpenAI from 'openai';
import { chromium } from 'playwright';
import { lookup } from 'node:dns/promises';

interface EnrichmentResult {
  summary: string;
  what_they_do: string[];
  keywords: string[];
  signals: string[];
  sources: string[];
}

type SuccessResponse = {
  data: EnrichmentResult;
  cached: boolean;
  timestamp: string;
};

type ErrorResponse = {
  error: string;
  details?: string;
};

type CacheEntry = {
  value: EnrichmentResult;
  timestamp: number;
};

type LlmProvider = 'openai' | 'gemini' | 'mock';

const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_TEXT_CHARS = 25000;

const cache = new Map<string, CacheEntry>();

const privateIpv4Patterns: RegExp[] = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^0\./,
];

const localhostNames = new Set(['localhost', 'ip6-localhost', 'ip6-loopback']);
const stopWords = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'our', 'are', 'was', 'were',
  'will', 'have', 'has', 'had', 'into', 'about', 'http', 'https', 'www', 'com', 'org', 'net', 'home',
  'more', 'less', 'than', 'into', 'onto', 'over', 'under', 'their', 'they', 'them', 'its', 'it', 'not',
  'can', 'all', 'any', 'out', 'get', 'use', 'using', 'used', 'how', 'why', 'who', 'what', 'when', 'where',
  'new', 'best', 'help', 'learn', 'start', 'contact', 'terms', 'privacy', 'cookie',
]);

function isValidHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();

  if (localhostNames.has(lower) || lower.endsWith('.local')) {
    return true;
  }

  if (privateIpv4Patterns.some((pattern) => pattern.test(lower))) {
    return true;
  }

  if (lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }

  return false;
}

function isPrivateIpAddress(ip: string): boolean {
  const lower = ip.toLowerCase();

  if (privateIpv4Patterns.some((pattern) => pattern.test(lower))) {
    return true;
  }

  if (lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }

  return false;
}

async function resolvesToPrivateIp(hostname: string): Promise<boolean> {
  try {
    const records = await lookup(hostname, { all: true, verbatim: true });
    return records.some((record) => isPrivateIpAddress(record.address));
  } catch {
    return false;
  }
}

function normalizeUrlForCache(url: URL): string {
  const normalized = new URL(url.toString());
  normalized.hash = '';
  if ((normalized.protocol === 'https:' && normalized.port === '443') || (normalized.protocol === 'http:' && normalized.port === '80')) {
    normalized.port = '';
  }
  return normalized.toString();
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function validateEnrichmentResult(value: unknown): value is EnrichmentResult {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const v = value as Record<string, unknown>;

  return (
    typeof v.summary === 'string' &&
    isStringArray(v.what_they_do) &&
    isStringArray(v.keywords) &&
    isStringArray(v.signals) &&
    isStringArray(v.sources)
  );
}

function buildPrompt(siteUrl: string, siteText: string): string {
  return [
    'You extract structured company profile data from website text.',
    'Return ONLY valid JSON. Do not wrap in markdown, code fences, or extra text.',
    'JSON must exactly match this TypeScript interface keys and value types:',
    '{',
    '  "summary": string,',
    '  "what_they_do": string[],',
    '  "keywords": string[],',
    '  "signals": string[],',
    '  "sources": string[]',
    '}',
    'Rules:',
    '- summary: 1-2 sentences describing what the company does.',
    '- what_they_do: concise activity/product bullets.',
    '- keywords: important topic terms.',
    '- signals: notable observed signals, such as careers/blog/contact/pricing/docs pages or hiring language if present.',
    `- sources: include at least this URL: ${siteUrl}`,
    '- If uncertain, use conservative wording and avoid fabrications.',
    '',
    'Website text begins below:',
    siteText,
  ].join('\n');
}

async function scrapeVisibleText(targetUrl: string): Promise<string> {
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (compatible; EnrichmentBot/1.0; +https://example.com/bot)',
    });
    const page = await context.newPage();

    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    });

    await page.waitForTimeout(1200);

    const text = await page.evaluate(() => {
      const blocked = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'CANVAS', 'META', 'LINK']);

      const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
      const chunks: string[] = [];

      let node = walker.nextNode();
      while (node) {
        const parent = node.parentElement;
        if (parent && !blocked.has(parent.tagName)) {
          const style = window.getComputedStyle(parent);
          const hidden =
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            Number(style.opacity) === 0 ||
            parent.hasAttribute('hidden') ||
            parent.getAttribute('aria-hidden') === 'true';

          if (!hidden) {
            const cleaned = (node.textContent || '').replace(/\s+/g, ' ').trim();
            if (cleaned) {
              chunks.push(cleaned);
            }
          }
        }
        node = walker.nextNode();
      }

      return chunks.join('\n');
    });

    await context.close();
    return text.slice(0, MAX_TEXT_CHARS);
  } finally {
    await browser.close();
  }
}

function getSingleQueryParam(value: string | string[] | undefined): string | null {
  if (!value) {
    return null;
  }
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }
  return value;
}

function resolveProvider(rawProvider: string | null): LlmProvider | null {
  const provider = (rawProvider ?? process.env.LLM_PROVIDER ?? 'openai').toLowerCase().trim();
  if (provider === 'openai' || provider === 'gemini' || provider === 'mock') {
    return provider;
  }
  return null;
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('```')) {
    return trimmed;
  }
  return trimmed.replace(/^```[a-zA-Z]*\s*/, '').replace(/```$/, '').trim();
}

async function callOpenAI(prompt: string): Promise<string> {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('Server misconfiguration: OPENAI_API_KEY is not set.');
  }

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const model = process.env.OPENAI_MODEL || 'gpt-4o';
  const response = await openai.responses.create({
    model,
    input: prompt,
    temperature: 0.2,
  });

  const modelText = response.output_text?.trim();
  if (!modelText) {
    throw new Error('OpenAI returned an empty response.');
  }
  return stripCodeFences(modelText);
}

async function callGemini(prompt: string): Promise<string> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Server misconfiguration: GEMINI_API_KEY is not set.');
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Gemini API error (${response.status}): ${errorBody.slice(0, 500)}`);
  }

  const json = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const modelText = json.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
  if (!modelText) {
    throw new Error('Gemini returned an empty response.');
  }

  return stripCodeFences(modelText);
}

function deriveKeywords(siteText: string): string[] {
  const counts = new Map<string, number>();
  const tokens = siteText
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 4 && !stopWords.has(token));

  for (const token of tokens) {
    counts.set(token, (counts.get(token) || 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([word]) => word);
}

function buildMockEnrichment(siteUrl: string, siteText: string): EnrichmentResult {
  const normalized = siteText.replace(/\s+/g, ' ').trim();
  const summarySeed = normalized.split(/(?<=[.!?])\s+/).find((s) => s.length > 40) || normalized.slice(0, 180);
  const summary = summarySeed ? `${summarySeed.slice(0, 220).trim()}` : 'Company information extracted from the provided website.';

  const candidates = siteText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= 20 && line.length <= 120);

  const whatTheyDo = [...new Set(candidates)].slice(0, 5);
  const keywords = deriveKeywords(siteText);
  const lowered = siteText.toLowerCase();
  const signals: string[] = [];

  if (/\bcareers?\b|\bjoin our team\b|\bwe are hiring\b/.test(lowered)) signals.push('Has careers or hiring signal');
  if (/\bblog\b|\bnews\b|\barticles?\b/.test(lowered)) signals.push('Has blog or news signal');
  if (/\bpricing\b|\bplans?\b/.test(lowered)) signals.push('Has pricing signal');
  if (/\bdocs?\b|\bdocumentation\b|\bapi\b/.test(lowered)) signals.push('Has docs or API signal');
  if (/\bcontact\b|\bemail\b|\bbook demo\b/.test(lowered)) signals.push('Has contact or sales signal');
  if (signals.length === 0) signals.push('General company website signal');

  return {
    summary,
    what_they_do: whatTheyDo.length > 0 ? whatTheyDo : ['Information available on website content'],
    keywords: keywords.length > 0 ? keywords : ['company', 'website'],
    signals,
    sources: [siteUrl],
  };
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<SuccessResponse | ErrorResponse>
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed. Use GET.' });
    return;
  }

  const rawUrl = getSingleQueryParam(req.query.url);
  if (!rawUrl) {
    res.status(400).json({ error: 'Missing required query parameter: url' });
    return;
  }

  const parsedUrl = isValidHttpUrl(rawUrl);
  if (!parsedUrl) {
    res.status(400).json({ error: 'Invalid url. Provide a valid http(s) URL.' });
    return;
  }

  if (isPrivateHost(parsedUrl.hostname)) {
    res.status(400).json({ error: 'URL host is not allowed.' });
    return;
  }

  if (await resolvesToPrivateIp(parsedUrl.hostname)) {
    res.status(400).json({ error: 'URL resolves to a private or loopback IP address.' });
    return;
  }

  const provider = resolveProvider(getSingleQueryParam(req.query.provider));
  if (!provider) {
    res.status(400).json({
      error: 'Invalid provider. Use provider=openai, provider=gemini, or provider=mock (or set LLM_PROVIDER).',
    });
    return;
  }

  const normalizedUrl = normalizeUrlForCache(parsedUrl);
  const cacheKey = `${provider}:${normalizedUrl}`;

  const existing = cache.get(cacheKey);
  if (existing && Date.now() - existing.timestamp < CACHE_TTL_MS) {
    res.status(200).json({
      data: existing.value,
      cached: true,
      timestamp: new Date(existing.timestamp).toISOString(),
    });
    return;
  }

  if (provider === 'openai' && !process.env.OPENAI_API_KEY) {
    res.status(500).json({ error: 'Server misconfiguration: OPENAI_API_KEY is not set.' });
    return;
  }
  if (provider === 'gemini' && !process.env.GEMINI_API_KEY) {
    res.status(500).json({ error: 'Server misconfiguration: GEMINI_API_KEY is not set.' });
    return;
  }

  try {
    const siteText = await scrapeVisibleText(normalizedUrl);
    if (!siteText || siteText.trim().length < 30) {
      res.status(502).json({ error: 'Unable to extract sufficient visible text from the target URL.' });
      return;
    }

    let result: EnrichmentResult;

    if (provider === 'mock') {
      result = buildMockEnrichment(normalizedUrl, siteText);
    } else {
      const prompt = buildPrompt(normalizedUrl, siteText);
      const modelText = provider === 'openai' ? await callOpenAI(prompt) : await callGemini(prompt);

      let parsed: unknown;
      try {
        parsed = JSON.parse(modelText);
      } catch {
        res.status(500).json({
          error: 'Failed to parse model output as JSON.',
          details: 'Ensure the model response is strict JSON matching EnrichmentResult schema.',
        });
        return;
      }

      if (!validateEnrichmentResult(parsed)) {
        res.status(500).json({
          error: 'Model JSON failed schema validation.',
          details: 'Expected keys: summary, what_they_do, keywords, signals, sources.',
        });
        return;
      }

      result = {
        ...parsed,
        sources: parsed.sources.length > 0 ? parsed.sources : [normalizedUrl],
      };
    }

    cache.set(cacheKey, {
      value: result,
      timestamp: Date.now(),
    });

    res.status(200).json({
      data: result,
      cached: false,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';

    if (/timeout|navigation|net::/i.test(message)) {
      res.status(502).json({ error: 'Failed to fetch target website content.', details: message });
      return;
    }

    res.status(500).json({ error: 'Enrichment failed due to an internal error.', details: message });
  }
}
