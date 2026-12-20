import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceIndex, evidenceDiagnostics, resolveReferences } from '../api/_visual-evidence.js';

test('source offsets preserve duplicate labels, OCR boundaries and gaps without leaking labels',()=>{
  const {entries, received} = evidenceIndex({visibleObjects:['person','','person'],ocrText:['Cheating']});
  assert.equal(received,4);
  assert.deepEqual([...entries.keys()],['o0','o2','t0']);
  const d = evidenceDiagnostics();
  assert.equal(resolveReferences(['o0','o2'],entries,d,false).items.length,2);
  assert.equal(resolveReferences(['o0','o0'],entries,d,false).error,'DUPLICATE_EVIDENCE_ID');
  assert.equal(resolveReferences(['o1'],entries,d,false).error,'UNKNOWN_EVIDENCE_ID');
  assert.equal(resolveReferences([],entries,d,false).error,'MISSING_EVIDENCE_ID');
  assert.equal(resolveReferences(['o0'],entries,d,true).error,'ASSESSMENT_EVIDENCE_MISMATCH');
  assert.equal(resolveReferences(['o2'],entries,d,false,['o0']).error,'REGION_EVIDENCE_MISMATCH');
  assert.doesNotMatch(JSON.stringify(d),/Cheating|person/);
});

import { readVisualAssessments, regionRejectionCounts, categoryDiagnostics } from '../api/_visual-assessments.js';
import { getAnalyzeQaFindings } from '../api/qa-findings.js';
const extraction = { visibleObjects:['person','person','smart glasses'], ocrText:['Cheating'], confidenceLevel:'high' as const };
const face = { category:'attention', confidence:'high', status:'evaluated', evidenceIds:['o0'], explanation:'The foreground player stands out.' };
const mark = { category:'Attention', evidenceId:'o0', box_2d:[100,200,450,500] };

test('ID anchors tolerate prose changes, preserve same-label instances and never steal a box',()=>{
  const stats=evidenceDiagnostics();
  const rows=readVisualAssessments([face, {...face,category:'clutter',score:0,evidenceIds:['o1'],
    explanation:'The spectator competes with the player.',action:'Dim [o1] behind the player.'}],
    extraction,[{...mark,evidence:'foreground subject'},{...mark,evidenceId:'o1'},
      {...mark,category:'clutter',evidenceId:'o1',box_2d:[50,500,400,850]},
      {...mark,category:'clutter',evidenceId:'o1',box_2d:[5,5,0,0]}],regionRejectionCounts(),categoryDiagnostics(),stats);
  assert.deepEqual(rows.map(r=>r.regions.map(b=>b.evidenceId)),[['o0'],['o1']]);
  assert.equal(stats.regionIssues.REGION_EVIDENCE_MISMATCH,1);
  assert.equal(rows[1].score,0);
  const [finding]=getAnalyzeQaFindings({hasImage:true,reviews:rows,structuredExtraction:extraction})!;
  assert.equal(finding.evidence[0].region?.x,.5);
  assert.equal(finding.evidence[0].evidenceId,'o1');
});
test('optional boxes never authorize invalid IDs or erase a grounded score',()=>{
  const stats=evidenceDiagnostics();
  const rejected=regionRejectionCounts();
  const [r]=readVisualAssessments([{...face,category:'clutter',score:77}],extraction,
    [undefined,'o9','o1'].map(evidenceId=>({...mark,category:'clutter',evidenceId,evidence:'person'})),rejected,categoryDiagnostics(),stats);
  assert.equal(r.score,77);
  assert.deepEqual(r.regions,[]);
  assert.equal(rejected.EVIDENCE_MISMATCH,3);
  for(const key of ['UNKNOWN_EVIDENCE_ID','MISSING_EVIDENCE_ID','REGION_EVIDENCE_MISMATCH'] as const)
    assert.equal(stats.regionIssues[key],1);
  for(const evidenceIds of [[],['o9'],['o0','o0'],[42],null]) {
    const [bad]=readVisualAssessments([{...face,evidenceIds,evidence:'person'}],extraction,[mark]);
    assert.equal(bad.status,'insufficient');
    assert.equal(bad.regions.length,0);
  }
});
test('abstain on ambiguous legacy labels, insufficient confidence and invalid status',()=>{
  const stats=evidenceDiagnostics();
  const [r]=readVisualAssessments([{...face,status:'maybe'}],extraction,[mark],regionRejectionCounts(),categoryDiagnostics(),stats);
  assert.equal(r.status,'insufficient');
  const [legacy]=readVisualAssessments([{category:'attention',confidence:'high',status:'evaluated',evidence:'person'}],
    extraction,[{category:'attention',evidence:'person',box_2d:mark.box_2d}],regionRejectionCounts(),categoryDiagnostics(),stats);
  assert.equal(legacy.regions.length,0);
  assert.equal(stats.regionIssues.INVALID_ASSESSMENT_STATUS,1);
  assert.equal(stats.regionIssues.AMBIGUOUS_EVIDENCE,1);
  assert.equal(readVisualAssessments([face],{...extraction,confidenceLevel:'low'},[mark])[0].regions.length,0);
});
test('missing independent score retains supported explanation and no-box experiment stays optional',()=>{
  const [r]=readVisualAssessments([{...face,category:'emotionalImpact',intent:'experiment',action:'Test a tighter crop around [o0].'}],extraction,[]);
  assert.equal(r.score,undefined);
  assert.equal(r.explanation,face.explanation);
  assert.equal(r.action,'Test a tighter crop around person.');
  assert.deepEqual(getAnalyzeQaFindings({hasImage:true,reviews:[r]}),[]);
  for(const action of ['Move [o2] away','Improve everything','Enlarge [o0] by 40%','Remove [o0]']) {
    assert.equal(readVisualAssessments([{...face,action}],extraction)[0].action,undefined);
  }
});

import { lumaPercentiles, sampleLuma } from '../src/utils/thumbnail-measurements.js';
test('sampled brightness describes distribution and gracefully skips unavailable pixels',()=>{
  const pixels = Uint8ClampedArray.from([0,0,0,255,128,128,128,255,255,255,255,255]);
  assert.deepEqual(lumaPercentiles(pixels),{p10:0,median:128,p90:255});
  assert.equal(lumaPercentiles(new Uint8ClampedArray()),undefined);
  assert.equal(sampleLuma({} as HTMLCanvasElement),undefined);
});

test('indexed coordinates are strict and one bad box does not clear another',()=>{
  const rejected=regionRejectionCounts();
  const [review]=readVisualAssessments([face],extraction,[mark,{...mark,box_2d:[-0.001,0,8,8]},
    {...mark,box_2d:[0,0,999,1000.001]}],rejected);
  assert.equal(review.regions.length,1);
  assert.equal(rejected.INVALID_COORDINATES,2);
});

test('an incomplete comparison locates only its known participant without endorsing the joint claim',()=>{
  for (const ids of [['o9',' [O1] '],['o1','o9']]) {
    const stats = evidenceDiagnostics();
    const [r] = readVisualAssessments([{...face,category:'clutter',score:95,evidenceIds:ids,
      explanation:'Two players compete.',action:'Dim [o1].'}],extraction,
      ['O1','o9'].map(evidenceId=>({...mark,category:'clutter',evidenceId})),
      regionRejectionCounts(),categoryDiagnostics(),stats);
    assert.deepEqual(r.evidenceIds,['o1']);
    assert.deepEqual(r.regions.map(b=>b.evidenceId),['o1']);
    assert.deepEqual([r.partialEvidence,r.score,r.action,r.explanation],[true,undefined,undefined,undefined]);
    assert.equal(stats.referenceFormats.unknownSlot,2);
    assert.deepEqual(stats.regionReferences,{matched:1,unresolved:1});
    assert.deepEqual([stats.matchedReferences,stats.unresolvedReferences],[1,1]);
  }
});

test('canonical slots reject wrong kinds, label guesses, offsets and broken brackets',()=>{
  const stats=evidenceDiagnostics();
  const entries=evidenceIndex(extraction).entries;
  for (const value of ['person','o 1','o01','[o1','1','object:1','o3','t2','o-1']) {
    assert.equal(resolveReferences([value],entries,stats,false).items.length,0);
  }
  assert.equal(stats.referenceFormats.invalidSyntax,7);
  assert.equal(resolveReferences(['[O0]'],entries,stats,true).items.length,0);
  assert.equal(resolveReferences([' [T0] '],entries,stats,true).items[0].label,'Cheating');
});

test('a region with a real slot cannot validate an unknown parent and gets an independent diagnostic',()=>{
  const stats=evidenceDiagnostics();
  const [r]=readVisualAssessments([{...face,evidenceIds:['face']}],extraction,[mark],regionRejectionCounts(),categoryDiagnostics(),stats);
  assert.equal(r.regions.length,0);
  assert.equal(stats.assessmentIssues.UNKNOWN_EVIDENCE_ID,1);
  assert.equal(stats.regionIssues.REGION_EVIDENCE_MISMATCH,1);
  assert.equal(stats.referenceFormats.invalidSyntax,1);
  const entries=evidenceIndex({visibleObjects:Array(17).fill('item')}).entries;
  assert.equal(resolveReferences(['o16'],entries,stats,false).items.length,0);
});

test('audit: verified boxes survive mixed invalid and duplicate references without a composite claim',()=>{
  for(const ids of [['o0','o0','o2','o7'],['o0','o7','o0','o2']]){
    const [r]=readVisualAssessments([{...face,evidenceIds:ids}],extraction,[mark]);
    assert.deepEqual(r.evidenceIds,['o0','o2']);
    assert.equal(r.regions.length,1);
    assert.equal(r.explanation,undefined);
  }
});

test('audit: resolve cited prose against this assessment only, including same-label instances',()=>{
  const [allowed]=readVisualAssessments([{...face,explanation:'[O0] dominates the frame.'}],extraction);
  assert.equal(allowed.explanation,'person dominates the frame.');
  const [invalid]=readVisualAssessments([{...face,explanation:'[o1] dominates',intent:'strength'}],extraction,[mark]);
  assert.equal(invalid.explanation,undefined);
  assert.equal(invalid.intent,undefined);
  assert.equal(invalid.regions.length,1);
});

test('audit: design edit aimed at a same-label instance needs an explicit target',()=>{
  const row={...face,action:'Dim person.'};
  assert.equal(readVisualAssessments([row],extraction)[0].action,undefined);
  assert.equal(readVisualAssessments([{...row,action:'Dim [o0].'}],extraction)[0].action,'Dim person.');
});

test('audit: two distinct people may need the same edit without merging their checkboxes',()=>{
  const rows=readVisualAssessments(['attention','clutter'].map((category,i)=>({
    ...face,category,evidenceIds:['o'+i],action:`Dim [o${i}].`,
  })),extraction);
  const findings=getAnalyzeQaFindings({hasImage:true,reviews:rows,structuredExtraction:extraction})!;
  assert.deepEqual(findings.map(f=>f.evidence[0].evidenceId).sort(),['o0','o1']);
});

test('audit: untrusted extraction cannot place a legacy high-confidence marker',()=>{
  const [r]=readVisualAssessments([{category:'attention',status:'evaluated',confidence:'high',evidence:'smart glasses'}],
    {...extraction,confidenceLevel:' low '},[{category:'attention',evidence:'smart glasses',box_2d:mark.box_2d}]);
  assert.equal(r.regions.length,0);
});

test('audit: mixed rejection is independent of whether a duplicate or an unknown ID comes first',()=>{
  for(const evidenceIds of [['o0','o0','o7'],['o0','o7','o0']]){
    const [r]=readVisualAssessments([{...face,evidenceIds}],extraction,[mark]);
    assert.equal(r.partialEvidence,true);
    assert.deepEqual(r.regions.map(region=>region.evidenceId),['o0']);
    assert.equal(r.explanation,undefined);
  }
});
