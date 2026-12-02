import test from 'node:test';
import assert from 'node:assert/strict';
import {inflightDedupe,resetInflightDedupe} from '../lib/inflightDedupe';

test('inflight dedupe shares one promise per key',async()=>{
  resetInflightDedupe();
  let runs=0;
  let release!:()=>void;
  const gate=new Promise<void>(r=>{release=r});
  const run=()=>inflightDedupe('k',async()=>{runs++;await gate;return runs});
  const a=run();
  const b=run();
  release();
  assert.equal(await a,1);
  assert.equal(await b,1);
  assert.equal(runs,1);
  assert.equal(await inflightDedupe('k',async()=>{runs++;return runs}),2);
  assert.equal(runs,2);
});
