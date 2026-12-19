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
