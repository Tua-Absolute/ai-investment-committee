// Minimal Claude Messages API client using built-in fetch (no SDK needed,
// so the project has zero npm dependencies and deploys to Vercel as-is).

const API_URL = 'https://api.anthropic.com/v1/messages';
const VERSION = '2023-06-01';

function headers(apiKey) {
  return {
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': VERSION,
  };
}

async function apiError(res) {
  let detail = '';
  try {
    const j = await res.json();
    detail = j?.error?.message || JSON.stringify(j);
  } catch {
    detail = await res.text().catch(() => '');
  }
  return new Error(`Claude API error ${res.status}: ${detail}`);
}

/**
 * Stream a text response. Calls onText(chunk) for each piece of text.
 * Resolves with { usage: { input_tokens, output_tokens } }.
 */
export async function streamText({ apiKey, model, system, prompt, maxTokens = 900, onText }) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system,
      stream: true,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw await apiError(res);

  const usage = { input_tokens: 0, output_tokens: 0 };
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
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
      if (evt.type === 'message_start') {
        usage.input_tokens = evt.message?.usage?.input_tokens || 0;
      } else if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta') {
        onText(evt.delta.text);
      } else if (evt.type === 'message_delta' && evt.usage) {
        usage.output_tokens = evt.usage.output_tokens || usage.output_tokens;
      } else if (evt.type === 'error') {
        throw new Error(`Claude stream error: ${evt.error?.message || 'unknown'}`);
      }
    }
  }
  return { usage };
}

/**
 * Force Claude to answer by calling one tool; returns { input, usage }.
 * Used for the Portfolio Manager so the decision comes back as structured JSON.
 */
export async function callTool({ apiKey, model, system, prompt, tool, maxTokens = 4000 }) {
  // Some models don't accept a forced tool_choice, so we use "auto", instruct the
  // model to call the tool, and nudge it once more if it answers in text instead.
  const messages = [{ role: 'user', content: prompt }];
  const usage = { input_tokens: 0, output_tokens: 0 };

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify({ model, max_tokens: maxTokens, system, tools: [tool], tool_choice: { type: 'auto' }, messages }),
    });
    if (!res.ok) throw await apiError(res);
    const msg = await res.json();
    usage.input_tokens += msg.usage?.input_tokens || 0;
    usage.output_tokens += msg.usage?.output_tokens || 0;

    const block = (msg.content || []).find((b) => b.type === 'tool_use' && b.name === tool.name);
    if (block) return { input: block.input, usage };

    messages.push({ role: 'assistant', content: msg.content });
    messages.push({ role: 'user', content: `Please record the decision now by calling the ${tool.name} tool.` });
  }
  throw new Error('The Portfolio Manager did not return a decision. Try again.');
}
