import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOllamaSays,refineWestSaysWithOllama,resetWestSaysOllamaCache} from '../lib/westSaysOllama';

const rules={
  headline:'BG 163 · REC 25% · min $82',
  risks:['WHOOP recovery 25% — red day'],
  next:['Submit Fraud Simulation Project'],
  why:'Nightscout+WHOOP live',
  source:'rules' as const,
};

test('parseOllamaSays strips think blocks and keeps facts',()=>{
  const raw='<think>planning</think>{"headline":"Fraud due · BG 163 · REC 25%","risks":["REC 25% red"],"next":["Submit Fraud Simulation Project"]}';
  const out=parseOllamaSays(raw,rules);
  assert.ok(out);
  assert.equal(out?.source,'ollama+rules');
  assert.match(out!.headline,/BG 163/);
  assert.equal(out!.next[0],'Submit Fraud Simulation Project');
});

test('refineWestSaysWithOllama never throws and returns rules on miss',()=>{
  resetWestSaysOllamaCache();
  process.env.WEST_OLLAMA_URL='http://127.0.0.1:1';
  const out=refineWestSaysWithOllama(rules);
  assert.equal(out.source,'rules');
  assert.equal(out.headline,rules.headline);
  delete process.env.WEST_OLLAMA_URL;
});
