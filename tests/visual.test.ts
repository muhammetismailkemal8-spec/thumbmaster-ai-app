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
  assert.equal(item.explanation,'a'.repeat(301));
  assert.equal(readVisualAssessments([{...row,explanation:'a'.repeat(901)}],extraction)[0].explanation,undefined);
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
  for (const [w,h] of [[1151,639],[986,552]]) assert.equal((await measure(w,h,'source_image'))[1].severity,'minor');
  for(const [width,expected] of [[1600,'passed'],[1616,'minor'],[1617,'minor'],[1625,'major'],[1584,'minor'],[1583,'minor'],[1575,'major']] as const)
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
  const opposite = {...reviews[0],action:'Brighten the lamp.'};
  assert.deepEqual(getAnalyzeQaFindings({hasImage:true,reviews:[reviews[0],opposite]})?.map(f=>f.recommendedAction),[reviews[0].action]);
  assert.deepEqual(getAnalyzeQaFindings({hasImage:true,reviews:[{...reviews[0],confidence:'medium'},opposite]})?.map(f=>f.recommendedAction),[opposite.action]);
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

const pair = (evidence: string, category = 'attention') => [100, 500].map(x =>
  ({ category, evidence, box_2d: [100, x, 300, x + 200] }));

test('visual evidence matches full object labels without rewriting either quote', () => {
  for (const [source, quote] of [['laptop','Laptop'],['laptop','LAPTOP'],['laptop','a laptop'],
    ['the laptop','laptop'],['apple','An apple'],['red laptop','  THE  red\t laptop '],
    ['café','CAFE\u0301']]) {
    const [item] = readVisualAssessments([{...row,evidence:quote}],{visibleObjects:[source]},pair(quote));
    assert.equal(item.evidence, quote);
    assert.deepEqual(item.regions.map(r=>r.evidence),[quote,quote]);
  }
});

test('OCR keeps articles and meaningful symbols, and objects do not match partial labels', () => {
  for (const [source, quote] of [['laptop','desktop'],['iPhone 15','iPhone 16'],['5 tools','7 tools'],
    ['red laptop','blue laptop'],['laptop','laptop stand'],['10%','10$'],['Pro','Pro Max'],['C','C++'],['m²','m2']]) {
    for (const category of ['attention','readability']) {
      const [item] = readVisualAssessments([{...row,category,evidence:source}],
        {visibleObjects:[source],ocrText:[source]},pair(quote,category));
      assert.equal(item.regions.length,0);
    }
  }
  const [item] = readVisualAssessments([{...row,category:'readability',evidence:'5 TOOLS'}],
    {ocrText:['5 tools'],visibleObjects:['the 5 tools']},
    [...pair('the 5 tools','readability'), ...pair(' 5  Tools ','readability')]);
  assert.deepEqual(item.regions.map(r=>r.evidence),[' 5  Tools ',' 5  Tools ']);
});

test('object articles match through QA and Smart Plan while independent scores stay intact', () => {
  const structuredExtraction = {visibleObjects:['laptop']};
  const reviews = readVisualAssessments([{...row,category:'clutter',score:61,evidence:'Laptop',
    explanation:'Edges are busy.',action:'Dim the laptop behind the label.'},
    {...row,category:'emotionalImpact',score:82,evidence:'the laptop'}],
    structuredExtraction,pair('a laptop','clutter'));
  assert.deepEqual(reviews.map(r=>r.score),[61,82]);
  const findings = getAnalyzeQaFindings({hasImage:true,structuredExtraction,reviews})!;
  assert.equal(findings[0].evidence[0].region?.x,0.1);
  assert.equal(findings[0].evidence[0].value,'Laptop');
  assert.deepEqual(smartPlan(findings, englishTranslations).map(r=>r.findingId),[findings[0].id]);
});

import { categoryDiagnostics, regionRejectionCounts } from '../api/_visual-assessments.js';
import { VISUAL_KEYS } from '../src/types.js';

function inspectCategories(rows: unknown[], boxes?: unknown[]) {
  const rejects = regionRejectionCounts();
  const diagnostics = categoryDiagnostics();
  const reviews = readVisualAssessments(rows, { visibleObjects:['laptop'] }, boxes, rejects, diagnostics);
  const accepted = reviews.reduce((sum, r) => sum + r.regions.length, 0);
  const rejected = Object.values(rejects).reduce((a,b) => a+b, 0);
  const received = boxes?.length ?? rows.reduce<number>((n,r:any)=>n+(r?.boxes?.length ?? 0),0);
  assert.equal(accepted + rejected, received);
  assert.equal(Object.values(diagnostics.regionReasons).reduce((a,b)=>a+b,0), rejects.CATEGORY_MISMATCH);
  return { reviews, rejects, diagnostics, accepted };
}
const laptop = {...row,evidence:'Laptop'};
const region = {...pair('a laptop')[0]};

for (const [assessment, box, expected] of [
  ['attention','attention','attention'], [' Attention ','ATTENTION','attention'],
  ['visualFocus','visual_focus','visualFocus'], [' Visual Focus ','visual-focus','visualFocus'],
  ['emotional_impact','Emotional Impact','emotionalImpact'], ['title_match','Title-Match','titleMatch'],
  ['CLUTTER','clutter','clutter'],
]) {
  test('canonical assessment and region pair ' + assessment + ' / ' + box, () => {
    const { reviews, accepted, diagnostics } = inspectCategories([{...laptop,category:assessment}], [{...region,category:box}]);
    assert.equal(accepted,1);
    assert.equal(reviews[0].category,expected);
    assert.equal(diagnostics.normalizedCategories, Number(assessment!==expected)+Number(box!==expected));
  });
}

test('unknown, missing, invalid and orphan categories stay distinct and private', () => {
  const categories = ['curiosity','attention extra','vis_ualFocus','SECRET_CATEGORY','',undefined,23,{},'clutter','visual_focus'];
  const { diagnostics, accepted } = inspectCategories([laptop, {category:42}, {}, {category:'SECRET_CATEGORY'}],
    categories.map(category=>({...region,category})));
  assert.equal(accepted,0);
  assert.deepEqual(diagnostics.regionReasons, {UNKNOWN_REGION_CATEGORY:4,MISSING_REGION_CATEGORY:2,
    INVALID_CATEGORY_TYPE:2,MISSING_ASSESSMENT_ROW:2,DUPLICATE_ASSESSMENT_ROW:0});
  assert.deepEqual(diagnostics.missingAssessmentCategories,['clutter','visualFocus']);
  assert.deepEqual(diagnostics.assessmentIssues,{UNKNOWN_ASSESSMENT_CATEGORY:1,MISSING_ASSESSMENT_CATEGORY:1,
    INVALID_CATEGORY_TYPE:1,DUPLICATE_ASSESSMENT_ROW:0});
  assert.doesNotMatch(JSON.stringify(diagnostics), /SECRET_CATEGORY|laptop/i);
});

test('category joining is independent of box order and duplicates never inflate region counts',()=>{
  const {reviews,accepted,diagnostics,rejects} = inspectCategories([
    {...laptop,category:'Clutter',score:37}, {...laptop,category:'clutter',score:99},
    {...laptop,category:'emotionalImpact',score:71},
  ], [{...region,category:'emotional_impact'}, {...region,category:'clutter',box_2d:[1,2,3,4]},
      {...region,category:'clutter',box_2d:[4,3,2,1]}]);
  assert.equal(accepted,2);
  assert.equal(diagnostics.assessmentIssues.DUPLICATE_ASSESSMENT_ROW,1);
  assert.equal(rejects.INVALID_COORDINATES,1);
  assert.deepEqual(reviews.map(r=>[r.score,r.regions[0].x]),[[37,0.002],[71,0.1]]);
});

test('canonicalization preserves confidence, evidence, OCR and coordinate gates',()=>{
  const {rejects,accepted} = inspectCategories([
    {...laptop,confidence:'low'}, {...laptop,category:'Readability'}, {...laptop,category:'Visual Focus'},
  ], [region, {...region,category:'READABILITY'}, {...region,category:'visual_focus',evidence:'desktop'},
    {...region,category:'visual-focus',box_2d:[0,0,1001,500]}]);
  assert.equal(accepted,0);
  for (const count of [rejects.LOW_CONFIDENCE,rejects.MISSING_OCR_EVIDENCE,rejects.EVIDENCE_MISMATCH,rejects.INVALID_COORDINATES])
    assert.equal(count,1);
});

test('legacy nested boxes keep their parent and duplicate rows count only actual discarded boxes',()=>{
  const nested = { evidence:'Laptop',box_2d:region.box_2d };
  const {reviews,accepted,diagnostics} = inspectCategories([{...laptop,boxes:[nested]},
    {...laptop,category:'ATTENTION',boxes:[nested]}, {...laptop,category:'Attention'}]);
  assert.equal(accepted,1);
  assert.ok(VISUAL_KEYS.includes(reviews[0].category));
  assert.equal(diagnostics.assessmentIssues.DUPLICATE_ASSESSMENT_ROW,2);
  assert.equal(diagnostics.regionReasons.DUPLICATE_ASSESSMENT_ROW,1);
});

test('different export sizes keep both measurements but only one fix for the same failure',async()=>{
  const original = await measure(960,540,'source_image');
  const processed = await measure(640,360,'processed_image');
  const groups = groupFindings([...processed,...original],true).filter(g=>g.finding.category==='image_dimensions');
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].items.map(i=>i.evidence[0].value),['960 × 540 px','640 × 360 px']);
  const valid = await measure(1280,720,'source_image');
  assert.equal(groupFindings([...processed,...valid],true).filter(g=>g.finding.category==='image_dimensions').length,2);
});

test('do not convert timestamps, dates, serial labels, roulette or spaced multipliers into counts',()=>{
  for (const line of ['05:32','32:50','12/05/2026','Serial: 5','Rulet 5','Roulette #5','5 x faster','5 ?']) {
    assert.equal(compatibleQuantityContext('7 Tools',[line],'7',line.includes('32')?'32':'5'),false,line);
  }
  assert.ok(compatibleQuantityContext('7 yapay zekâ aracı',['5','TOOLS'],'7','5'));
});

test('V6 typed actions support design experiments and removal without performance promises',()=>{
  for (const [action,actionType,intent,accepted] of [
    ['Test a 10% larger [o0].','scale','experiment',true],
    ['Remove [o0] from the busy corner.','remove','improve',true],
    ['Increase [o0] CTR by 10%.','scale','experiment',false],
    ['Move [o1] left.','position','improve',false],
    ['Highlight [o0] against the wall.','separation','improve',true],
    ['[o0] çevresini koyulaştır.','lighting','improve',true],
  ] as const) {
    const [r]=readVisualAssessments([{...row,evidenceIds:['o0'],explanation:'The lamp competes with the text.',action,actionType,intent}],extraction);
    assert.equal(Boolean(r.action),accepted,action);
  }
});

test('legacy boxes must belong to the assessment even if another object actually exists',()=>{
  const [review] = readVisualAssessments([{...row,category:'clutter',score:67}],
    {visibleObjects:['lamp','book']}, ['book','the lamp'].map(evidence=>({
      category:'clutter',evidence,box_2d:[200,350,720,815],
    })));
  assert.equal(review.score,67);
  assert.deepEqual(review.regions.map(box=>box.evidence),['the lamp']);
});

test('numeric scale experiments survive while ungrounded and performance promises stay out',()=>{
  const actions = [
    'Test enlarging [o0] by 10%.',
    'Reposition [o0] for better contrast in the mobile view.',
    'Emphasize [o0] against the wall.',
    'Desaturate the reflections around [o0].',
    'Improve separation between [o0] and the wall.',
  ];
  const result = [...actions,'Test enlarging [o0] for 50% more views.', 'Improve [o0].','Improve [o2] contrast.'].map(action=>
    readVisualAssessments([{...row,evidenceIds:['o0'],action,explanation:'Glare masks the outline.'}],extraction)[0].action);
  assert.deepEqual(result,[...actions.map(a=>a.replace('[o0]','lamp')),undefined,undefined,undefined]);
});

test('same target opposite positions and removal fail closed, compatible changes stay separate',()=>{
  for (const [first,second,expected] of [
    ['Reposition [o0] to the left.','Move [o0] right.',1],
    ['Remove [o0] on the left.','Emphasize [o0] with a halo.',1],
    ['Move [o0] down.','Shift [o0] up.',1],
    ['Move [o0] to the left.','Shift [o0] to the left.',1],
    ['Desaturate [o0].','Move [o0] up.',2],
  ] as const) {
    const reviews=readVisualAssessments([first,second].map((action,i)=>({...row,category:i?'visualFocus':'attention',
      evidenceIds:['o0'],action,actionType:action.startsWith('Remove')?'remove':undefined,explanation:'The lamp hides the text.'})),extraction);
    assert.ok(reviews.every(r=>r.action));
    const edits=smartPlan(getAnalyzeQaFindings({hasImage:true,reviews})!,englishTranslations);
    assert.equal(edits.length,expected,first);
  }
});

test('checklist keeps the technical fix even when the maximum design edits were supplied',async()=>{
  const visibleObjects=Array.from({length:10},(_,i)=>'lamp '+i);
  const reviews=visibleObjects.flatMap((_,i)=>readVisualAssessments([{...row,evidenceIds:['o'+i],
    action:'Dim [o'+i+'] behind the label.',explanation:'Glare obscures letters.'}],{visibleObjects}));
  const findings=getAnalyzeQaFindings({hasImage:true,reviews})!;
  assert.equal(findings.length,10);
  const edits=smartPlan([...findings,...await measure(960,540,'source_image')],englishTranslations);
  assert.equal(edits.length,11);
  assert.equal(edits.at(-1)?.finding.category,'image_dimensions');
});

test('experiment deduplication uses object identity, including identical labels on different objects',async()=>{
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { LanguageProvider } = await import('../src/context/LanguageContext.js');
  const { ThumbnailRevisionPlanSection } = await import('../src/components/ThumbnailRevisionPlanSection.js');
  const reviews=readVisualAssessments(['o0','o1','o0'].map((id,i)=>({...row,category:['attention','clutter','visualFocus'][i],
    evidenceIds:[id],intent:'experiment',action:'Test dimming ['+id+'].',explanation:['Left glare','Right glare','Repeated glare'][i]})),
    {visibleObjects:['lamp','lamp']});
  const html=renderToStaticMarkup(createElement(LanguageProvider,{children:createElement(ThumbnailRevisionPlanSection,
    {data:{visualAssessments:reviews} as import('../src/types.js').AnalysisResult})}));
  assert.match(html,/Left glare/);
  assert.match(html,/Right glare/);
  assert.doesNotMatch(html,/Repeated glare/);
});

test('a title value alone does not suppress an independent design edit to a visible object',()=>{
  const fixture = {visibleObjects:['Nike'],ocrText:['Adidas']};
  const reviews = readVisualAssessments([{...row,evidenceIds:['o0'],explanation:'The logo touches the border.',
    action:'Reposition [o0] away from the border.'}],fixture);
  const findings = getAnalyzeQaFindings({hasImage:true,reviews,structuredExtraction:fixture,contradictions:[
    {type:'brand_conflict',titleValue:'Nike',thumbnailValue:'Adidas',description:'The text differs.',
      severity:'critical',confidence:'high'},
  ]})!;
  assert.deepEqual(smartPlan(findings,englishTranslations).map(item=>item.finding.category),['brand_conflict','attention']);
});

test('experiment classification uses instruction text, never the resolved OCR label',()=>{
  for (const [action,intent] of [
    ['[t0] boyutunu %10 büyütmeyi dene.','experiment'],
    ['Dene: [t0] için %10 büyütme.','experiment'],
    ['[t0] needs a darker outline.','improve'],
  ] as const) {
    const [review]=readVisualAssessments([{...row,category:'readability',evidenceIds:['t0'],action,
      explanation:'Thin strokes merge with the wall.'}],{ocrText:['TEST']});
    assert.equal(review.intent,intent,action);
  }
});
