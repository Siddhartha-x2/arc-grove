// Deterministic stand-in for Qwen in ARC tests: it honours the same contract
// (router JSON constrained to the supplied tool enum, or a short chat reply).
export function fixtureModel({ state = () => 'ready' } = {}) {
  const calls = [];
  return {
    calls,
    async status() {
      return { state: state(), id: 'fixture' };
    },
    async complete({ messages, schema }) {
      if (state() !== 'ready')
        throw Object.assign(new Error('model down'), { code: 'model_' + state() });
      calls.push(messages);
      if (!schema) return 'Fixture ARC reply.';
      const { request } = JSON.parse(messages[1].content);
      const t = request.toLowerCase();
      const date = (request.match(/\d{4}-\d{2}-\d{2}/) ?? [''])[0];
      const out = { tool: 'chat', taskQuery: '', due: '', priority: '', memoryText: '', memoryKind: '' };
      if (/^remember\b/.test(t)) {
        out.tool = 'memory.remember';
        out.memoryText = request.replace(/^remember( that)?\s*/i, '');
        out.memoryKind = /prefer/.test(t) ? 'preference' : 'goal';
      } else if (/what do i|do you remember/.test(t)) out.tool = 'memory.recall';
      else if (/\bmove\b/.test(t)) Object.assign(out, { tool: 'grove.reschedule_task', taskQuery: request, due: date });
      else if (/priority/.test(t))
        Object.assign(out, { tool: 'grove.set_priority', taskQuery: request, priority: (t.match(/\b(high|medium|low)\b/) ?? [''])[0] });
      else if (/tasks/.test(t)) out.tool = 'grove.list_tasks';
      else if (/calendar/.test(t)) out.tool = 'calendar.list_events';
      else if (/status/.test(t)) out.tool = 'arc.status';
      if (!schema.properties.tool.enum.includes(out.tool)) throw new Error('fixture routed outside enum');
      return out;
    },
  };
}
