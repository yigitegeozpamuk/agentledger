import test from 'node:test';import assert from 'node:assert/strict';import {summarize} from '../src/ledger.mjs';
const prices={m:{input:'2.500',output:'10.000'}};const r={project:'a/b',issue:'1',runId:'x',model:'m',usageStatus:'reported',inputTokens:40000,outputTokens:10000};const s=(runs,p=prices)=>summarize({runs,prices:p});
test('accurate cost',()=>assert.equal(s([r]).estimatedKnownCostUSD,'0.200000000'));
test('separate projects',()=>assert.equal(s([r,{...r,project:'c/d'}]).issues.length,2));
test('duplicates are idempotent',()=>assert.equal(s([r,r]).duplicateRuns,1));
test('duplicate conflicts fail closed',()=>assert.throws(()=>s([r,{...r,outputTokens:1}]),/Conflicting/));
test('unreported is not silently zero',()=>{const v=s([{...r,usageStatus:'unreported'}]);assert.equal(v.complete,false);assert.equal(v.unknownRuns[0].reason,'unreported');});
test('unknown model price stays unknown',()=>assert.equal(s([r],{}).unknownRuns[0].reason,'unknown_model_price'));
test('unsplittable remains unknown and unattributed',()=>{const v=s([{...r,issue:null,usageStatus:'unsplittable'}]);assert.equal(v.issues[0].issue,null);assert.equal(v.complete,false);});
test('negative tokens rejected',()=>assert.throws(()=>s([{...r,inputTokens:-1}])));
test('unsafe token integer rejected',()=>assert.throws(()=>s([{...r,inputTokens:2**53}])));
test('invalid decimal price rejected',()=>assert.throws(()=>s([r],{m:{input:'2.0001',output:'0'}})));
test('zero price is valid',()=>assert.equal(s([r],{m:{input:'0',output:'0'}}).complete,true));
test('nanodollar precision',()=>assert.equal(s([{...r,inputTokens:1,outputTokens:0}],{m:{input:'0.001',output:'0'}}).estimatedKnownCostUSD,'0.000000001'));
test('empty input',()=>assert.equal(s([]).estimatedKnownCostUSD,'0.000000000'));
test('partial total reports incomplete coverage',()=>{const v=s([r,{...r,runId:'y',usageStatus:'unreported'}]);assert.equal(v.estimatedKnownCostUSD,'0.200000000');assert.equal(v.issues[0].pricedRuns,1);assert.equal(v.issues[0].complete,false);});
test('rejects oversized USD rates before integer parsing', () => {
  assert.throws(() => s([r], { m: { input: '9'.repeat(200), output: '0' } }), /18 whole/);
});
