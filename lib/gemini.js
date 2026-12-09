// Minimal Gemini API client (fetch, streaming). Same shape as streamText() in
// lib/anthropic.js so api/agent.js can swap providers per seat.
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export async function streamGemini({ apiKey, model, system, prompt, maxTokens = 4000, onText }) {
  const res = await fetch(`${BASE}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: maxTokens },
    }),
  });
  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      detail = j?.error?.message || JSON.stringify(j);
    } catch {
      detail = await res.text().catch(() => '');
    }
    throw new Error(`Gemini API error ${res.status}: ${detail}`);
  }

  const usage = { input_tokens: 0, output_tokens: 0 };
  const decoder = new TextDecoder();
  let buffer = '';
  let gotText = false;

  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
    let idx;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const rawEvent = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const dataLine = rawEvent.split('\n').find((l) => l.startsWith('data:'));
      if (!dataLine) continue;
      let evt;
      try {
        evt = JSON.parse(dataLine.slice(5).trim());
      } catch {
        continue;
      }
      if (evt.error) throw new Error(`Gemini stream error: ${evt.error.message || 'unknown'}`);
      for (const part of evt.candidates?.[0]?.content?.parts || []) {
        if (part.text && !part.thought) {
          gotText = true;
          onText(part.text);
        }
      }
      const u = evt.usageMetadata;
      if (u) {
        usage.input_tokens = u.promptTokenCount || usage.input_tokens;
        usage.output_tokens = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
      }
    }
  }
  if (!gotText) throw new Error('Gemini returned no text (possibly blocked or out of tokens).');
  return { usage };
}
