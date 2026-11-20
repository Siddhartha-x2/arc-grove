// Local model interface: the existing Qwen3.5 9B in LM Studio on loopback.
// ARC never loads, downloads or replaces a model.
export function createModel({
  port = 1235,
  apiKey = '',
  fetchImpl = fetch,
  timeoutMs = 60000,
} = {}) {
  const base = `http://127.0.0.1:${port}`;
  const headers = () => ({
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  });
  async function status() {
    try {
      const r = await fetchImpl(`${base}/api/v1/models`, {
        headers: headers(),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (!r.ok) return { state: 'error' };
      const data = await r.json();
      const model = (data.models ?? []).find(
        (m) =>
          m?.type === 'llm' &&
          m.loaded_instances?.length &&
          /qwen3[\W_]*5[\W_]*9b/i.test(`${m.key} ${m.display_name}`),
      );
      return model
        ? { state: 'ready', id: model.loaded_instances[0].id, name: model.display_name }
        : { state: 'unloaded' };
    } catch {
      return { state: 'offline' };
    }
  }
  async function complete({ messages, schema, maxTokens = 250, signal }) {
    const s = await status();
    if (s.state !== 'ready')
      throw Object.assign(new Error('The local model is not available.'), {
        code: 'model_' + s.state,
      });
    const r = await fetchImpl(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: headers(),
      redirect: 'error',
      signal: AbortSignal.any([
        signal ?? new AbortController().signal,
        AbortSignal.timeout(timeoutMs),
      ]),
      body: JSON.stringify({
        model: s.id,
        store: false,
        stream: false,
        temperature: 0.1,
        reasoning_effort: 'none',
        max_tokens: maxTokens,
        messages,
        ...(schema
          ? {
              response_format: {
                type: 'json_schema',
                json_schema: { name: 'arc_output', strict: true, schema },
              },
            }
          : {}),
      }),
    });
    if (!r.ok) throw new Error('The local model returned an error.');
    const data = await r.json();
    const choice = data.choices?.[0];
    if (
      !choice?.message ||
      choice.finish_reason === 'length' ||
      choice.message.tool_calls?.length ||
      choice.message.function_call
    )
      throw new Error('The local model returned an unusable reply.');
    return schema ? JSON.parse(choice.message.content) : String(choice.message.content ?? '');
  }
  return { status, complete };
}
