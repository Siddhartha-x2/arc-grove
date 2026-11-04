// Deterministic stand-in for Qwen in ARC tests: it honours the same contract
// (router JSON constrained to the supplied tool enum, or a short chat reply).
// pick(candidates, memory) lets a test choose the briefing's next task.
export function fixtureModel({ state = () => 'ready', pick = null } = {}) {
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
      if (schema.properties.taskId && !schema.properties.tool) {
        const input = JSON.parse(messages[1].content);
        const ids = schema.properties.taskId.enum;
        return { taskId: pick ? pick(input.candidates, input.confirmedMemory) : ids[0] };
      }
      const { request } = JSON.parse(messages[1].content);
      const t = request.toLowerCase();
      const date = (request.match(/\d{4}-\d{2}-\d{2}/) ?? [''])[0];
      const out = Object.fromEntries(
        Object.keys(schema.properties).map((k) => [k, '']),
      );
      const time = (() => {
        const h24 = t.match(/\bat (\d{1,2}):(\d{2})\b/);
        if (h24) return `${h24[1].padStart(2, '0')}:${h24[2]}`;
        const pm = t.match(/\bat (\d{1,2}) ?(am|pm)\b/);
        if (pm) return `${String((Number(pm[1]) % 12) + (pm[2] === 'pm' ? 12 : 0)).padStart(2, '0')}:00`;
        return '';
      })();
      if (/plan (for )?today|what do i have today|brief me|my day/.test(t)) out.tool = 'briefing.today';
      else if (/github|commits|coding project progress/.test(t)) Object.assign(out, { tool: 'github.recent_activity', target: (request.match(/[\w.-]+\/[\w.-]+/) ?? [''])[0] });
      else if (t.startsWith('open ')) Object.assign(out, { tool: 'desktop.open_app', target: request.replace(/^open\s+/i, '') });
      else if (/^(summari[sz]e|read) /.test(t)) Object.assign(out, { tool: 'files.summarize', target: request.replace(/^(summari[sz]e|read)\s+(my\s+)?/i, '') });
      else if (/^find .*file/.test(t)) Object.assign(out, { tool: 'files.find', target: request.replace(/^find\s+(my\s+)?/i, '').replace(/\s*files?$/i, '') });
      else if (/^remember\b/.test(t)) {
        out.tool = 'memory.remember';
        out.memoryText = request.replace(/^remember( that)?\s*/i, '');
        out.memoryKind = /prefer/.test(t) ? 'preference' : 'goal';
      } else if (/what do i|do you remember/.test(t)) out.tool = 'memory.recall';
      else if (/^(add|create) (a )?task/.test(t))
        Object.assign(out, { tool: 'grove.create_task', title: request.replace(/^(add|create) (a )?task( called)?\s*/i, '').replace(/\s+due .*$/i, ''), due: date });
      else if (/^remove .* from (my )?(grove )?clock/.test(t)) Object.assign(out, { tool: 'grove.remove_block', title: request, due: date });
      else if (time) Object.assign(out, { tool: 'grove.schedule_block', taskQuery: request, due: date, time, minutes: (t.match(/for (\d+) minutes/) ?? ['', ''])[1] });
      else if (/^delete\b/.test(t)) Object.assign(out, { tool: 'grove.delete_task', taskQuery: request });
      else if (/\b(complete|done)\b/.test(t)) Object.assign(out, { tool: 'grove.complete_task', taskQuery: request });
      else if (/\bmove\b/.test(t)) Object.assign(out, { tool: 'grove.reschedule_task', taskQuery: request, due: date });
      else if (/priority/.test(t))
        Object.assign(out, { tool: 'grove.set_priority', taskQuery: request, priority: (t.match(/\b(high|medium|low)\b/) ?? [''])[0] });
      else if (/\bfocus\b/.test(t)) out.tool = 'grove.focus_summary';
      else if (/schedule|clock/.test(t)) Object.assign(out, { tool: 'grove.show_schedule', due: date });
      else if (/tasks/.test(t)) out.tool = 'grove.list_tasks';
      else if (/calendar/.test(t)) out.tool = 'calendar.list_events';
      else if (/status/.test(t)) out.tool = 'arc.status';
      else out.tool = 'chat';
      if (!schema.properties.tool.enum.includes(out.tool)) throw new Error('fixture routed outside enum');
      return out;
    },
  };
}
