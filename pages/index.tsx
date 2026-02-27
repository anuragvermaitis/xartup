import Head from 'next/head';
import { FormEvent, useMemo, useState } from 'react';

type Provider = 'openai' | 'gemini' | 'mock';

interface EnrichmentResult {
  summary: string;
  what_they_do: string[];
  keywords: string[];
  signals: string[];
  sources: string[];
}

interface ApiSuccess {
  data: EnrichmentResult;
  cached: boolean;
  timestamp: string;
}

export default function Home() {
  const [url, setUrl] = useState('https://example.com');
  const [provider, setProvider] = useState<Provider>('mock');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ApiSuccess | null>(null);

  const endpoint = useMemo(() => {
    const params = new URLSearchParams({ url, provider });
    return `/api/enrich?${params.toString()}`;
  }, [url, provider]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch(endpoint);
      const json = await response.json();

      if (!response.ok) {
        setError(json?.error || 'Request failed');
        return;
      }

      setResult(json as ApiSuccess);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown network error';
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Head>
        <title>Xartup Enrichment API</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>

      <main className="page">
        <section className="panel">
          <h1>Xartup Enrichment API</h1>
          <p className="subtitle">Test website enrichment with OpenAI, Gemini, or free mock mode.</p>

          <form onSubmit={onSubmit} className="form">
            <label htmlFor="url">Website URL</label>
            <input
              id="url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              required
            />

            <label htmlFor="provider">Provider</label>
            <select id="provider" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              <option value="openai">OpenAI</option>
              <option value="gemini">Gemini</option>
              <option value="mock">Mock (free)</option>
            </select>

            <button type="submit" disabled={loading}>
              {loading ? 'Enriching...' : 'Run Enrichment'}
            </button>
          </form>

          <p className="hint">
            Endpoint: <code>{endpoint}</code>
          </p>

          {error ? <div className="error">Error: {error}</div> : null}

          {result ? (
            <section className="result">
              <div className="meta">
                <span>Status: success</span>
                <span>Cached: {String(result.cached)}</span>
                <span>At: {new Date(result.timestamp).toLocaleString()}</span>
              </div>

              <h2>Summary</h2>
              <p>{result.data.summary}</p>

              <h2>What They Do</h2>
              <ul>{result.data.what_they_do.map((item) => <li key={item}>{item}</li>)}</ul>

              <h2>Keywords</h2>
              <div className="chips">{result.data.keywords.map((k) => <span key={k}>{k}</span>)}</div>

              <h2>Signals</h2>
              <ul>{result.data.signals.map((item) => <li key={item}>{item}</li>)}</ul>

              <h2>Sources</h2>
              <ul>
                {result.data.sources.map((source) => (
                  <li key={source}>
                    <a href={source} target="_blank" rel="noreferrer">
                      {source}
                    </a>
                  </li>
                ))}
              </ul>

              <h2>Raw JSON</h2>
              <pre>{JSON.stringify(result, null, 2)}</pre>
            </section>
          ) : null}
        </section>
      </main>

      <style jsx>{`
        .page {
          min-height: 100vh;
          padding: 24px;
          background: radial-gradient(circle at 20% 0%, #f5f8ff 0%, #edf2ff 38%, #e8eef8 100%);
          font-family: 'Trebuchet MS', 'Segoe UI', sans-serif;
          color: #1a2536;
        }

        .panel {
          max-width: 900px;
          margin: 0 auto;
          background: rgba(255, 255, 255, 0.88);
          backdrop-filter: blur(6px);
          border: 1px solid #cfd9ea;
          border-radius: 16px;
          padding: 24px;
          box-shadow: 0 10px 30px rgba(24, 45, 84, 0.08);
        }

        h1 {
          margin: 0;
          font-size: clamp(1.8rem, 3vw, 2.5rem);
          letter-spacing: 0.02em;
        }

        .subtitle {
          margin-top: 8px;
          color: #445572;
        }

        .form {
          margin-top: 20px;
          display: grid;
          gap: 8px;
        }

        label {
          font-weight: 700;
        }

        input,
        select,
        button {
          padding: 12px;
          border-radius: 10px;
          border: 1px solid #b8c8e2;
          font-size: 1rem;
        }

        button {
          margin-top: 8px;
          background: linear-gradient(90deg, #134da0, #1976d2);
          color: #fff;
          border: none;
          font-weight: 700;
          cursor: pointer;
        }

        button:disabled {
          opacity: 0.7;
          cursor: not-allowed;
        }

        .hint {
          margin-top: 14px;
          color: #4b5e7a;
          word-break: break-all;
        }

        .error {
          margin-top: 12px;
          background: #ffe8e8;
          border: 1px solid #f7b3b3;
          color: #7f1d1d;
          border-radius: 10px;
          padding: 10px;
          font-weight: 600;
        }

        .result {
          margin-top: 18px;
          border-top: 1px solid #dde5f2;
          padding-top: 16px;
        }

        .meta {
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
          font-size: 0.92rem;
          color: #506079;
        }

        ul {
          margin-top: 8px;
          padding-left: 18px;
        }

        .chips {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }

        .chips span {
          padding: 6px 10px;
          border-radius: 999px;
          background: #dce7fa;
          border: 1px solid #b9cdef;
          font-size: 0.9rem;
        }

        pre {
          overflow: auto;
          background: #0f172a;
          color: #e2ebff;
          padding: 12px;
          border-radius: 10px;
          font-size: 0.85rem;
        }

        @media (max-width: 700px) {
          .page {
            padding: 12px;
          }

          .panel {
            padding: 16px;
          }
        }
      `}</style>
    </>
  );
}
