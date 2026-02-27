# Xartup Enrichment API

Next.js API route at `/api/enrich` that:
- Scrapes visible website text with Playwright
- Sends text to OpenAI `gpt-4o` (default) or Gemini (toggle)
- Supports a free demo mode with `provider=mock` (no LLM API call)
- Returns structured enrichment JSON
- Caches results in-memory for 12 hours

## Setup

1. Install dependencies:

```bash
npm install
```

2. Install Playwright browser runtime:

```bash
npx playwright install chromium
```

3. Create `.env.local`:

```bash
OPENAI_API_KEY=your_openai_api_key_here
GEMINI_API_KEY=your_gemini_api_key_here
LLM_PROVIDER=openai
```

4. Start the app:

```bash
npm run dev
```

## Test

### Validation errors

```bash
curl -i "http://localhost:3000/api/enrich"
curl -i "http://localhost:3000/api/enrich?url=abc"
```

### Use OpenAI

```bash
curl -i "http://localhost:3000/api/enrich?url=https://example.com&provider=openai"
```

### Use Gemini

```bash
curl -i "http://localhost:3000/api/enrich?url=https://example.com&provider=gemini"
```

### Use free mock mode

```bash
curl -i "http://localhost:3000/api/enrich?url=https://example.com&provider=mock"
```

## Notes

- Route file: `pages/api/enrich.ts`
- Cache is in-memory and resets on restart/serverless cold start.
