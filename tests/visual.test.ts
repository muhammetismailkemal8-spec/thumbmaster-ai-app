import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVisualAssessments } from '../api/_visual-assessments.js';
import { fromGeminiBox } from '../src/utils/qa-regions.js';
const row = { category: 'attention', evidence: 'lamp', confidence: 'high', status: 'evaluated' };
const extraction = { visibleObjects: ['lamp'] };
test('visual contract binds exact evidence, limits optional arrays and rejects unreliable rows', () => {
  const boxes = Array.from({length:10}, (_,i)=>({evidence:'lamp',box_2d:[i*90,20,i*90+80,300]}));
  const [item] = readVisualAssessments([{...row, boxes, explanation:'a'.repeat(301)}], extraction);
  assert.equal(item.regions.length,8);
  assert.equal(item.explanation,undefined);
  for(const change of [{confidence:'low'}, {evidence:'face'}, {evidence:'a'.repeat(161)}]){
    assert.equal(readVisualAssessments([{...row,boxes,...change}],extraction)[0].regions.length,0);
  }
});
test('Gemini box ordering, rounding and invalid dimensions',()=>{
  assert.deepEqual(fromGeminiBox([250,500,500,1000]),{kind:'estimated',x:0.5,y:0.25,width:0.5,height:0.25});
  for(const bad of [[-1,0,20,30],[0,0,20,1001],[0,0,0,300],[0,20,30,10],[0,0,NaN,30],[0,0,20,Infinity],[],null])
    assert.equal(fromGeminiBox(bad),undefined);
  assert.ok(fromGeminiBox([0,0,1000.001,20]));
});
import { compatibleQuantityContext } from '../src/utils/qa-values.js';
test('separate independent assessments, abstentions and textless images',()=>{
  const items = readVisualAssessments([{...row,category:'visualFocus',score:90},
    {...row,category:'clutter',score:0},{...row,category:'emotionalImpact',score:72},
    {...row,category:'readability',status:'no_text',score:80}],extraction);
  assert.deepEqual(items.map(i=>i.score),[undefined,0,72,undefined]);
  assert.equal(items[3].status,'no_text');
});
test('numeric context selects supported pairs and abstains on ambiguous roles',()=>{
  assert.ok(compatibleQuantityContext('7 AI tools in 3 hours',['3 hours','5 TOOLS'],'7','5'));
  for(const [a,b,x,y] of [['7 tools','5 minutes','7','5'],['Top 10','5x Faster','10','5'],
    ['2025','2026','2025','2026'],['5 items in 5 hours','7','5','7'],['%50','$50','50','50']])
    assert.equal(compatibleQuantityContext(a,[b],x,y),false);
});
import { measureThumbnail } from '../src/utils/thumbnail-measurements.js';
import { groupFindings } from '../src/utils/qa-grouping.js';

async function measure(width: number, height: number, scope: 'source_image' | 'processed_image') {
  return (await measureThumbnail(new Blob([Uint8Array.of(255,216,255)]),scope,
    async()=>({width,height,close(){}}))).findings;
}
test('same source and upload retain two pieces of evidence per technical issue',async()=>{
  const original = await measure(986,552,'source_image');
  const processed = await measure(986,552,'processed_image');
  const issues = groupFindings([...processed,...original]).filter(x=>x.finding.severity!=='passed');
  assert.deepEqual(issues.map(x=>[x.finding.severity,x.items.length]),[['major',2],['minor',2]]);
  assert.deepEqual(issues[0].items.map(x=>x.evidence[0].source),['source_image','processed_image']);
  const valid = await measure(1280,720,'processed_image');
  assert.equal(groupFindings([...original,...valid]).filter(x=>x.finding.category==='image_dimensions').length,2);
  assert.equal(groupFindings([original[0],{...processed[0],severity:'minor'}]).length,2);
  assert.equal(groupFindings([original[0],(await measure(640,360,'processed_image'))[0]]).length,2);
  const introduced = groupFindings([valid[0], original[0]]);
  assert.equal(introduced.length,2);
});
test('widescreen recommendations distinguish small deviations from larger crops',async()=>{
  for(const [width,expected] of [[1600,'passed'],[1616,'minor'],[1617,'major'],[1584,'minor'],[1583,'major']] as const)
    assert.equal((await measure(width,900,'source_image'))[1].severity,expected);
});
import { smartPlan } from '../src/utils/qa-revisions.js';
import { englishTranslations } from '../src/i18n/translations.js';
import { getAnalyzeQaFindings } from '../api/qa-findings.js';

test('Smart plan orders supported visual edits, rejects competing actions and groups exports',async()=>{
  const reviews = readVisualAssessments([
    {...row,category:'clutter', explanation:'The lamp competes with the label.',action:'Dim the lamp behind the label.'},
    {...row,category:'visualFocus', explanation:'A laptop blends with the wall.', evidence:'laptop',action:'Separate the laptop from the wall.'},
  ], {visibleObjects:['lamp','laptop']});
  const findings = getAnalyzeQaFindings({hasImage:true,reviews});
  assert.ok(findings);
  const result = smartPlan([...findings,...await measure(986,552,'source_image'),...await measure(986,552,'processed_image')],englishTranslations);
  assert.deepEqual(result.map(item=>item.priority),[4,5,6]);
  assert.ok(result.every(item=>item.findingId===item.finding.id));
  assert.deepEqual(getAnalyzeQaFindings({hasImage:true,reviews:[reviews[0],{...reviews[0],action:'Brighten the lamp.'}]}),[]);
});

test('optional design edits abstain on unsupported claims and ungrounded text',()=>{
  for(const action of ['Make it better','Enlarge the lamp by 50%','Remove the lamp','Enlarge the face']) {
    const [item]=readVisualAssessments([{...row,category:'clutter',action,explanation:'Crowded edge'}],extraction);
    assert.equal(item.action,undefined);
  }
});

import { evaluateRegions } from './region-eval.js';
test('region eval matches same-object boxes once and counts missed or invented objects',()=>{
  const box = fromGeminiBox([0,0,500,500])!;
  const target = {object:'lamp',box};
  const score = evaluateRegions([{expected:[target],actual:[target,target]},{expected:[target],actual:[]},
    {expected:[],actual:[target]},{expected:[target],actual:[{object:'book',box}]}]);
  assert.equal(score.correct,1);
  assert.equal(score.falseMarkers,3);
  assert.equal(score.abstentions,1);
  assert.equal(score.inventedOnEmpty,1);
  assert.equal(score.matchRate,1/3);
  assert.deepEqual(score.ious,[1]);
});

test('a quoted digit in OCR does not block a specific readability edit or permit invented amounts', () => {
  const evidence = '5 AI TOOLS';
  const edit = 'Enlarge “5 AI TOOLS” against the background.';
  for (const action of [edit, 'Enlarge 5 AI TOOLS by 50%', 'Enlarge 15 AI TOOLS', 'Enlarge 5 AI TOOLS2']) {
    const reviews = readVisualAssessments([{...row, category:'readability', status:'difficult', evidence,
      explanation:'Small letters compete with background details.', action}], {ocrText:[evidence]});
    const findings = getAnalyzeQaFindings({hasImage:true, reviews});
    assert.ok(findings);
    assert.deepEqual(smartPlan(findings,englishTranslations).map(item => item.action), action === edit ? [edit] : []);
  }
});
