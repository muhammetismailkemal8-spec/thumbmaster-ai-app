import type { QaRegion } from '../src/types.js';
import { intersectionArea } from '../src/utils/qa-regions.js';

type Label = { object: string; box: QaRegion };
// For future labeled runs, target IoU >= 0.50 and zero markers on negative examples.
export function evaluateRegions(samples: {expected:Label[]; actual:Label[]}[], threshold = .5) {
  let correct=0, targets=0, falseMarkers=0, abstentions=0, inventedOnEmpty=0;
  const ious:number[]=[];
  for(const {expected,actual} of samples){
    targets += expected.length;
    if (!actual.length) abstentions++;
    if (!expected.length) inventedOnEmpty+=actual.length;
    const remaining = new Set(expected);
    for(const prediction of actual){
      let best: Label | undefined;
      let overlap = -1;
      for(const truth of remaining){
        if(truth.object !== prediction.object) continue;
        const a=truth.box, b=prediction.box;
        const area = intersectionArea(a,b);
        const iou = area/(a.width*a.height + b.width*b.height - area);
        if(iou>overlap){overlap=iou;best=truth;}
      }
      if(best) ious.push(overlap);
      if(best && overlap>=threshold){correct++;remaining.delete(best);}
      else falseMarkers++;
    }
  }
  return {correct,ious,matchRate:targets ? correct/targets : null,falseMarkers,abstentions,inventedOnEmpty};
}
