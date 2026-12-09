// Minimal OpenAI client (fetch, streaming Chat Completions). Same shape as
// streamGemini() / streamText() so api/agent.js can swap providers per seat.
const URL_ = 'https://api.openai.com/v1/chat/completions';

export async function streamOpenAI({ apiKey, model, system, prompt, maxTokens = 4000, onText }) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      stream: true,
      stream_options: { include_usage: true },
      // reasoning models count hidden thinking against this budget, so leave headroom
      max_completion_tokens: maxTokens,
      messages: [
        { role: 'developer', content: system },
        { role: 'user', content: prompt },
      ],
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
    throw new Error(`OpenAI API error ${res.status}: ${detail}`);
  }

  const usage = { input_tokens: 0, output_tokens: 0 };
  const decoder = new TextDecoder();
  let buffer = '';
  let gotText = false;
  let finish = null;

  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      let evt;
      try {
        evt = JSON.parse(payload);
      } catch {
        continue;
      }
      if (evt.error) throw new Error(`OpenAI stream error: ${evt.error.message || 'unknown'}`);
      const choice = evt.choices?.[0];
      const text = choice?.delta?.content;
      if (text) {
        gotText = true;
        onText(text);
      }
      if (choice?.finish_reason) finish = choice.finish_reason;
      if (evt.usage) {
        usage.input_tokens = evt.usage.prompt_tokens || 0;
        usage.output_tokens = evt.usage.completion_tokens || 0;
      }
    }
  }
  if (!gotText) throw new Error(`OpenAI returned no text${finish ? ` (finish_reason: ${finish})` : ''}.`);
  return { usage };
}
