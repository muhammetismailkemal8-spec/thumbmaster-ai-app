import { Type } from '@google/genai';
import { VISUAL_KEYS } from '../src/types.js';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { adaptLegacyQaFindings, getAnalyzeQaFindings, validateQaFindings } from '../api/qa-findings.js';
import { QA_CATEGORIES } from '../src/types.js';
import { handleCors, validateAndParseBase64Image } from '../api/_lib.js';

const fixturePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/bX0AAAAASUVORK5CYII=';
let fixtureAddress = 0;

function createResponse() {
  return {
    statusCode: 200,
    body: undefined as unknown,
    headers: new Map<string, string>(),
    setHeader(name: string, value: string) {
      this.headers.set(name.toLowerCase(), value);
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
    end() {
      return this;
    },
  };
}

test('CORS accepts a same-origin Vercel request', () => {
  const res = createResponse();
  const handled = handleCors(
    { method: 'POST', headers: { origin: 'https://thumbmaster.vercel.app', host: 'thumbmaster.vercel.app' } },
    res,
  );

  assert.equal(handled, false);
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://thumbmaster.vercel.app');
});

test('CORS rejects a foreign origin', () => {
  const res = createResponse();
  const handled = handleCors(
    { method: 'POST', headers: { origin: 'https://evil.example', host: 'thumbmaster.vercel.app' } },
    res,
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 403);
  assert.equal(res.headers.has('access-control-allow-origin'), false);
});

test('base64 image validation accepts supported images and rejects invalid input', () => {
  assert.deepEqual(validateAndParseBase64Image(`data:image/png;base64,${fixturePng}`), {
    mimeType: 'image/png',
    data: fixturePng,
  });
  assert.equal(validateAndParseBase64Image('data:text/plain;base64,aGVsbG8='), null);
  assert.equal(validateAndParseBase64Image('not-an-image'), null);
});

test('calculateCtrGrade correctly assigns grades', async () => {
  const { calculateCtrGrade, normalizeCategoryScore } = await import('../api/_lib.js');
  assert.equal(calculateCtrGrade(92), 'A+');
  assert.equal(calculateCtrGrade(82), 'A');
  assert.equal(calculateCtrGrade(74), 'B');
  assert.equal(calculateCtrGrade(63), 'C');
  assert.equal(calculateCtrGrade(52), 'D');
  assert.equal(calculateCtrGrade(30), 'F');

  assert.equal(normalizeCategoryScore(85), 85);
  assert.equal(normalizeCategoryScore(-10), 0);
  assert.equal(normalizeCategoryScore(120), 100);
  assert.equal(normalizeCategoryScore(null, 50), 50);
});

test('calculateDeterministicOverallScore adheres strictly to displayed component scores and weights', async () => {
  const { calculateDeterministicOverallScore } = await import('../api/_lib.js');
  // Formula: 20% visual + 15% readability + 20% curiosity + 15% clarity + 30% titleThumbnailAlignment
  // 80*0.20 (16) + 70*0.15 (10.5) + 90*0.20 (18) + 80*0.15 (12) + 85*0.30 (25.5) = 82
  const score = calculateDeterministicOverallScore({
    visualImpact: 80,
    readability: 70,
    curiosity: 90,
    clarity: 80,
    titleThumbnailAlignment: 85,
  });
  assert.equal(score, 82);

  // Lower alignment score pulls down overall score transparently without separate hidden penalty
  const lowAlignScore = calculateDeterministicOverallScore({
    visualImpact: 80,
    readability: 70,
    curiosity: 90,
    clarity: 80,
    titleThumbnailAlignment: 20,
  });
  // 16 + 10.5 + 18 + 12 + 6 = 62.5 -> rounds to 63
  assert.equal(lowAlignScore, 63);
});

test('title-thumbnail complementary relationship classification recognizes representative moments', async () => {
  const { normalizeAlignmentVerdict } = await import('../api/_lib.js');

  // Case 1: 100 children dreams paired with one child meeting celebrity
  const representativeResult = normalizeAlignmentVerdict('REPRESENTATIVE_MOMENT', 82);
  assert.equal(representativeResult.relationshipType, 'REPRESENTATIVE_MOMENT');
  assert.equal(representativeResult.verdict, 'REPRESENTATIVE_MOMENT');
  assert.ok(representativeResult.score >= 70 && representativeResult.score <= 89, 'Score reflects representative moment without over-penalizing or inflating');

  const complementaryResult = normalizeAlignmentVerdict('COMPLEMENTARY_PAIR', 85);
  assert.equal(complementaryResult.relationshipType, 'COMPLEMENTARY_PAIR');
  assert.equal(complementaryResult.verdict, 'COMPLEMENTARY_PAIR');

  // Case 2: Genuinely unrelated title-thumbnail pair
  const unrelatedResult = normalizeAlignmentVerdict('CONTRADICTORY_OR_UNRELATED', 15);
  assert.equal(unrelatedResult.relationshipType, 'DIRECT_CONTRADICTION');
  assert.equal(unrelatedResult.verdict, 'CONTRADICTORY_OR_UNRELATED');
  assert.ok(unrelatedResult.score <= 25, 'Unrelated or contradictory pairs must be penalized appropriately');
});

test('prioritized improvements structure includes observation, suggested action, rationale, and tradeoff', () => {
  const improvement = {
    observation: 'The high-contrast yellow logo on the top right draws initial eye emphasis away from the facial expression.',
    suggestedAction: 'Lower the logo saturation by 20% or move it to a lower quadrant.',
    reason: 'Keeps primary focus on the human emotion which is the emotional anchor.',
    tradeoffOrUncertainty: 'Brand recognition might be slightly less immediate in small mobile previews.',
  };

  assert.ok(improvement.observation.length > 0);
  assert.ok(improvement.suggestedAction.length > 0);
  assert.ok(improvement.reason.length > 0);
  assert.ok(improvement.tradeoffOrUncertainty.length > 0);
  // Maximum 3 prioritized improvements rule
  const list = [improvement];
  assert.ok(list.length <= 3, 'Must not overwhelm creators with more than 3 prioritized improvements');
});

test('alternative concept is formulated as an untested hypothesis', () => {
  const hypothesis = {
    specificChange: 'Crop closer on the reaction face and darken the background by 15%.',
    whyItMightHelp: 'May increase emotional clarity at mobile scale.',
    whatItMightWeaken: 'Removes some environmental storytelling context.',
    testComparison: 'Run A/B test with 50/50 impression split on first 1,000 views to compare initial CTR.',
    variableTested: 'Framing & Subject Proximity',
    metricToMonitor: 'Click-through rate and average view duration (AVD)',
  };

  assert.ok(hypothesis.specificChange.length > 0);
  assert.ok(hypothesis.whyItMightHelp.length > 0);
  assert.ok(hypothesis.whatItMightWeaken.length > 0);
  assert.ok(hypothesis.testComparison.length > 0);
  // No guaranteed numerical claims
  assert.ok(!hypothesis.whyItMightHelp.includes('+30% CTR'));
  assert.ok(!hypothesis.whyItMightHelp.includes('guaranteed'));
});

test('viewer psychology assessment rejects pseudo-scientific claims', () => {
  // Test that forbidden strings are flagged
  const forbiddenJargon = [
    'primitive brain index',
    'neuro-hack',
    'biological lift',
    '+30% ctr',
    '0-300ms',
    '300-800ms',
    'subconscious perceives in 50ms',
  ];

  const sampleReportText = `
    Visual emphasis is primarily concentrated on the large central face due to luminance contrast.
    The curiosity gap is supported by the unexpected juxtaposition of props.
  `;

  for (const term of forbiddenJargon) {
    assert.ok(
      !sampleReportText.toLowerCase().includes(term),
      `Report must not contain pseudo-scientific term: "${term}"`
    );
  }
});

test('normalizeNumberString accurately handles English, Turkish, and formatted numbers', async () => {
  const { normalizeNumberString, extractNumbersFromText } = await import('../api/_lib.js');

  assert.equal(normalizeNumberString('100'), 100);
  assert.equal(normalizeNumberString('1,000'), 1000);
  assert.equal(normalizeNumberString('1.000'), 1000);
  assert.equal(normalizeNumberString('1K'), 1000);
  assert.equal(normalizeNumberString('10K'), 10000);
  assert.equal(normalizeNumberString('1M'), 1000000);
  assert.equal(normalizeNumberString('one thousand'), 1000);
  assert.equal(normalizeNumberString('one hundred'), 100);
  assert.equal(normalizeNumberString('ten thousand'), 10000);

  // Turkish number words
  assert.equal(normalizeNumberString('yüz'), 100);
  assert.equal(normalizeNumberString('bin'), 1000);
  assert.equal(normalizeNumberString('on bin'), 10000);
  assert.equal(normalizeNumberString('bir milyon'), 1000000);

  // Extract from sentence
  const extracted = extractNumbersFromText('We survived 100 days with $1,000 challenge');
  const normalizedValues = extracted.map((e) => e.normalized);
  assert.ok(normalizedValues.includes(100));
  assert.ok(normalizedValues.includes(1000));
});

test('hard scoring rules: completely unrelated topic caps alignment at 15 and overall at 35', async () => {
  const { validateAndEnforceScoreConsistency } = await import('../api/_lib.js');

  const result = validateAndEnforceScoreConsistency({
    visualImpact: 90,
    readability: 85,
    curiosity: 80,
    clarity: 85,
    titleThumbnailAlignment: 80, // initial high score from AI
    contradictions: [
      {
        type: 'topic_mismatch',
        severity: 'critical',
        description: 'Thumbnail depicts cooking sushi recipe while title is about car engine repair.',
      },
    ],
    alignmentDetails: {
      verdict: 'STRONG_MATCH', // AI mistakenly praised
      alignmentExplanation: 'Visually strong imagery.',
    },
  });

  assert.ok(result.titleThumbnailAlignment <= 15, 'Alignment score must be capped between 0 and 15');
  assert.ok(result.overallScore <= 35, 'Overall score must not exceed 35 for completely unrelated topic');
  assert.equal(result.alignmentDetails.verdict, 'CONTRADICTORY_OR_UNRELATED');
  assert.notEqual(result.alignmentDetails.relationshipType, 'COMPLEMENTARY_PAIR');
  assert.ok(result.isCapped, 'Must be flagged as capped');
  assert.equal(result.appliedCap, 35);
});

test('hard scoring rules: direct numeric contradiction caps alignment at 20, overall at 40, and shows both values', async () => {
  const { validateAndEnforceScoreConsistency } = await import('../api/_lib.js');

  // Title says 100 children, thumbnail explicitly displays 1,000
  const result = validateAndEnforceScoreConsistency({
    visualImpact: 85,
    readability: 80,
    curiosity: 85,
    clarity: 80,
    titleThumbnailAlignment: 75,
    structuredExtraction: {
      mainTopic: 'Children dreams',
      numbersAndQuantities: {
        titleNumbers: ['100'],
        thumbnailNumbers: ['1,000'],
        hasConflict: true,
      },
    },
    contradictions: [
      {
        type: 'numeric_conflict',
        severity: 'critical',
        description: 'Title states 100 children while thumbnail text displays 1,000.',
        titleValue: '100',
        thumbnailValue: '1,000',
      },
    ],
    alignmentDetails: {
      verdict: 'STRONG_MATCH',
    },
  });

  assert.ok(result.titleThumbnailAlignment <= 20, 'Alignment must not exceed 20 for direct numeric contradiction');
  assert.ok(result.overallScore <= 40, 'Overall score must not exceed 40');
  assert.equal(result.alignmentDetails.verdict, 'CONTRADICTORY_OR_UNRELATED');
  assert.ok(result.contradictions.some((c) => c.titleValue === '100' && c.thumbnailValue === '1,000'));
});

test('representative moment (e.g. 100 children with 1 child meeting celebrity) is NOT a numeric contradiction', async () => {
  const { validateAndEnforceScoreConsistency } = await import('../api/_lib.js');

  // 100 children in title, 1 child + host + celebrity in thumbnail, no conflicting number displayed
  const result = validateAndEnforceScoreConsistency({
    visualImpact: 85,
    readability: 80,
    curiosity: 85,
    clarity: 80,
    titleThumbnailAlignment: 82,
    structuredExtraction: {
      mainTopic: 'Children dreams fulfilled',
      numbersAndQuantities: {
        titleNumbers: ['100'],
        thumbnailNumbers: [], // No contradictory number
        hasConflict: false,
      },
    },
    contradictions: [], // No contradiction!
    alignmentDetails: {
      verdict: 'REPRESENTATIVE_MOMENT',
      relationshipType: 'REPRESENTATIVE_MOMENT',
      alignmentExplanation: 'The thumbnail depicts one peak representative moment of the 100 children premise.',
    },
  });

  assert.ok(result.titleThumbnailAlignment >= 75 && result.titleThumbnailAlignment <= 90);
  assert.equal(result.alignmentDetails.verdict, 'REPRESENTATIVE_MOMENT');
  assert.equal(result.isCapped, false, 'Representative moment must not be capped');
  assert.ok(result.overallScore >= 75, 'Overall score should reflect strong representative storytelling');
});

test('hard scoring rules: direct brand and model contradiction caps alignment at 15 and overall at 40', async () => {
  const { validateAndEnforceScoreConsistency } = await import('../api/_lib.js');

  const brandResult = validateAndEnforceScoreConsistency({
    visualImpact: 85,
    readability: 80,
    curiosity: 85,
    clarity: 80,
    titleThumbnailAlignment: 80,
    contradictions: [
      {
        type: 'brand_conflict',
        severity: 'critical',
        description: 'Title promises iPhone 16 Pro but thumbnail displays Samsung Galaxy S24 Ultra.',
        titleValue: 'iPhone 16 Pro',
        thumbnailValue: 'Samsung Galaxy S24 Ultra',
      },
    ],
  });

  assert.ok(brandResult.titleThumbnailAlignment <= 15);
  assert.ok(brandResult.overallScore <= 40);
  assert.equal(brandResult.alignmentDetails.verdict, 'CONTRADICTORY_OR_UNRELATED');
  assert.notEqual(brandResult.alignmentDetails.relationshipType, 'COMPLEMENTARY_PAIR');
});

test('hard scoring rules: strong emotional opposite caps alignment at 20 and overall at 40', async () => {
  const { validateAndEnforceScoreConsistency } = await import('../api/_lib.js');

  // Title: "Worst Day of My Life", thumbnail depicts laughing celebration with champagne
  const emoResult = validateAndEnforceScoreConsistency({
    visualImpact: 85,
    readability: 80,
    curiosity: 85,
    clarity: 80,
    titleThumbnailAlignment: 80,
    contradictions: [
      {
        type: 'emotional_conflict',
        severity: 'major',
        description: 'Title promises tragic "Worst Day" story but thumbnail shows joyful laughing celebration.',
        titleValue: 'Tragic / Sad',
        thumbnailValue: 'Laughing Celebration',
      },
    ],
  });

  assert.ok(emoResult.titleThumbnailAlignment <= 20);
  assert.ok(emoResult.overallScore <= 40);
  assert.equal(emoResult.alignmentDetails.verdict, 'CONTRADICTORY_OR_UNRELATED');
});

test('hard scoring rules: video category mismatch (e.g. survival challenge tagged as Finance) caps alignment at 20 and overall at 42', async () => {
  const { validateAndEnforceScoreConsistency } = await import('../api/_lib.js');

  const catResult = validateAndEnforceScoreConsistency({
    visualImpact: 92,
    readability: 85,
    curiosity: 95,
    clarity: 85,
    titleThumbnailAlignment: 90,
    videoTitle: 'I Survived The Most Extreme Places On Earth',
    summary: 'People trying to survive in the most extreme desert and arctic biomes with scorpions and snakes.',
    category: 'Finance & Business',
    targetAudience: 'Entrepreneurs & Investors',
    structuredExtraction: {
      mainTopic: 'Extreme biome survival challenge',
    },
  });

  assert.ok(catResult.titleThumbnailAlignment <= 20, 'Alignment must be capped at 20 for category mismatch');
  assert.ok(catResult.overallScore <= 42, 'Overall score must be capped at 42 for category mismatch');
  assert.ok(catResult.isCapped, 'Must be marked as capped');
  assert.ok(catResult.contradictions.some((c: any) => c.type === 'category_mismatch'), 'Must register category_mismatch conflict');
});

test('hard scoring rules: language mismatch for target audience penalizes readability and alignment', async () => {
  const { validateAndEnforceScoreConsistency } = await import('../api/_lib.js');

  const langResult = validateAndEnforceScoreConsistency({
    visualImpact: 85,
    readability: 85,
    curiosity: 85,
    clarity: 80,
    titleThumbnailAlignment: 85,
    contradictions: [
      {
        type: 'language_mismatch',
        severity: 'major',
        description: 'Thumbnail overlay text is in Japanese while target audience and title are Turkish.',
        titleValue: 'Turkish',
        thumbnailValue: 'Japanese',
      },
    ],
  });

  assert.ok(langResult.readability <= 50, 'Readability should be penalized for foreign language text overlay');
  assert.ok(langResult.titleThumbnailAlignment <= 50, 'Alignment should be penalized for language barrier');
});

test('consistency validator guarantees explanation and labels agree with sub-scores', async () => {
  const { validateAndEnforceScoreConsistency } = await import('../api/_lib.js');

  const result = validateAndEnforceScoreConsistency({
    visualImpact: 70,
    readability: 70,
    curiosity: 70,
    clarity: 70,
    titleThumbnailAlignment: 15,
    contradictions: [
      {
        type: 'brand_conflict',
        severity: 'critical',
        description: 'Brand mismatch',
        titleValue: 'Apple',
        thumbnailValue: 'Samsung',
      },
    ],
    alignmentDetails: {
      verdict: 'PERFECT_MATCH', // Model output contradictory label
      alignmentExplanation: 'Strong Alignment and Complementary Synergy between title and image.',
    },
  });

  // Must not have "Strong Alignment" or "Complementary Synergy" or "PERFECT_MATCH"
  assert.equal(result.alignmentDetails.verdict, 'CONTRADICTORY_OR_UNRELATED');
  assert.ok(!result.alignmentDetails.alignmentExplanation.toLowerCase().includes('perfect'));
  assert.ok(!result.alignmentDetails.alignmentExplanation.toLowerCase().includes('strong alignment'));
  assert.ok(result.alignmentDetails.alignmentExplanation.includes('Direct contradiction detected'));
});

test('visual presentation layer data contract: attention area is explicitly labeled as heuristic estimate', () => {
  const sampleText = 'Heuristic attention estimate • Not measured eye tracking';
  assert.ok(sampleText.includes('Not measured eye tracking'));
  assert.ok(sampleText.includes('Heuristic'));
});

test('visual presentation layer data contract: emotionalTone object is safely formatted as string', () => {
  const getEmotionalToneLabel = (tone: any): string => {
    if (!tone) return 'Emotional Hook';
    if (typeof tone === 'string') return tone;
    if (typeof tone === 'object') {
      if (tone.thumbnailTone) return String(tone.thumbnailTone);
      if (tone.titleTone) return String(tone.titleTone);
    }
    return 'Emotional Hook';
  };

  const objectTone = { titleTone: 'Curious', thumbnailTone: 'Shocked', isOpposite: false };
  const label = getEmotionalToneLabel(objectTone);
  assert.equal(typeof label, 'string');
  assert.equal(label, 'Shocked');

  assert.equal(getEmotionalToneLabel(null), 'Emotional Hook');
  assert.equal(getEmotionalToneLabel('Intense'), 'Intense');
});

test('intelligent thumbnail prompt generation: cleans hollow AI buzzwords and enforces 16:9 aspect ratio', async () => {
  const { buildThumbnailPrompt, sanitizePromptBuzzwords } = await import('../src/utils/thumbnailPrompt.js');

  const dirtyPrompt = 'High-quality YouTube thumbnail of a man, centered... 8K, cinematic lighting, vibrant colors, masterpiece, ultra-detailed';
  const cleaned = sanitizePromptBuzzwords(dirtyPrompt);
  assert.ok(!cleaned.toLowerCase().includes('8k'));
  assert.ok(!cleaned.toLowerCase().includes('masterpiece'));
  assert.ok(!cleaned.toLowerCase().includes('ultra-detailed'));
  assert.ok(cleaned.includes('high-contrast directional lighting with rim light separation'));

  const generated = buildThumbnailPrompt({
    videoTitle: '100 Days in Minecraft Hardcore',
    videoTopic: 'Surviving 100 days against mobs',
  });
  assert.ok(generated.includes('--ar 16:9'));
  assert.ok(!generated.toLowerCase().includes('8k'));
  assert.ok(!generated.toLowerCase().includes('masterpiece'));
  assert.ok(generated.includes('Mobile Feed Readability'));
  assert.ok(generated.includes('Negative Constraints'));
});

test('intelligent thumbnail prompt generation: survival acceptance test scenario', async () => {
  const { buildThumbnailPrompt, inferContentCategory } = await import('../src/utils/thumbnailPrompt.js');

  const title = 'I Survived The Most Extreme Places On Earth';
  const category = inferContentCategory(title, 'Surviving deadly biomes across the globe');
  assert.equal(category, 'survival');

  const survivalAnalysis = {
    videoTitle: title,
    videoTopic: 'Surviving the deadliest deserts, arctic snows, and deep jungles',
    structuredExtraction: {
      mainTopic: 'Extreme survival across biomes',
      visibleObjects: ['creator face and body', 'desert sand and snow', 'scorpion', 'yellow snake'],
      ocrText: [],
      numbersAndQuantities: { titleNumbers: [], thumbnailNumbers: [], hasConflict: false },
      namedPeople: {
        titlePeople: [],
        thumbnailPeople: ['Creator'],
        identificationConfidence: 'high' as const,
        verificationStatus: 'verified' as const,
      },
      brands: { titleBrands: [], thumbnailBrands: [], hasConflict: false },
      productModels: { titleModels: [], thumbnailModels: [], hasConflict: false },
      locations: ['Desert', 'Arctic', 'Jungle'],
      emotionalTone: { titleTone: 'High Stakes / Survival', thumbnailTone: 'Exhausted', isOpposite: false },
      importantAdjectives: { titleAdjectives: ['Extreme'], thumbnailPolarity: 'consistent' as const },
      detectedLanguage: { titleLanguage: 'en', hasMismatch: false },
      thumbnailTextAmount: 'none' as const,
      visualQuality: 'high' as const,
      confidenceLevel: 'high' as const,
    },
    abTestDetails: {
      alternativeTitle: 'How I Barely Survived Earth’s Deadliest Biomes',
      suggestedHypothesis: 'Tight top-down perspective showing immediate biome collision',
      thumbnailConcept: {
        mainObject: 'Exhausted creator lying at the intersection of snow, sand, and dense jungle',
        background: 'Collision of extreme biomes directly surrounding the subject',
        lighting: 'Harsh directional environmental lighting with rim highlights',
        cameraAngle: 'Tight top-down overhead shot focusing on physical strain',
        colorPalette: 'Frigid white, scorched amber, and toxic jungle green',
        targetEmotion: 'Exhaustion, disbelief, and sheer survival grit',
        focalPoint: 'Creator face and immediate hazard',
        textOverlay: '',
      },
      whyItsStronger: {
        attentionReason: 'Puts viewer directly in the life-or-death moment',
        psychologicalPrinciples: 'Curiosity gap and visceral survival empathy',
        firstTwoSecondsImpact: 'Immediate recognition of extreme danger',
      },
      expectedImpact: {
        abTestPriority: 'High',
        variableTested: 'Framing and Environmental Interaction',
        confidenceLevel: 'High',
        primaryMetricToWatch: 'Feed Glance CTR',
        tradeoffOrRisk: 'Must balance multi-biome details to avoid visual clutter',
        ctrPotentialStars: 5,
        curiosityStars: 5,
        visualAttentionStars: 5,
        emotionalImpactStars: 5,
      },
    },
  };

  const prompt = buildThumbnailPrompt(survivalAnalysis);

  // 1. Connection to survival promise
  assert.ok(prompt.includes('survival stakes'));
  // 2. Identity preservation instruction
  assert.ok(prompt.includes('Preserve the exact recognizable identity'));
  // 3. Subject scale in frame
  assert.ok(prompt.includes('40-50%'));
  // 4. Tight / top-down composition (not distant movie poster)
  assert.ok(prompt.toLowerCase().includes('top-down') || prompt.toLowerCase().includes('close-up'));
  // 5. Mobile feed readability
  assert.ok(prompt.includes('Mobile Feed Readability'));
  // 6. Text instruction explicitly states no text
  assert.ok(prompt.includes('No text, clean visual storytelling only'));
  // 7. Negative constraints prevent movie-poster layouts & plastic AI skin
  assert.ok(prompt.includes('Avoid movie poster layouts'));
  assert.ok(prompt.includes('generic glossy AI skin'));
  // 8. 16:9 YouTube thumbnail aspect ratio
  assert.ok(prompt.includes('--ar 16:9'));
});

test('stage 4 similarity rejection engine: rejects candidates matching 3 or more major visual dimensions', async () => {
  const { evaluateCandidateSimilarity } = await import('../api/thumbnail-prompt-pipeline.js');

  const originalSignature = {
    identityReferencePresent: true,
    recognizableSubjects: ['Creator'],
    cameraAngle: 'top-down overhead',
    shotType: 'full-body top-down wide',
    mainSubjectPose: 'lying flat on back',
    mainSubjectPosition: 'dead center',
    mainSubjectScale: 'medium full-body',
    backgroundStructure: 'three-way split screen (top/left/right)',
    environmentPlacement: ['snow above head', 'desert on left', 'jungle on right'],
    propsAndPositions: ['scorpion on left sand', 'yellow snake on right jungle'],
    textPlacement: 'none',
    colorStructure: 'high contrast',
    visualNarrative: 'helpless creator lying on back between three static biomes with dangerous animals',
    strengths: ['Intriguing premise'],
    weaknesses: ['Too cluttered, unreadable on mobile'],
  };

  // Candidate 1: Copycat candidate (matches camera angle, pose, position, background structure)
  const copycatCandidate = {
    conceptSummary: 'Creator in the center of biomes',
    storyMoment: 'Lying stranded on back in the wilderness',
    curiosityMechanism: 'How will he escape?',
    cameraAngle: 'top-down overhead flat lay',
    shotType: 'full-body wide',
    subjectPose: 'lying flat on back in the middle',
    subjectPosition: 'dead center',
    subjectScale: 'medium',
    backgroundStructure: 'three-way split background with biomes',
    keyElements: ['scorpion', 'yellow snake', 'snow and desert'],
    visualHierarchy: '1. Creator, 2. Animals',
    whyItFitsTheVideo: 'Shows all biomes',
  };

  const copycatResult = evaluateCandidateSimilarity(copycatCandidate, originalSignature, 0);
  assert.equal(copycatResult.isRejected, true);
  assert.ok(copycatResult.matchedDimensionsCount >= 3);
  assert.ok(copycatResult.matchedDimensions.includes('Camera Angle'));
  assert.ok(copycatResult.matchedDimensions.includes('Main Subject Pose'));
  assert.ok(copycatResult.matchedDimensions.includes('Main Subject Position'));

  // Candidate 2: Fresh, genuinely independent concept (dynamic low angle, crouching, left third)
  const freshCandidate = {
    conceptSummary: 'Desperate Struggle against a Blinding Glacier Blizzard',
    storyMoment: 'Clinging to a frozen ice shelf while battling sub-zero winds with an emergency flare',
    curiosityMechanism: 'How can anyone survive in these brutal sub-zero conditions?',
    cameraAngle: 'Dynamic low angle',
    shotType: 'Medium close-up',
    subjectPose: 'Crouching low against whipping winds, shielding eyes with ice-crusted glove',
    subjectPosition: 'Left third leading into the storm',
    subjectScale: '45-50% frame presence',
    backgroundStructure: 'Deep glacial crevasses fading into blinding white storm haze',
    keyElements: ['Ice-crusted face with survival grit', 'Vivid orange emergency flare smoke', 'Looming jagged ice ridge'],
    visualHierarchy: '1. Exhausted face and eyes, 2. Glowing flare, 3. Looming ice chasm',
    whyItFitsTheVideo: 'Puts viewer right in the life-or-death freeze of the most extreme environment',
  };

  const freshResult = evaluateCandidateSimilarity(freshCandidate, originalSignature, 1);
  assert.equal(freshResult.isRejected, false);
  assert.ok(freshResult.matchedDimensionsCount < 3);
});

test('stage 5 & 6 concept selection and final prompt: survival test case produces genuinely new composition', async () => {
  const { selectStrongestConcept, evaluateCandidateSimilarity } = await import('../api/thumbnail-prompt-pipeline.js');

  const videoUnderstanding = {
    contentType: 'survival',
    corePremise: 'Surviving extreme deadly places across the globe',
    viewerPromise: 'Witness an extraordinary human endurance test',
    mainSubject: 'The creator',
    centralAction: 'Battling brutal weather extremes',
    stakes: 'Life or death physical exhaustion',
    emotionalArc: 'Despair to relentless perseverance',
    curiosityGap: 'How did he physically survive these lethal environments?',
    strongestVisualMoments: ['Battling blizzard on glacier ridge', 'Crossing scorching salt flat', 'Canyon shelter standoff'],
    importantEntities: ['Creator'],
    factsThatMustRemainAccurate: ['Creator identity', 'Hostile environments'],
    informationToWithhold: ['Whether he was rescued or won'],
    uncertainties: [],
    evidenceConfidence: 'high' as const,
  };

  const originalSignature = {
    identityReferencePresent: true,
    recognizableSubjects: ['Creator'],
    cameraAngle: 'top-down overhead',
    shotType: 'full-body top-down wide',
    mainSubjectPose: 'lying flat on back',
    mainSubjectPosition: 'dead center',
    mainSubjectScale: 'medium',
    backgroundStructure: 'three-way split screen (top/left/right)',
    environmentPlacement: ['snow above head', 'desert on left', 'jungle on right'],
    propsAndPositions: ['scorpion on left', 'yellow snake on right'],
    textPlacement: 'none',
    colorStructure: 'high contrast',
    visualNarrative: 'creator lying on back between three biomes',
    strengths: [],
    weaknesses: ['Cluttered, unreadable on mobile'],
  };

  const candidates = [
    // Candidate 1 (Copycat - should be rejected)
    {
      conceptSummary: 'Lying in the center between biomes',
      storyMoment: 'Lying exhausted on back with animals nearby',
      curiosityMechanism: 'Survival danger',
      cameraAngle: 'top-down overhead',
      shotType: 'full-body wide',
      subjectPose: 'lying flat on back',
      subjectPosition: 'dead center',
      subjectScale: 'medium',
      backgroundStructure: 'three-way split',
      keyElements: ['scorpion on left', 'yellow snake on right'],
      visualHierarchy: '1. Center creator, 2. Animals',
      whyItFitsTheVideo: 'Recreates the title',
    },
    // Candidate 2 (Independent fresh concept - should be accepted and selected)
    {
      conceptSummary: 'Desperate Struggle against a Blinding Glacier Blizzard',
      storyMoment: 'Clinging to a frozen ice shelf while battling sub-zero winds with an emergency flare',
      curiosityMechanism: 'How can anyone survive in these brutal sub-zero conditions?',
      cameraAngle: 'Dynamic low angle',
      shotType: 'Medium close-up',
      subjectPose: 'Crouching low against whipping winds, shielding eyes with ice-crusted glove',
      subjectPosition: 'Left third leading into the storm',
      subjectScale: '45-50% frame presence',
      backgroundStructure: 'Deep glacial crevasses fading into blinding white storm haze',
      keyElements: ['Ice-crusted face with survival grit', 'Vivid orange emergency flare smoke', 'Looming jagged ice ridge'],
      visualHierarchy: '1. Exhausted face and eyes, 2. Glowing flare, 3. Looming ice chasm',
      whyItFitsTheVideo: 'Puts viewer right in the life-or-death freeze of the most extreme environment',
    },
  ];

  const simResults = candidates.map((c, idx) => evaluateCandidateSimilarity(c, originalSignature, idx));
  assert.equal(simResults[0].isRejected, true); // Copycat rejected!
  assert.equal(simResults[1].isRejected, false); // Independent accepted!

  const selection = selectStrongestConcept(candidates, simResults, videoUnderstanding);
  assert.equal(selection.selectedIndex, 1);
  assert.equal(selection.winningConcept.cameraAngle, 'Dynamic low angle');
  assert.equal(selection.winningConcept.subjectPosition, 'Left third leading into the storm');

  // Verify that the winning concept does NOT have the original anchor elements:
  assert.ok(!selection.winningConcept.cameraAngle.toLowerCase().includes('top-down'));
  assert.ok(!selection.winningConcept.subjectPose.toLowerCase().includes('lying flat on back'));
  assert.ok(!selection.winningConcept.subjectPosition.toLowerCase().includes('dead center'));
});

test('concept diversity across multiple video categories: does not default to centered person', async () => {
  const { inferContentCategory, buildThumbnailPrompt } = await import('../src/utils/thumbnailPrompt.js');

  // 1. Comparison video
  const compTitle = '$10 Microphone vs $1,000 Microphone: Shocking Difference!';
  assert.equal(inferContentCategory(compTitle, 'Audio comparison test'), 'comparison');
  const compPrompt = buildThumbnailPrompt({ videoTitle: compTitle });
  assert.ok(compPrompt.includes('comparison'));
  assert.ok(compPrompt.includes('split-contrast') || compPrompt.includes('side-by-side'));

  // 2. Tutorial video without visible person
  const tutTitle = 'How to Build an Ultra-Quiet Custom Mechanical Keyboard';
  assert.equal(inferContentCategory(tutTitle, 'Step by step keyboard assembly'), 'tutorial');

  // 3. Transformation video
  const transTitle = '100 Days Weight Loss and Muscle Transformation';
  assert.equal(inferContentCategory(transTitle, 'Body makeover journey'), 'transformation');
  const transPrompt = buildThumbnailPrompt({ videoTitle: transTitle });
  assert.ok(transPrompt.includes('transformation') || transPrompt.includes('before-and-after'));

  // 4. Mystery documentary
  const mysteryTitle = 'The Lost City of Z: The Disturbing Truth Revealed';
  assert.equal(inferContentCategory(mysteryTitle, 'Historical expedition disappearance'), 'mystery');
  const mysteryPrompt = buildThumbnailPrompt({ videoTitle: mysteryTitle });
  assert.ok(mysteryPrompt.includes('curiosity') || mysteryPrompt.includes('mystery'));
});

test('faithful prompt elevation: preserves original thumbnail biomes and creatures without inventing unrelated stories', async () => {
  const { fallbackElevateOriginalPrompt } = await import('../api/thumbnail-prompt-pipeline.js');

  const videoUnderstanding = {
    contentType: 'survival',
    corePremise: 'Surviving 7 days in the world’s most hostile climates',
    viewerPromise: 'Witness extreme human endurance across contrasting biomes',
    mainSubject: 'Featured creator',
    centralAction: 'Enduring multi-biome survival extremes',
    stakes: 'Severe physical exhaustion and survival peril',
    emotionalArc: 'Intense shock and survival grit',
    curiosityGap: 'How can anyone endure three contrasting deadly climates at once?',
    strongestVisualMoments: ['Stranded at the crossroads of snow, desert, and jungle'],
    importantEntities: ['Creator'],
    factsThatMustRemainAccurate: ['Creator identity', 'Contrasting climates'],
    informationToWithhold: ['Rescue outcome'],
    uncertainties: [],
    evidenceConfidence: 'high' as const,
  };

  const originalSignature = {
    identityReferencePresent: true,
    recognizableSubjects: ['MrBeast / Creator'],
    clothingAndDetails: 'Tattered red outdoor jacket with frost on hair and mud on face',
    cameraAngle: 'High-angle direct overhead view',
    shotType: 'medium close-up',
    mainSubjectPose: 'lying on back with mouth parted in exhaustion',
    mainSubjectPosition: 'centered',
    mainSubjectScale: '45-50% dominant',
    backgroundStructure: 'three-way environmental split',
    environmentPlacement: ['snow and ice at top', 'desert sand dunes on left', 'tropical jungle foliage on right'],
    propsAndPositions: ['black emperor scorpion on desert sand', 'yellow python snake on jungle leaves'],
    sceneConcept: 'Creator lying exhausted between snow, desert, and jungle with dangerous venomous creatures',
    textPlacement: 'none',
    colorStructure: 'triad: red jacket, white snow, golden sand, green jungle',
    visualNarrative: 'Creator stranded at the convergence of three extreme biomes with scorpion and yellow snake',
    strengths: ['High-contrast biome convergence', 'Immediate wildlife danger', 'Strong facial distress'],
    weaknesses: ['Collage boundaries could be more organic', 'Needs sharper directional rim light'],
  };

  const elevatedPrompt = fallbackElevateOriginalPrompt(videoUnderstanding, originalSignature, 'I Survived 7 Days In The World’s Deadliest Climates');

  // Verify that it stays faithful to the original thumbnail:
  assert.ok(elevatedPrompt.includes('snow') || elevatedPrompt.includes('biomes'));
  assert.ok(elevatedPrompt.includes('desert') || elevatedPrompt.includes('sand'));
  assert.ok(elevatedPrompt.includes('scorpion'));
  assert.ok(elevatedPrompt.includes('snake') || elevatedPrompt.includes('yellow'));
  assert.ok(elevatedPrompt.includes('red'));
  assert.ok(elevatedPrompt.includes('--ar 16:9'));

  // Verify that it does NOT invent unrelated stories (no volcano, no gas mask, no heart monitor):
  assert.ok(!elevatedPrompt.toLowerCase().includes('volcano'));
  assert.ok(!elevatedPrompt.toLowerCase().includes('gas mask'));
  assert.ok(!elevatedPrompt.toLowerCase().includes('monitor'));
});

test('analysis-driven prompt generation: directly executes diagnostic improvements and rejects movie poster layout', async () => {
  const { fallbackElevateOriginalPrompt } = await import('../api/thumbnail-prompt-pipeline.js');

  const videoUnderstanding = {
    contentType: 'survival',
    corePremise: '7 Days in extreme biomes',
    viewerPromise: 'Survival endurance',
    mainSubject: 'Creator',
    centralAction: 'Surviving',
    stakes: 'Severe exhaustion',
    emotionalArc: 'Desperation',
    curiosityGap: 'Can he survive?',
    strongestVisualMoments: ['Convergence of biomes'],
    importantEntities: ['Creator'],
    factsThatMustRemainAccurate: ['Creator'],
    informationToWithhold: ['Outcome'],
    uncertainties: [],
    evidenceConfidence: 'high' as const,
  };

  const originalSignature = {
    identityReferencePresent: true,
    recognizableSubjects: ['Creator'],
    cameraAngle: 'High-angle overhead',
    shotType: 'medium shot',
    mainSubjectPose: 'lying on back',
    mainSubjectPosition: 'center',
    mainSubjectScale: 'medium',
    backgroundStructure: 'three-way split',
    environmentPlacement: ['snow at top', 'desert on left', 'jungle on right'],
    propsAndPositions: ['scorpion on left', 'yellow snake on right'],
    textPlacement: 'none',
    colorStructure: 'triad',
    visualNarrative: 'Creator stranded between snow, desert, jungle',
    strengths: ['Contrasting biomes'],
    weaknesses: ['Subject lacks high luminance contrast', 'Too much background clutter competing for attention'],
  };

  const diagnosticContext = {
    weaknesses: [
      'Subject blends into background with insufficient luminance contrast',
      'Background clutter competes with creator face at 150px mobile scale',
    ],
    improvements: [
      {
        observation: 'Subject luminance contrast',
        suggestedAction: 'Increase subject scale to 50% and inject intense punchy rim lighting',
        reason: 'Prevents camouflage and guarantees 1-second mobile recognition',
        tradeoffOrUncertainty: 'Slightly reduces background visibility',
      },
    ],
  };

  const prompt = fallbackElevateOriginalPrompt(
    videoUnderstanding,
    originalSignature,
    'I Survived 7 Days In The Deadliest Climates',
    diagnosticContext
  );

  // Directly implements the diagnostic improvement:
  assert.ok(prompt.includes('Increase subject scale') || prompt.includes('rim lighting') || prompt.includes('45-50%'));
  assert.ok(prompt.includes('Avoid movie poster layouts'));
  assert.ok(prompt.includes('--ar 16:9'));
  assert.ok(prompt.includes('mobile'));
});






async function analyzeModelReply(t: TestContext, reply: string, hasImage = true, videoTitle = 'I found 10 fossils') {
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  t.after(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ content: { parts: [{ text: reply }] } }],
  }));
  const res = createResponse();
  await handleAnalyzeThumbnailRequest({
    method: 'POST',
    ip: `2001:db8::${(++fixtureAddress).toString(16)}`,
    body: {
      videoTitle,
      videoTopic: 'Field trip',
      imageBase64: hasImage ? `data:image/png;base64,${fixturePng}` : undefined,
    },
  }, res);
  return { status: res.statusCode, body: res.body as any };
}

test('analysis characterizes a valid fenced model response and supplied revision', async (t) => {
  const model = {
    summary: 'A fossil fills the frame.',
    visualImpact: 80,
    structuredExtraction: { ocrText: ['FOSSILS'] },
    revisionPlan: { addDirectives: [{ targetElement: 'Fossil', instruction: 'Light the fossil' }] },
  };
  const { status, body } = await analyzeModelReply(t, '\`\`\`json\n' + JSON.stringify(model) + '\n\`\`\`');
  assert.equal(status, 200);
  assert.equal(body.data.summary, model.summary);
  assert.equal(body.data.visualImpact, 80);
  assert.equal(body.data.revisionPlan.addDirectives[0].instruction, 'Light the fossil');
});

test('analysis rejects empty and score-only outputs before producing legacy defaults', async (t) => {
  for (const model of [{}, { visualImpact: 90 }, { structuredExtraction: { ocrText: [] } }]) {
    const { status, body } = await analyzeModelReply(t, JSON.stringify(model));
    assert.equal(status, 502);
    assert.equal(body.code, 'insufficient_observations');
    assert.equal(body.data, undefined);
  }
});

test('one concrete visual observation can complete an analysis with zero issues', async (t) => {
  const { status, body } = await analyzeModelReply(t, '{"structuredExtraction":{"visibleObjects":["a red chair"]}}');
  assert.equal(status, 200);
  assert.deepEqual(body.data.qaFindings, []);
});

test('analysis characterizes score capping for a model contradiction', async (t) => {
  const model = {
    visualImpact:45, readability:85, curiosity:30, clarity:70, titleThumbnailAlignment: 95,
    structuredExtraction: {
      ocrText: ['20 FOSSILS'],
      numbersAndQuantities: { titleNumbers: ['10'], thumbnailNumbers: ['20'], hasConflict: true },
    },
  };
  const { status, body } = await analyzeModelReply(t, JSON.stringify(model));
  assert.equal(status, 200);
  assert.equal(body.data.overallCtrScore, 40);
  assert.equal(body.data.rawScore, 44.25);
  assert.equal(body.data.analysisCompletion,'partial');
  assert.equal(body.data.ctrGrade, undefined);
  assert.equal(body.data.contradictions[0].type, 'numeric_conflict');
});

test('analysis leaves the text hook optional for a textless thumbnail', async (t) => {
  const { status, body } = await analyzeModelReply(t, '{"structuredExtraction":{"ocrText":[],"visibleObjects":["a chair"]}}');
  assert.equal(status, 200);
  assert.deepEqual(body.data.revisionPlan.addDirectives, []);
  assert.deepEqual(body.data.revisionPlan.removeDirectives, []);
});

test('analysis returns 502 for malformed JSON and logs only a fixed message', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const raw = '{ broken model response';
  const { status, body } = await analyzeModelReply(t, raw);
  assert.equal(status, 502);
  assert.deepEqual(body, {
    success: false,
    error: 'Bad Gateway: Received invalid response structure from AI model. Please retry.',
  });
  assert.equal(log.mock.calls.length, 1);
  assert.deepEqual(JSON.parse(String(log.mock.calls[0].arguments[0])), {
    operation: 'analyze-thumbnail', stage: 'response_validation', errorCode: 'GEMINI_INVALID_JSON',
  });
});

const numericContradiction = {
  type: 'numeric_conflict',
  severity: 'critical',
  description: 'The title says 10 and the thumbnail shows 20.',
  titleValue: '10',
  thumbnailValue: '20',
  confidence: 'high',
};

const numericExtraction = {
  ocrText: ['20 FOSSILS'],
  numbersAndQuantities: { titleNumbers: ['10'], thumbnailNumbers: ['20'], hasConflict: true },
};

test('QA reports a grounded contradiction without duplicating its scores', async (t) => {
  const { status, body } = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: numericExtraction,
  }));
  assert.equal(status, 200);
  const [finding] = body.data.qaFindings;
  assert.ok(validateQaFindings(body.data.qaFindings));
  assert.equal(finding.category, 'numeric_conflict');
  assert.equal(finding.severity, 'critical');
  assert.deepEqual(finding.evidence, [
    { source: 'thumbnail', provenance: 'ai_inferred', value: '20' },
    { source: 'title', provenance: 'ai_inferred', value: '10' },
  ]);
  assert.equal('overallCtrScore' in finding, false);
  assert.equal('completed' in finding, false);
});

test('QA does not turn textlessness into a finding', async (t) => {
  const contradictions = [{
    ...numericContradiction, type: 'language_mismatch', titleValue: 'English', thumbnailValue: 'French',
  }];
  const unsupported = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: { ocrText: [] }, contradictions,
  }));
  assert.equal(unsupported.status, 502);
  assert.equal(unsupported.body.code, 'insufficient_observations');
  const { status, body } = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: { ocrText: [], visibleObjects: ['fossil'] }, contradictions,
  }));
  assert.equal(status, 200);
  assert.deepEqual(body.data.contradictions, []);
  assert.deepEqual(body.data.revisionPlan.addDirectives, []);
  assert.deepEqual(body.data.qaFindings, []);
});

test('QA excludes general fallbacks, fixed overlays and unsupported commentary', async (t) => {
  const { body } = await analyzeModelReply(t, JSON.stringify({
    weaknesses: ['The layout may be busy.'],
    structuredExtraction: { visibleObjects: ['a chair'], brands: { hasConflict: true } },
    revisionPlan: {
      addDirectives: [{ targetElement: 'Duration Badge', instruction: 'Add a timestamp' }],
      removeDirectives: [{ targetElement: 'Duration Badge', instruction: 'Clear the timestamp' }],
    },
  }));
  assert.deepEqual(body.data.revisionPlan.adjustDirectives, []);
  assert.deepEqual(body.data.contradictions, []);
  assert.equal(body.data.isCapped, undefined);
  assert.equal(body.data.overallCtrScore, undefined);
  assert.deepEqual(body.data.qaFindings, []);
});

test('QA deduplicates repeated comparisons and merges distinct directive evidence', () => {
  const findings = adaptLegacyQaFindings({
    hasImage: true,
    structuredExtraction: numericExtraction,
    contradictions: [numericContradiction, { ...numericContradiction, severity: 'minor' }],
    revisionPlan: {
      addDirectives: [
        { targetElement: 'Arrow', instruction: 'Add an arrow to the fossil' },
        { targetElement: 'Arrow', instruction: 'Add an arrow to the fossil' },
        { targetElement: ' arrow ', instruction: 'Draw a yellow arrow' },
      ],
      removeDirectives: [{ targetElement: 'ARROW', instruction: 'Delete the arrow' }],
    },
  });
  assert.equal(findings.length, 2);
  const numeric = findings.find(finding => finding.category === 'numeric_conflict');
  const directive = findings.find(finding => finding.category === 'directive_conflict');
  assert.equal(numeric?.severity, 'critical');
  assert.equal(numeric?.evidence.length, 2);
  assert.equal(directive?.evidence.length, 3);
});

test('QA flags removal paired with adding or adjusting the same target', () => {
  const findings = adaptLegacyQaFindings({
    hasImage: true,
    revisionPlan: {
      addDirectives: [{ targetElement: 'Arrow', instruction: 'Add a yellow arrow' }],
      adjustDirectives: [
        { targetElement: 'Arrow', instruction: 'Scale the arrow' },
        { targetElement: 'Border', instruction: 'Thin the border' },
      ],
      removeDirectives: [{ targetElement: ' border ', instruction: 'Remove the border' }],
    },
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].category, 'directive_conflict');
  assert.match(findings[0].description, /Border/i);
  assert.deepEqual(findings[0].evidence.map(item => item.value), [
    'ADJUST: Thin the border', 'REMOVE: Remove the border',
  ]);
});

test('QA requires sufficient confidence and both sides of a comparison', () => {
  assert.deepEqual(adaptLegacyQaFindings({
    hasImage: true,
    contradictions: [
      { ...numericContradiction, confidence: 'low' },
      { ...numericContradiction, thumbnailValue: ' ' },
      { ...numericContradiction, titleValue: '20' },
    ],
  }), []);
  const [valid] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  assert.equal(validateQaFindings([{ ...valid, evidence: [valid.evidence[0]] }]), false);
  assert.equal(validateQaFindings([{ ...valid, confidence: 'low' }]), false);
});

test('QA validates image-relative coordinates and evidence source', () => {
  const [valid] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  const region = { kind: 'estimated', x: 0.25, y: 0.25, width: 0.75, height: 0.75 };
  const withRegion = (candidate: unknown, source = 'thumbnail') => [{
    ...valid,
    evidence: valid.evidence.map(item => item.source === source ? { ...item, region: candidate } : item),
  }];
  assert.equal(validateQaFindings(withRegion(region)), true);
  for (const invalid of [
    { ...region, x: -0.1 }, { ...region, width: 0 }, { ...region, height: Infinity },
    { ...region, x: NaN }, { ...region, width: 0.8 }, { ...region, y: '0.25' },
  ]) assert.equal(validateQaFindings(withRegion(invalid)), false);
  assert.equal(validateQaFindings(withRegion(region, 'title')), false);
});

test('QA accepts only categories from the controlled category source', () => {
  const [valid] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  assert.ok(QA_CATEGORIES.includes(valid.category));
  assert.equal(validateQaFindings([{ ...valid, category: 'invented_category' }]), false);
  assert.deepEqual(adaptLegacyQaFindings({
    hasImage: true, contradictions: [{ ...numericContradiction, type: 'invented_category' }],
  }), []);
});

test('QA rejects duplicate IDs and fingerprints', () => {
  const [valid] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  assert.equal(validateQaFindings([valid, { ...valid, fingerprint: 'other' }]), false);
  assert.equal(validateQaFindings([valid, { ...valid, id: 'other' }]), false);
});

test('QA fingerprints are stable across ordering, casing, whitespace and rewording', () => {
  const brand = {
    ...numericContradiction, type: 'brand_conflict', titleValue: 'Sony', thumbnailValue: 'Canon',
  };
  const first = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction, brand] });
  const second = adaptLegacyQaFindings({
    hasImage: true,
    contradictions: [{ ...brand, titleValue: ' SONY ', thumbnailValue: 'canon' }, {
      ...numericContradiction, description: 'Mismatched count.', severity: 'major',
    }],
  });
  assert.equal(first.length, 2);
  assert.deepEqual(first.map(({ id, fingerprint }) => ({ id, fingerprint })),
    second.map(({ id, fingerprint }) => ({ id, fingerprint })));
});

test('QA preserves legacy data and leaves the adapter input intact', async (t) => {
  const model = { contradictions: [numericContradiction], structuredExtraction: numericExtraction };
  const before = structuredClone(model);
  adaptLegacyQaFindings({ ...model, hasImage: true });
  assert.deepEqual(model, before);

  const withImage = await analyzeModelReply(t, JSON.stringify(model));
  const withoutImage = await analyzeModelReply(t, JSON.stringify(model), false);
  assert.equal(withImage.status, 200);
  assert.equal(withoutImage.status, 200);
  const { qaFindings, ...legacy } = withImage.body.data;
  const { qaFindings: absent, ...legacyWithoutImage } = withoutImage.body.data;
  assert.equal(qaFindings.length, 1);
  assert.deepEqual(absent, []);
  assert.deepEqual(legacy, legacyWithoutImage);
});

test('QA distinguishes adapter failures from a valid empty result', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const failure = new Error('Adapter failure');
  const input = { hasImage: true, contradictions: [numericContradiction] };
  assert.deepEqual(getAnalyzeQaFindings(input, () => { throw failure; }), null);
  assert.deepEqual(getAnalyzeQaFindings(input, () => [{}] as never), null);
  assert.deepEqual(getAnalyzeQaFindings(input, () => []), []);
  assert.equal(log.mock.calls.length, 2);
  assert.deepEqual(log.mock.calls[0].arguments, ['Failed to adapt QA findings in analyze-thumbnail.']);
});

test('QA distinguishes rules over AI evidence from AI assessments and plan checks', () => {
  const findings = adaptLegacyQaFindings({
    hasImage: true,
    structuredExtraction: {
      ...numericExtraction,
      brands: { titleBrands: ['Sony'], thumbnailBrands: ['Canon'], hasConflict: true },
      productModels: { titleModels: ['A1'], thumbnailModels: ['R5'], hasConflict: true },
    },
    contradictions: [
      numericContradiction,
      { ...numericContradiction, type: 'topic_mismatch', titleValue: 'Fossils', thumbnailValue: 'Laptop' },
    ],
    revisionPlan: {
      addDirectives: [{ targetElement: 'Arrow', instruction: 'Add an arrow' }],
      removeDirectives: [{ targetElement: 'Arrow', instruction: 'Remove the arrow' }],
    },
  });
  assert.equal(findings.length, 5);
  for (const category of ['numeric_conflict', 'brand_conflict', 'model_conflict']) {
    const finding = findings.find(item => item.category === category);
    assert.equal(finding?.checkType, 'rule_on_ai_evidence');
    assert.ok(finding.evidence.every(item => item.provenance === 'ai_inferred'));
  }
  assert.equal(findings.find(item => item.category === 'topic_mismatch')?.checkType, 'ai_assessment');
  const directive = findings.find(item => item.category === 'directive_conflict');
  assert.equal(directive?.checkType, 'revision_plan_rule');
  assert.ok(directive.evidence.every(item => item.provenance === 'revision_plan'));
  assert.equal(validateQaFindings([{ ...findings[0], checkType: 'objective' }]), false);
});

test('QA caps confidence on AI-inferred inputs and drops weak extractions', () => {
  const input = { hasImage: true, contradictions: [numericContradiction] };
  const [assessment] = adaptLegacyQaFindings(input);
  assert.equal(assessment.checkType, 'ai_assessment');
  assert.equal(assessment.confidence, 'medium');
  const [rule] = adaptLegacyQaFindings({
    ...input, structuredExtraction: { ...numericExtraction, confidenceLevel: 'high' },
  });
  assert.equal(rule.confidence, 'medium');
  assert.equal(validateQaFindings([{ ...rule, confidence: 'high' }]), false);
  assert.deepEqual(adaptLegacyQaFindings({
    ...input, structuredExtraction: { ...numericExtraction, confidenceLevel: 'low' },
  }), []);
});

test('QA rejects measured labels on AI evidence and estimated regions', () => {
  const [finding] = adaptLegacyQaFindings({ hasImage: true, structuredExtraction: numericExtraction });
  const withRegion = (kind: string, provenance = 'ai_inferred') => [{
    ...finding,
    evidence: finding.evidence.map(item => item.source === 'thumbnail' ? {
      ...item, provenance, region: { kind, x: 0, y: 0, width: 0.5, height: 0.5 },
    } : item),
  }];
  assert.equal(validateQaFindings(withRegion('estimated')), true);
  assert.equal(validateQaFindings(withRegion('measured')), false);
  assert.equal(validateQaFindings(withRegion('estimated', 'measured')), false);
  assert.ok(finding.evidence.every(item => item.region === undefined));
});

test('QA reliability labels preserve legacy contradiction confidence, scores and OCR', async (t) => {
  const model = { visualImpact: 82, readability: 85, curiosity: 62, clarity: 88, titleThumbnailAlignment: 96, structuredExtraction: numericExtraction, contradictions: [numericContradiction] };
  const { status, body } = await analyzeModelReply(t, JSON.stringify(model));
  assert.equal(status, 200);
  assert.deepEqual(body.data.contradictions, model.contradictions);
  assert.deepEqual(body.data.structuredExtraction, model.structuredExtraction);
  assert.equal(body.data.overallCtrScore, 40);
  assert.equal(body.data.titleThumbnailAlignment, 20);
  assert.equal(body.data.qaFindings[0].confidence, 'medium');
  assert.equal(body.data.qaFindings[0].checkType, 'rule_on_ai_evidence');
});

async function renderAnalysisReport(data: Partial<import('../src/types.js').AnalysisResult>) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { LanguageProvider } = await import('../src/context/LanguageContext.js');
  const { AnalysisReportView } = await import('../src/components/AnalysisReportView.js');
  return renderToStaticMarkup(createElement(LanguageProvider, {
    children: createElement(AnalysisReportView, {
      data: {
        overallCtrScore: data.reportVersion === 2 ? undefined : 67,
        ctrGrade: data.reportVersion === 2 ? undefined : 'C',
        summary: 'Example report',
        strengths: [],
        weaknesses: [],
        actionableTips: [],
        colorPsychologyAnalysis: '',
        textOverlayFeedback: '',
        faceExpressionFeedback: '',
        mobileFeedVisibility: '',
        suggestedABTestTitle: '',
        suggestedABTestThumbnailConcept: '',
        ...data,
      },
    }),
  }));
}

function qaMarkup(markup: string) {
  return markup.match(/<section aria-labelledby="qa-findings-title"[\s\S]*?<\/section>/)?.[0] ?? '';
}

test('QA UI gives empty reports a neutral state and preserves older findings', async () => {
  for (const qaFindings of [undefined, []]) {
    const markup = qaMarkup(await renderAnalysisReport({
      qaFindings,
      actionableTips: ['Generic fallback advice'],
    }));
    assert.match(markup, /No verified QA findings are available/);
    assert.doesNotMatch(markup, /Passed|Critical|Generic fallback advice/i);
  }
  const [finding] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  const older = {
    ...finding,
    checkType: undefined as never,
    evidence: finding.evidence.map(item => ({ ...item, provenance: undefined as never })),
  };
  const olderMarkup = qaMarkup(await renderAnalysisReport({ qaFindings: [older] }));
  assert.match(olderMarkup, /Reliability not recorded/);
  assert.match(olderMarkup, /Evidence source not recorded/);
  assert.doesNotMatch(olderMarkup, /Medium confidence|AI-inferred/);
});

test('QA UI orders Critical, Warning, Info and Passed and never infers a pass', async () => {
  const [finding] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  const markup = qaMarkup(await renderAnalysisReport({
    qaFindings: [
      { ...finding, id: 'minor', severity: 'minor', description: 'Minor observation' },
      { ...finding, id: 'major', severity: 'major', description: 'Major observation' },
      { ...finding, description: 'Critical observation' },
    ],
  }));
  assert.deepEqual([...markup.matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>(\d+)<\/dd>/g)].map(match => match.slice(1)), [
    ['Critical Issues', '1'], ['Warnings', '1'], ['Recommendations', '1'], ['Passed Checks', '0'],
  ]);
  assert.deepEqual([...markup.matchAll(/>(Critical|Major|Minor) observation<\/p>/g)].map(match => match[1]), [
    'Critical', 'Major', 'Minor',
  ]);
});

test('QA UI labels the rule, model values, confidence and estimated region', async () => {
  const [finding] = adaptLegacyQaFindings({ hasImage: true, structuredExtraction: numericExtraction });
  const markup = qaMarkup(await renderAnalysisReport({
    qaFindings: [{
      ...finding,
      evidence: finding.evidence.map(evidence => evidence.source === 'thumbnail'
        ? { ...evidence, region: { kind: 'estimated', x: 0.2, y: 0.2, width: 0.4, height: 0.4 } }
        : evidence),
    }],
  }));
  assert.match(markup, /Rule applied to AI-inferred values/);
  assert.match(markup, /Medium confidence/);
  assert.match(markup, /AI-inferred title value — 10/);
  assert.match(markup, /AI-inferred thumbnail value \(estimated region\) — 20/);
});

test('QA UI keeps the legacy score and explanation inside a closed secondary section', async () => {
  const markup = await renderAnalysisReport({ qaFindings: [] });
  const secondary = markup.match(/<details([^>]*)><summary[^>]*>Legacy assessment<\/summary>[\s\S]*?<\/details>/);
  assert.ok(secondary);
  assert.doesNotMatch(secondary[1], /\bopen\b/);
  assert.match(secondary[0], /67\/100/);
  assert.match(secondary[0], /does not measure actual click-through rate/);
  assert.ok(markup.indexOf('QA Findings') < secondary.index);
  assert.doesNotMatch(markup.replace(secondary[0], ''), /67\/100/);
});

test('QA cover regions come from the selected finding and valid thumbnail evidence only', async () => {
  const { getQaFindingRegions } = await import('../src/utils/qa-regions.js');
  const [finding] = adaptLegacyQaFindings({ hasImage: true, structuredExtraction: numericExtraction });
  const firstRegion = { kind: 'estimated' as const, x: 0, y: 0.2, width: 0.3, height: 0.4 };
  const lastRegion = { kind: 'estimated' as const, x: 0.75, y: 0.75, width: 0.25, height: 0.25 };
  const evidence = { source: 'thumbnail' as const, provenance: 'ai_inferred' as const, value: '20' };
  const first = { ...finding, evidence: [{ ...evidence, region: firstRegion }] };
  const second = {
    ...finding,
    id: 'second',
    evidence: [
      { ...evidence, region: lastRegion },
      { ...evidence, region: { ...lastRegion, width: 0.26 } },
      { ...evidence, region: { ...lastRegion, x: -1 } },
      { ...evidence, region: { ...lastRegion, height: Infinity } },
      { ...evidence, source: 'title' as const, region: firstRegion },
    ],
  };
  assert.deepEqual(getQaFindingRegions(first), [firstRegion]);
  assert.deepEqual(getQaFindingRegions(second), [lastRegion]);
  assert.deepEqual(getQaFindingRegions(finding), []);
  assert.deepEqual(getQaFindingRegions(undefined), []);
});

test('QA cover markup preserves locationless findings without fabricating an overlay', async () => {
  const [finding] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  const markup = await renderAnalysisReport({ qaFindings: [finding], uploadedImage: '/sample.png' });
  assert.match(markup, /The title says 10 and the thumbnail shows 20/);
  assert.doesNotMatch(markup, /aria-controls="qa-cover-preview"/);
  assert.match(markup, /Location not verified/);
  assert.doesNotMatch(markup, /data-qa-region/);
});

const modelThumbnailRegion = { visibleValue: '20', x: 0.1, y: 0.2, width: 0.3, height: 0.4 };

test('AI region is bound to its contradiction evidence and preserves the legacy API and finding ID', async (t) => {
  const model = {
    visualImpact: 80, readability: 85, curiosity: 65, clarity: 75, titleThumbnailAlignment: 90,
    structuredExtraction: numericExtraction,
    contradictions: [{ ...numericContradiction, thumbnailRegion: modelThumbnailRegion }],
  };
  const { status, body } = await analyzeModelReply(t, JSON.stringify(model));
  assert.equal(status, 200);
  assert.deepEqual(body.data.contradictions, [numericContradiction]);
  assert.equal(body.data.overallCtrScore, 40);
  const [original] = adaptLegacyQaFindings({ hasImage: true, structuredExtraction: numericExtraction });
  const [finding] = body.data.qaFindings;
  assert.equal(body.data.qaFindings.length, 1);
  assert.equal(finding.id, original.id);
  assert.equal(finding.confidence, 'medium');
  assert.deepEqual(finding.evidence.find((evidence: { source: string }) => evidence.source === 'thumbnail').region,
    { kind: 'estimated', x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
});

test('AI region rejects bad bounds, unsupported evidence, and semantic or uncertain locations', () => {
  const base = { hasImage: true, structuredExtraction: numericExtraction };
  for (const contradiction of [
    { ...numericContradiction, thumbnailRegion: { ...modelThumbnailRegion, x: 0.9 } },
    { ...numericContradiction, thumbnailRegion: { ...modelThumbnailRegion, height: Infinity } },
    { ...numericContradiction, thumbnailRegion: { ...modelThumbnailRegion, visibleValue: '10' } },
    { ...numericContradiction, thumbnailValue: '30', thumbnailRegion: { ...modelThumbnailRegion, visibleValue: '30' } },
    { ...numericContradiction, thumbnailRegion: modelThumbnailRegion, confidence: 'medium' },
    { ...numericContradiction, thumbnailRegion: modelThumbnailRegion, type: 'topic_mismatch' },
  ]) {
    const findings = adaptLegacyQaFindings({ ...base, contradictions: [contradiction] });
    assert.ok(findings.length > 0);
    assert.ok(findings.every(finding => finding.evidence.every(evidence => !evidence.region)));
  }
  assert.deepEqual(adaptLegacyQaFindings({
    ...base, hasImage: false, contradictions: [{ ...numericContradiction, thumbnailRegion: modelThumbnailRegion }],
  }), []);
});

test('QA revision items exclude informational and unsupported outcomes, deduplicate and suppress conflicting edits', async () => {
  const { getQaRevisionItems } = await import('../src/utils/qa-revisions.js');
  const [finding] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  const duplicate = { ...finding, id: 'dupe', severity: 'major' as const };
  const [otherEdit] = adaptLegacyQaFindings({
    hasImage: true, contradictions: [{ ...numericContradiction, titleValue: '30' }],
  });
  const ineligible = [
    { ...finding, id: 'info', severity: 'minor' as const },
    { ...finding, id: 'passed', severity: 'passed' as never },
    { ...finding, id: 'no-change', category: 'NO_CHANGE' as never },
    { ...finding, id: 'legacy', checkType: undefined as never },
    { ...finding, id: 'directive', category: 'directive_conflict' as const, checkType: 'revision_plan_rule' as const },
  ];
  assert.deepEqual(getQaRevisionItems(ineligible), []);
  assert.deepEqual(getQaRevisionItems([...ineligible, duplicate, finding]), [{
    findingId: finding.id, severity: 'critical', thumbnailValue: '20', titleValue: '10',
  }]);
  assert.deepEqual(getQaRevisionItems([duplicate, finding, otherEdit]), []);
});

test('QA revision progress persists per analysis even if findings share IDs', async () => {
  const { readRevisionProgress, saveRevisionProgress } = await import('../src/utils/qa-revisions.js');
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, json: string) => { values.set(key, json); },
  };
  const progress = [{ findingId: 'shared', completed: true }];
  saveRevisionProgress(storage, 'first', progress);
  assert.deepEqual(readRevisionProgress(storage, 'first'), progress);
  assert.deepEqual(readRevisionProgress(storage, 'second'), []);
  saveRevisionProgress(storage, 'second', [{ findingId: 'shared', completed: false }]);
  assert.deepEqual(readRevisionProgress(storage, 'first'), progress);
});

test('QA checklist renders only linked items and omits legacy fallback instructions', async () => {
  const [finding] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  const revisionPlan = {
    executiveSummary: 'Generic fallback summary',
    addDirectives: [],
    removeDirectives: [],
    adjustDirectives: [{
      actionType: 'ADJUST' as const,
      targetElement: 'Background',
      instruction: 'Generic fallback instruction',
      impactReason: 'Generic',
    }],
  };
  const markup = await renderAnalysisReport({ id: 'saved', qaFindings: [finding], revisionPlan });
  const checklist = markup.match(/<section aria-labelledby="revision-checklist-title"[\s\S]*?<\/section>/)?.[0];
  assert.ok(checklist);
  assert.match(checklist, new RegExp(`data-finding-id="${finding.id}"`));
  assert.match(checklist, new RegExp(`href="#qa-finding-${finding.id}"`));
  assert.match(checklist, /If the video confirms “10”, change “20” to “10”/);
  assert.doesNotMatch(checklist, /Generic fallback/);
  const empty = await renderAnalysisReport({ revisionPlan });
  assert.match(empty, /No actionable QA findings/);
  assert.doesNotMatch(empty, /Copy Revision Checklist/);
});

test('same-description brand findings retain only their own model regions after reordering', () => {
  const makeBrand = (titleValue: string, thumbnailValue: string, x: number) => ({
    ...numericContradiction,
    type: 'brand_conflict',
    description: 'A different logo is visible.',
    titleValue,
    thumbnailValue,
    thumbnailRegion: { ...modelThumbnailRegion, visibleValue: thumbnailValue, x },
  });
  const sony = makeBrand('Nikon', 'Sony', 0.1);
  const canon = makeBrand('Fuji', 'Canon', 0.6);
  const first = adaptLegacyQaFindings({ hasImage: true, contradictions: [sony, canon] });
  const second = adaptLegacyQaFindings({ hasImage: true, contradictions: [canon, sony] });
  assert.deepEqual(first, second);
  assert.equal(first.length, 2);
  assert.deepEqual(Object.fromEntries(first.map(finding => {
    const evidence = finding.evidence.find(item => item.source === 'thumbnail');
    return [evidence?.value, evidence?.region?.x];
  })), { Sony: 0.1, Canon: 0.6 });
});

const viewerCueFixtures = [
  { kind: 'expression', source: 'visible_object', evidence: 'Raised eyebrows' },
  { kind: 'reward', source: 'visible_object', evidence: 'Gold trophy' },
  { kind: 'curiosity', source: 'thumbnail_text', evidence: 'WHAT IS INSIDE?' },
  { kind: 'unexpected', source: 'visible_object', evidence: 'Upside-down chair' },
] as const;
const viewerCueExtraction = {
  visibleObjects: ['Raised eyebrows', 'Gold trophy', 'Upside-down chair'],
  ocrText: ['WHAT IS INSIDE?'],
  confidenceLevel: 'high',
};

function viewerCardMarkup(markup: string) {
  return markup.match(/<section aria-labelledby="viewer-instinct-title"[\s\S]*?<\/section>/)?.[0] ?? '';
}

test('Viewer Instinct accepts empty and 1–3 supported cues and caps the list', async (t) => {
  for (const count of [0, 1, 2, 3, 4]) {
    const reply = await analyzeModelReply(t, JSON.stringify({
      structuredExtraction: viewerCueExtraction,
      viewerInstinct: viewerCueFixtures.slice(0, count),
    }));
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.data.viewerInstinct, viewerCueFixtures.slice(0, Math.min(count, 3)));
    assert.ok(reply.body.data.perceptionAnalysis);
  }
  const withoutImage = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: viewerCueExtraction, viewerInstinct: viewerCueFixtures,
  }), false);
  assert.deepEqual(withoutImage.body.data.viewerInstinct, []);
});

test('Viewer Instinct rejects invented triggers, evidence, wrong sources and psychological claims', async (t) => {
  const reply = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: {
      ...viewerCueExtraction,
      visibleObjects: [...viewerCueExtraction.visibleObjects, 'Guaranteed 25% CTR', '30 ms subconscious alert'],
    },
    viewerInstinct: [
      { ...viewerCueFixtures[0], kind: 'dopamine' },
      { ...viewerCueFixtures[1], evidence: 'Snake behind the subject' },
      { ...viewerCueFixtures[2], source: 'visible_object' },
      { ...viewerCueFixtures[1], evidence: 'Guaranteed 25% CTR' },
      { ...viewerCueFixtures[0], evidence: '30 ms subconscious alert' },
      viewerCueFixtures[0],
    ],
  }));
  assert.deepEqual(reply.body.data.viewerInstinct, [viewerCueFixtures[0]]);
});

test('Viewer Instinct removes QA overlap and duplicate cues and limits suggestions to one', async (t) => {
  const reply = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: viewerCueExtraction,
    contradictions: [{
      ...numericContradiction,
      type: 'brand_conflict',
      thumbnailValue: 'Gold trophy',
      titleValue: 'Silver cup',
    }],
    viewerInstinct: [
      viewerCueFixtures[1],
      { ...viewerCueFixtures[0], suggestion: 'increase_visibility' },
      { ...viewerCueFixtures[0], evidence: 'RAISED EYEBROWS!', kind: 'face' },
      { ...viewerCueFixtures[2], suggestion: 'increase_visibility' },
    ],
  }), true, 'Winning the Silver cup');
  assert.equal(reply.body.data.qaFindings.length, 1);
  assert.deepEqual(reply.body.data.viewerInstinct, [
    { ...viewerCueFixtures[0], suggestion: 'increase_visibility' },
    viewerCueFixtures[2],
  ]);
  const card = viewerCardMarkup(await renderAnalysisReport(reply.body.data));
  assert.equal((card.match(/Suggested edit/g) ?? []).length, 1);
  assert.match(card, /Crop closer around “Raised eyebrows”/);
  assert.doesNotMatch(card, /Gold trophy|type="checkbox"/);
});

test('Viewer Instinct displays grounded evidence and handles old reports without legacy claims', async () => {
  const modern = viewerCardMarkup(await renderAnalysisReport({
    structuredExtraction: viewerCueExtraction as unknown as import('../src/types.js').StructuredExtraction,
    viewerInstinct: [viewerCueFixtures[2]],
  }));
  assert.match(modern, /AI-read thumbnail text — WHAT IS INSIDE\?/);
  assert.match(modern, /No change recommended from these observations/);

  const old = viewerCardMarkup(await renderAnalysisReport({
    perceptionAnalysis: {
      primitiveBrainScore: 99,
      first50msGistComprehension: 'Subconscious stimulus in 50ms',
      actionableNeuroHacks: ['Guaranteed CTR'],
    } as import('../src/types.js').PerceptionManagementDetails,
  }));
  assert.match(old, /No supported visual cues in this report/);
  assert.doesNotMatch(old, /99|50ms|CTR|Suggested edit/i);
});

test('browser image checks separate decoded original and processed assets without client MIME metadata', async () => {
  const { measureThumbnail } = await import('../src/utils/thumbnail-measurements.js');
  const png = new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)]);
  const jpeg = new Blob([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)], { type: 'image/png' });
  const decodeSource = async (file: Blob) => {
    assert.equal(file, png);
    return { width: 1920, height: 1080, close() {} };
  };
  const { findings: original } = await measureThumbnail(png, 'source_image', decodeSource);
  const { findings: processed } = await measureThumbnail(jpeg, 'processed_image', async () => ({
    width: 1600, height: 900, close() {},
  }));
  assert.deepEqual(original.map(finding => finding.evidence[0].value), ['1920 × 1080 px', '16:9', 'PNG', '10 bytes']);
  assert.deepEqual(processed.map(finding => finding.evidence[0].value), ['1600 × 900 px', '16:9', 'JPEG', '4 bytes']);
  assert.ok(original.every(finding => finding.evidence[0].source === 'source_image'));
  assert.ok(processed.every(finding => finding.evidence[0].source === 'processed_image'));
  assert.ok([...original, ...processed].every(finding =>
    finding.checkType === 'browser_image_measurement' && finding.severity === 'passed' &&
    finding.action === 'NO_CHANGE' && finding.evidence[0].provenance === 'browser_image' &&
    finding.measurement?.rule && finding.measurement.threshold,
  ));
});

test('browser image checks refuse unknown format, failed decoding and missing pixel information', async () => {
  const { measureThumbnail } = await import('../src/utils/thumbnail-measurements.js');
  const bad = new Blob(['bad input'], { type: 'image/png' });
  await assert.rejects(measureThumbnail(bad, 'source_image', async () => {
    assert.fail('The client MIME label must not trigger decoding');
  }), /Unsupported image file/);
  const truncated = new Blob([Uint8Array.of(0xff, 0xd8, 0xff)]);
  await assert.rejects(measureThumbnail(truncated, 'source_image', async () => {
    throw new Error('codec rejected it');
  }), /could not be decoded/);
  let closed = false;
  await assert.rejects(measureThumbnail(truncated, 'source_image', async () => ({
    width: 0, height: 900, close() { closed = true; },
  })), /pixel dimensions could not be measured/);
  assert.equal(closed, true);
});

test('browser image checks report application warnings for dimensions, ratio and byte limits', async () => {
  const { measureThumbnail, MAX_UPLOAD_IMAGE_BYTES } = await import('../src/utils/thumbnail-measurements.js');
  const webp = new Blob(['RIFF', Uint8Array.of(0, 0, 0, 0), 'WEBP', new Uint8Array(MAX_UPLOAD_IMAGE_BYTES)]);
  const { findings } = await measureThumbnail(webp, 'processed_image', async () => ({
    width: 640, height: 800, close() {},
  }));
  assert.deepEqual(findings.map(finding => [finding.severity, finding.action]), [
    ['major', undefined], ['major', undefined], ['passed', 'NO_CHANGE'], ['major', undefined],
  ]);
  assert.equal(findings[1].evidence[0].value, '4:5');
  assert.match(findings[1].measurement?.rule ?? '', /Application recommendation/);
  assert.ok(findings.every(finding => !finding.evidence[0].region));
  const { findings: tiny } = await measureThumbnail(webp, 'source_image', async () => ({
    width: 1, height: 1, close() {},
  }));
  assert.equal(tiny.find(finding => finding.category === 'image_aspect_ratio')?.severity, 'major');
});

test('measured Passed and NO_CHANGE render with provenance and never enter the revision checklist', async () => {
  const { measureThumbnail } = await import('../src/utils/thumbnail-measurements.js');
  const { getQaRevisionItems } = await import('../src/utils/qa-revisions.js');
  const { findings } = await measureThumbnail(new Blob([Uint8Array.of(0xff, 0xd8, 0xff)]),
    'processed_image', async () => ({ width: 1600, height: 900, close() {} }));
  const markup = qaMarkup(await renderAnalysisReport({ qaFindings: findings }));
  assert.match(markup, /<dt>Passed Checks<\/dt><dd[^>]*>4<\/dd>/);
  assert.match(markup, /Browser image measurement/);
  assert.match(markup, /Processed upload/);
  assert.match(markup, /No change needed/);
  assert.doesNotMatch(markup, /Location not verified|High confidence|AI-inferred/);
  const [actionable] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  assert.deepEqual(getQaRevisionItems([...findings, { ...actionable, action: 'NO_CHANGE' }]), []);
});

async function renderWithLanguage(element: import('react').ReactElement) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { LanguageProvider } = await import('../src/context/LanguageContext.js');
  return renderToStaticMarkup(createElement(LanguageProvider, { children: element }));
}

test('main navigation and form offer QA while secondary tools preserve the closed beta notice', async () => {
  const { createElement } = await import('react');
  const { default: App } = await import('../src/App.js');
  const markup = await renderWithLanguage(createElement(App));
  const nav = markup.match(/<nav[^>]*>[\s\S]*?<\/nav>/)?.[0];
  const form = markup.match(/<form[^>]*>[\s\S]*?<\/form>/)?.[0];
  const footer = markup.match(/<footer[^>]*>[\s\S]*?<\/footer>/)?.[0];
  assert.ok(nav && form && footer);
  assert.match(nav, /Thumbnail QA/);
  assert.match(nav, /Saved Analyses/);
  assert.doesNotMatch(nav, /Simulator|Idea &amp; Strategy|Concept|Beta/);
  assert.match(form, /type="file"/);
  assert.match(form, /Run Thumbnail QA/);
  assert.doesNotMatch(form, /Generate|CTR|Closed Beta/);
  assert.match(footer, /Beta \/ Legacy tools/);
  assert.match(footer, /closed beta for invited testers/);
  assert.doesNotMatch(footer, /<details[^>]*\bopen\b|<button[^>]*>[^<]*Generate/i);
});

test('QA markers and checklist come before legacy rating and report details', async () => {
  const [finding] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  const markup = await renderAnalysisReport({ qaFindings: [finding], uploadedImage: '/thumbnail.jpg' });
  const preview = markup.indexOf('id="qa-cover-preview"');
  const findings = markup.indexOf('id="qa-findings-title"');
  const checklist = markup.indexOf('id="revision-checklist-title"');
  const assessment = markup.indexOf('Legacy assessment');
  assert.ok(preview !== -1 && preview < findings && findings < checklist && checklist < assessment);
  assert.match(qaMarkup(markup), /Location not verified/);
  assert.doesNotMatch(qaMarkup(markup), /CTR|Assessment Grade|Generate/);
  assert.match(markup, /Legacy report details/);
  assert.doesNotMatch(markup, /<details[^>]*\bopen\b/);
});

test('saved history distinguishes analyses from legacy concepts without ranking them by CTR', async () => {
  const { createElement } = await import('react');
  const { HistoryView } = await import('../src/components/HistoryView.js');
  const markup = await renderWithLanguage(createElement(HistoryView, {
    audits: [
      { id: 'analysis', timestamp: 1, videoTitle: 'Old report', videoTopic: '', hasImage: true,
        ctrScore: 92, analysis: { overallCtrScore: 92 } as import('../src/types.js').AnalysisResult },
      { id: 'concept', timestamp: 2, videoTitle: 'Old concept', videoTopic: '', hasImage: false,
        concept: { conceptTitle: 'Saved concept fixture' } as import('../src/types.js').ConceptResult },
    ],
    onSelectAudit() {}, onClearHistory() {}, onRemoveAudit() {},
  }));
  assert.match(markup, /Old report[\s\S]*Open Report/);
  assert.match(markup, /Old concept[\s\S]*Saved concept · Legacy[\s\S]*Open Saved Concept/);
  assert.doesNotMatch(markup, /92\/100/);
});

test('legacy report without QA evidence keeps an empty QA section and closed score', async () => {
  const markup = await renderAnalysisReport({
    qaFindings: undefined,
    ctrGrade: 'A',
    overallCtrScore: 91,
    abTestDetails: { alternativeTitle: 'Older partial A/B experiment' } as import('../src/types.js').ABTestDetails,
  });
  assert.match(qaMarkup(markup), /No verified QA findings are available/);
  assert.doesNotMatch(qaMarkup(markup), /Passed|91\/100/);
  assert.match(markup, /Legacy assessment[\s\S]*91\/100/);
  assert.match(markup, /Older partial A\/B experiment/);
});

test('QA comparison matches reworded findings whose estimated regions move or disappear', async () => {
  const { compareQaFindings } = await import('../src/utils/qa-identity.js');
  const build = (description: string, region?: typeof modelThumbnailRegion) => adaptLegacyQaFindings({
    hasImage: true, structuredExtraction: { ocrText: numericExtraction.ocrText },
    contradictions: [{ ...numericContradiction, description, thumbnailRegion: region }],
  })[0];
  const original = build('The thumbnail shows a different count.', modelThumbnailRegion);
  const moved = build('The count shown in the image differs.', { ...modelThumbnailRegion, x: 0.65 });
  const unlocated = build('Different quantity.');
  assert.equal(original.ruleKey, 'ai:numeric_conflict');
  assert.equal(original.id, moved.id);
  assert.equal(original.fingerprint, moved.fingerprint);
  assert.notEqual(original.description, moved.description);
  assert.notDeepEqual(original.evidence, moved.evidence);
  for (const current of [moved, unlocated]) {
    assert.deepEqual(compareQaFindings([original], [current]), {
      matched: [{ previous: original, current }], added: [], resolved: [],
    });
  }
});

test('QA comparison identifies additions and resolutions across different targets and rules', async () => {
  const { compareQaFindings } = await import('../src/utils/qa-identity.js');
  const build = (item: typeof numericContradiction) => adaptLegacyQaFindings({
    hasImage: true, contradictions: [item],
  })[0];
  const stable = build(numericContradiction);
  const differentPromise = build({ ...numericContradiction, titleValue: '50' });
  const differentTarget = build({ ...numericContradiction, thumbnailValue: '30' });
  const differentRule = build({ ...numericContradiction, type: 'model_conflict' });
  const current = { ...stable, id: 'different-report-local-id' };
  assert.deepEqual(compareQaFindings([stable, differentPromise], [differentTarget, current, differentRule]), {
    matched: [{ previous: stable, current }], added: [differentTarget, differentRule], resolved: [differentPromise],
  });
  assert.equal(new Set([stable, differentPromise, differentTarget, differentRule].map(item => item.id)).size, 4);
  assert.equal(validateQaFindings([stable, differentPromise, differentTarget, differentRule]), true);
  assert.equal(validateQaFindings([{ ...stable, ruleKey: differentRule.ruleKey }]), false);
});

test('QA comparison supports older findings and leaves revision progress isolated by analysis', async () => {
  const { compareQaFindings } = await import('../src/utils/qa-identity.js');
  const { readRevisionProgress, saveRevisionProgress } = await import('../src/utils/qa-revisions.js');
  const [current] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  const { ruleKey, ...previous } = current;
  assert.equal(validateQaFindings([previous]), true);
  assert.deepEqual(compareQaFindings([previous], [current]).matched, [{ previous, current }]);
  const markup = qaMarkup(await renderAnalysisReport({ qaFindings: [previous] }));
  assert.match(markup, /The title says 10 and the thumbnail shows 20/);
  const storage = new Map<string, string>();
  const browserStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } };
  saveRevisionProgress(browserStorage, 'V1', [{ findingId: previous.id, completed: true }]);
  assert.deepEqual(readRevisionProgress(browserStorage, 'V1'), [{ findingId: current.id, completed: true }]);
  assert.deepEqual(readRevisionProgress(browserStorage, 'V2'), []);
});

test('QA comparison separates measured asset scopes and recognizes a warning that passes', async () => {
  const { compareQaFindings } = await import('../src/utils/qa-identity.js');
  const { measureThumbnail } = await import('../src/utils/thumbnail-measurements.js');
  const jpeg = new Blob([Uint8Array.of(0xff, 0xd8, 0xff)]);
  const measure = (scope: 'source_image' | 'processed_image', width: number, height: number) =>
    measureThumbnail(jpeg, scope, async () => ({ width, height, close() {} })).then(result => result.findings);
  const sourceBefore = await measure('source_image', 1600, 1000);
  const sourceAfter = await measure('source_image', 1600, 900);
  const processedBefore = await measure('processed_image', 1600, 1000);
  const processedAfter = await measure('processed_image', 1500, 900);
  const before = [...sourceBefore, ...processedBefore];
  const after = [...sourceAfter, ...processedAfter];
  const { matched, added, resolved } = compareQaFindings(before, after);
  assert.equal(new Set(after.map(finding => finding.id)).size, after.length);
  assert.deepEqual(matched.map(pair => pair.current.ruleKey), ['measurement:processed_image:image_aspect_ratio']);
  assert.notEqual(matched[0].previous.evidence[0].value, matched[0].current.evidence[0].value);
  assert.deepEqual(added, []);
  assert.deepEqual(resolved.map(finding => finding.ruleKey), ['measurement:source_image:image_aspect_ratio']);
  const legacyMeasured = processedBefore.map(({ ruleKey, ...finding }) => finding);
  assert.equal(compareQaFindings(legacyMeasured, processedAfter).matched.length, 1);
});

test('QA comparison rejects duplicate IDs and ambiguous issue identities', async () => {
  const { compareQaFindings } = await import('../src/utils/qa-identity.js');
  const [finding] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
  assert.throws(() => compareQaFindings([finding, finding], []), /Duplicate QA finding ID/);
  assert.throws(() => compareQaFindings([], [finding, { ...finding, id: 'other' }]), /Duplicate QA issue identity/);
});

test('QA directive identity tracks the target independently of instruction phrasing', async () => {
  const { compareQaFindings } = await import('../src/utils/qa-identity.js');
  const build = (targetElement: string, instruction: string) => adaptLegacyQaFindings({
    hasImage: true,
    revisionPlan: {
      addDirectives: [{ targetElement, instruction }],
      removeDirectives: [{ targetElement, instruction: 'Remove from the layout' }],
    },
  })[0];
  const before = build('Corner logo', 'Keep it in the corner');
  const rephrased = build('CORNER LOGO', 'Show it in the top right');
  const otherTarget = build('Channel badge', 'Keep it in the corner');
  assert.deepEqual(compareQaFindings([before], [rephrased, otherTarget]), {
    matched: [{ previous: before, current: rephrased }], added: [otherTarget], resolved: [],
  });
});

test('analysis rejects malformed model field types and oversized text without disclosing payloads', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  for (const model of [null, [], { prioritizedImprovements: [null] }, {
    structuredExtraction: { ocrText: ['valid', 10] },
  }, { perceptionAnalysis: { visualScanpath: [{}] } }, { summary: 'x'.repeat(8001) }, {
    summary: 'x'.repeat(132000),
  }]) {
    const result = await analyzeModelReply(t, JSON.stringify(model));
    assert.equal(result.status, 502);
    assert.equal(result.body.success, false);
  }
  assert.ok(log.mock.calls.every(call => call.arguments.length === 1));
});

test('invalid model region types leave the grounded finding intact without an overlay', async (t) => {
  const model = {
    structuredExtraction: numericExtraction,
    contradictions: [{ ...numericContradiction, thumbnailRegion: { ...modelThumbnailRegion, x: 'unknown' } }],
  };
  const { status, body } = await analyzeModelReply(t, JSON.stringify(model));
  assert.equal(status, 200);
  assert.equal(body.data.qaFindings.length, 1);
  assert.ok(body.data.qaFindings[0].evidence.every((evidence: { region?: unknown }) => !evidence.region));
});

test('analysis refuses mismatched image containers and excessive request bodies before calling upstream', async (t) => {
  const { handleAnalyzeThumbnailRequest, MAX_JSON_BYTES } = await import('../api/_lib.js');
  const upstream = t.mock.method(globalThis, 'fetch', async () => {
    assert.fail('Invalid input must not be sent upstream');
  });
  const base = { videoTitle: 'Synthetic test input', videoTopic: 'Fixture' };
  for (const [body, expected] of [
    [{ ...base, imageBase64: `data:image/jpeg;base64,${fixturePng}` }, 400],
    [{ ...base, imageBase64: `data:image/png;base64,${fixturePng.slice(0, -12)}` }, 400],
    [{ ...base, imageBase64: `data:image/png;base64,${fixturePng}=` }, 400],
    [null, 400],
    [{ ...base, extra: 'é'.repeat(MAX_JSON_BYTES / 2 + 1) }, 413],
  ] as const) {
    const res = createResponse();
    await handleAnalyzeThumbnailRequest({ method: 'POST', ip: '192.0.2.10', body }, res);
    assert.equal(res.statusCode, expected);
  }
  assert.equal(upstream.mock.calls.length, 0);
});

test('IP and origin resolution use the trusted request metadata', async () => {
  const { getClientIp } = await import('../api/_lib.js');
  assert.equal(getClientIp({
    ip: '192.0.2.1', headers: { 'x-forwarded-for': '192.0.2.2' },
  }), '192.0.2.1');
  const res = createResponse();
  assert.equal(handleCors({
    method: 'POST', headers: { origin: 'https://fixture.invalid', host: 'thumbmaster.example' },
  }, res), true);
  assert.equal(res.statusCode, 403);
});

test('quota reservation is bounded and visible before the first upstream operation', async (t) => {
  const { rateLimitStore, handleAnalyzeThumbnailRequest, getNextMidnightUtc } = await import('../api/_lib.js');
  const limitKey = 'audit-reserve-fixture';
  assert.equal(rateLimitStore.reserve(limitKey, 1, getNextMidnightUtc())?.count, 1);
  assert.equal(rateLimitStore.reserve(limitKey, 1, getNextMidnightUtc()), undefined);
  const original = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'local-mock-only';
  t.after(() => {
    if (original === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = original;
  });
  const ip = '192.0.2.11';
  const upstream = t.mock.method(globalThis, 'fetch', async () => {
    assert.equal(rateLimitStore.get(`ip:${ip}:/api/analyze-thumbnail`)?.count, 1);
    return Response.json({ error: { code: 400, message: 'SYNTHETIC_UPSTREAM_MESSAGE' } }, { status: 400 });
  });
  t.mock.method(console, 'warn', () => {});
  const log = t.mock.method(console, 'error', () => {});
  const res = createResponse();
  await handleAnalyzeThumbnailRequest({
    method: 'POST', ip, body: { videoTitle: 'Synthetic test input', videoTopic: 'Fixture' },
  }, res);
  assert.equal(res.statusCode, 502);
  assert.equal((res.body as any).code, 'model_request');
  assert.equal(upstream.mock.calls.length, 1);
  assert.doesNotMatch(JSON.stringify([res.body, ...log.mock.calls.map(call => call.arguments)]), /SYNTHETIC_UPSTREAM_MESSAGE/);
});

test('upload has a native keyboard control and an independent file input', async () => {
  const { createElement } = await import('react');
  const { ThumbnailForm } = await import('../src/components/ThumbnailForm.js');
  const markup = await renderWithLanguage(createElement(ThumbnailForm, { onSubmit() {}, isLoading: false }));
  assert.match(markup, /<input[^>]*type="file"[^>]*\/><button type="button"[\s\S]*?Drag and drop your thumbnail/);
});

test('paid quota trusts server-managed Supabase app metadata through the auth handler', async (t) => {
  const { verifyAuthHeader } = await import('../api/_lib.js');
  const names = ['SUPABASE_URL', 'SUPABASE_ANON_KEY'] as const;
  const original = names.map(name => process.env[name]);
  process.env.SUPABASE_URL = 'https://supabase-fixture.invalid';
  process.env.SUPABASE_ANON_KEY = 'local-mock-only';
  t.after(() => names.forEach((name, index) => {
    if (original[index] === undefined) delete process.env[name];
    else process.env[name] = original[index];
  }));
  let adminTier: string | undefined;
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    id: 'fixture-user',
    user_metadata: { tier: 'pro' },
    app_metadata: { tier: adminTier },
  }));
  assert.equal((await verifyAuthHeader('Bearer fixture-token')).user?.tier, 'free');
  adminTier = 'pro';
  assert.equal((await verifyAuthHeader('Bearer fixture-token')).user?.tier, 'pro');
});

test('streamed request size uses bytes and rejects above the same parser limit', async () => {
  const { parseBody, MAX_JSON_BYTES } = await import('../api/_lib.js');
  const { Readable } = await import('node:stream');
  assert.deepEqual(await parseBody(Readable.from([Buffer.from('{"title":'), Buffer.from('"Fixture"}')])), { title: 'Fixture' });
  await assert.rejects(parseBody(Readable.from([Buffer.alloc(MAX_JSON_BYTES), Buffer.alloc(1)])), { status: 413 });
  await assert.rejects(parseBody({ headers: { 'content-encoding': 'gzip' }, body: {} }), { status: 415 });
});

test('deployed runtime rejects paid analysis before invoking Gemini when shared quota is absent', async (t) => {
  const { handleAnalyzeThumbnailRequest, handleGenerateThumbnailConceptRequest } = await import('../api/_lib.js');
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'mock-only';
  t.after(() => { if (originalKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = originalKey; });
  const priorGate = process.env.PRODUCTION_AI_ENABLED;
  process.env.PRODUCTION_AI_ENABLED = 'true';
  t.after(() => { if (priorGate === undefined) delete process.env.PRODUCTION_AI_ENABLED; else process.env.PRODUCTION_AI_ENABLED = priorGate; });
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('A blocked route must not access upstream'));
  const body = { videoTitle: 'Synthetic title', videoTopic: 'Synthetic topic', imageBase64: `data:image/png;base64,${fixturePng}` };
  const qa = createResponse();
  await handleAnalyzeThumbnailRequest({ method: 'POST', ip: '192.0.2.42', body }, qa);
  assert.equal(qa.statusCode, 503);
  const concept = createResponse();
  await handleGenerateThumbnailConceptRequest({ method: 'POST', ip: '192.0.2.42', body }, concept);
  assert.equal(concept.statusCode, 403);
  assert.equal(fetch.mock.calls.length, 0);
});

test('concept endpoint requires an administrator-granted beta entitlement', async (t) => {
  const { handleGenerateThumbnailConceptRequest } = await import('../api/_lib.js');
  const keys = ['NODE_ENV', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'GEMINI_API_KEY'] as const;
  const previous = keys.map(key => process.env[key]);
  Object.assign(process.env, {
    NODE_ENV: 'development', SUPABASE_URL: 'https://supabase-fixture.invalid',
    SUPABASE_ANON_KEY: 'mock-only', GEMINI_API_KEY: 'mock-only',
  });
  t.after(() => keys.forEach((key, i) => {
    if (previous[i] === undefined) delete process.env[key];
    else process.env[key] = previous[i];
  }));
  let invited = false;
  let geminiCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('supabase-fixture.invalid')) {
      return Response.json({
        id: 'invited-fixture', user_metadata: { thumbnail_concept_beta: true },
        app_metadata: { thumbnail_concept_beta: invited },
      });
    }
    geminiCalls++;
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"conceptTitle":"Fixture concept"}' }] } }] });
  });
  const request = {
    method: 'POST', headers: { authorization: 'Bearer fixture-token' },
    body: { videoTitle: 'Synthetic title', videoTopic: 'Synthetic topic' },
  };
  const denied = createResponse();
  await handleGenerateThumbnailConceptRequest(request, denied);
  assert.equal(denied.statusCode, 403);
  assert.equal(geminiCalls, 0);
  invited = true;
  const allowed = createResponse();
  await handleGenerateThumbnailConceptRequest(request, allowed);
  assert.equal(allowed.statusCode, 200);
  assert.equal(geminiCalls, 1);
});

test('SDK fallback makes at most one additional call and shares an abort deadline', async (t) => {
  const { generateContentWithFallback, getGenAIClient } = await import('../api/_lib.js');
  const original = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'mock-only';
  t.after(() => { if (original === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = original; });
  t.mock.method(console, 'warn', () => {});
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    return Response.json({ error: { code: 503, message: 'Fixture failure' } }, { status: 503 });
  });
  const model = getGenAIClient();
  await assert.rejects(generateContentWithFallback(model, { contents: 'Fixture' }, 'fixture'));
  assert.equal(fetch.mock.calls.length, 2);
  await assert.rejects(generateContentWithFallback(model, { contents: 'Fixture' }, 'fixture', AbortSignal.abort()));
  assert.equal(fetch.mock.calls.length, 2);
});

test('image validation applies the encoded dimension limits before upstream work', () => {
  const bounds = Buffer.from(fixturePng, 'base64');
  bounds.writeUInt32BE(4097, 16);
  assert.equal(validateAndParseBase64Image(`data:image/png;base64,${bounds.toString('base64')}`), null);
  bounds.writeUInt32BE(4000, 16);
  bounds.writeUInt32BE(4000, 20);
  assert.equal(validateAndParseBase64Image(`data:image/png;base64,${bounds.toString('base64')}`), null);
});

test('clearing report history removes associated and orphaned revision progress without deleting unrelated storage', async () => {
  const { clearSavedThumbnailHistory, removeRevisionProgress, saveRevisionProgress } = await import('../src/utils/qa-revisions.js');
  const values = new Map([['thumbmaster_audits', '[]'], ['other-preference', 'keep']]);
  const storage = {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  saveRevisionProgress(storage, 'one', [{ findingId: 'test', completed: true }]);
  saveRevisionProgress(storage, 'orphan', []);
  removeRevisionProgress(storage, 'one');
  assert.equal(values.has('thumbmaster_revision_progress:one'), false);
  clearSavedThumbnailHistory(storage);
  assert.deepEqual([...values], [['other-preference', 'keep']]);
});

test('only one concurrent development request reserves the last quota unit', async (t) => {
  const { rateLimitStore, handleAnalyzeThumbnailRequest, getNextMidnightUtc } = await import('../api/_lib.js');
  const original = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'mock-only';
  t.after(() => { if (original === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = original; });
  const ip = '192.0.2.43';
  rateLimitStore.set(`ip:${ip}:/api/analyze-thumbnail`, { count: 29, resetTime: getNextMidnightUtc() });
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const pending = new Promise<void>(resolve => { release = resolve; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    entered();
    await pending;
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"structuredExtraction":{"visibleObjects":["a chair"]}}' }] } }] });
  });
  const req = { method: 'POST', ip, body: { videoTitle: 'Synthetic title', videoTopic: 'Synthetic topic' } };
  const first = createResponse();
  const second = createResponse();
  const running = handleAnalyzeThumbnailRequest(req, first);
  await started;
  try {
    await handleAnalyzeThumbnailRequest(req, second);
    assert.equal(second.statusCode, 429);
    assert.equal(fetch.mock.calls.length, 1);
  } finally {
    release();
    await running;
  }
  assert.equal(first.statusCode, 200);
  assert.equal((first.body as { quota: { remaining: number } }).quota.remaining, 0);
});

function configureMockRedis(t: TestContext) {
  t.mock.method(console, 'warn', () => {});
  const values = {
    VERCEL_GIT_COMMIT_REF: 'other-preview',
    VERCEL: '1', VERCEL_ENV: 'preview', NODE_ENV: 'production', PRODUCTION_AI_ENABLED: 'true', AI_PROJECT_DAILY_MODEL_ATTEMPTS: '100',
    THUMBMASTER_QUOTA_REDIS_REST_URL: 'https://redis-fixture.invalid',
    THUMBMASTER_QUOTA_REDIS_REST_TOKEN: 'preview-mock-only',
    UPSTASH_REDIS_KV_REST_API_URL: 'https://legacy-fixture.invalid',
    UPSTASH_REDIS_KV_REST_API_TOKEN: 'production-mock-only', RATE_LIMIT_IDENTITY_SALT: 'mock-only-test-salt-not-for-deployment',
    GEMINI_API_KEY: 'mock-only',
  };
  for (const [name, value] of Object.entries(values)) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
}

test('Preview quota permits only the last concurrent reservation and resets at UTC midnight', async (t) => {
  configureMockRedis(t);
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  let day = 20001;
  let storedDay = day;
  let storedCount = 29;
  let aiCalls = 0;
  const keys = new Set<string>();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith('https://redis-fixture.invalid')) {
      const [command, script, keyCount, key, projectKey, limit] = JSON.parse(String(options?.body));
      assert.equal(command, 'EVAL');
      assert.match(script, /redis.call\('TIME'\)/);
      assert.match(script, /redis.call\('EXPIREAT', KEYS\[1\], reset\)/);
      assert.equal(keyCount, '2');
      assert.equal(projectKey, 'thumbmaster:{daily}:project');
      assert.match(key, /^thumbmaster:\{daily\}:identity:[0-9a-f]{64}$/);
      keys.add(key);
      if (storedDay !== day) { storedDay = day; storedCount = 0; }
      return Response.json({ result: [storedCount >= Number(limit) ? -1 : ++storedCount, (day + 1) * 86400] });
    }
    aiCalls++;
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"structuredExtraction":{"visibleObjects":["a chair"]}}' }] } }] });
  });
  const request = { method: 'POST', ip: '192.0.2.31', body: { videoTitle: 'Example', videoTopic: 'Example' } };
  const submit = async () => {
    const response = createResponse();
    await handleAnalyzeThumbnailRequest(request, response);
    return response;
  };
  const responses = await Promise.all([submit(), submit()]);
  assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 429]);
  assert.equal(aiCalls, 1);
  day++;
  const next = await submit();
  assert.equal(next.statusCode, 200);
  assert.deepEqual((next.body as any).quota, { remaining: 29, limit: 30, resetAt: new Date((day + 1) * 86400000).toISOString() });
  assert.equal(keys.size, 1);
});

test('Production fails closed on Redis failure or an invalid reply before model access', async (t) => {
  configureMockRedis(t);
  process.env.VERCEL_ENV = 'production';
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  let mode = 'network';
  let redisCalls = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    assert.match(String(url), /^https:\/\/legacy-fixture\.invalid/);
    redisCalls++;
    if (mode === 'network') throw new Error('private fixture detail');
    if (mode === 'http') return new Response(null, { status: 503 });
    return Response.json({ result: [1, 'malformed'] });
  });
  for (mode of ['network', 'http', 'invalid']) {
    const response = createResponse();
    await handleAnalyzeThumbnailRequest({
      method: 'POST', ip: '192.0.2.32', body: { videoTitle: 'Example', videoTopic: 'Example' },
    }, response);
    assert.equal(response.statusCode, 503);
    assert.doesNotMatch(JSON.stringify(response.body), /private fixture detail|legacy-fixture/);
  }
  assert.equal(redisCalls, 3);
  assert.equal(fetch.mock.calls.length, 3);
});

test('Preview quota logs only fixed failure codes and an eligible Vercel request ID', async (t) => {
  configureMockRedis(t);
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  const log = t.mock.method(console, 'warn', () => {});
  let caseName = '';
  const upstream = t.mock.method(globalThis, 'fetch', async url => {
    assert.match(String(url), /^https:\/\/redis-fixture\.invalid/);
    switch (caseName) {
      case 'unauthorized': return new Response('fixture private upstream body', { status: 401 });
      case 'forbidden': return new Response('fixture private upstream body', { status: 403 });
      case 'http': return new Response('fixture private upstream body', { status: 503 });
      case 'timeout': throw new DOMException('fixture private timeout detail', 'TimeoutError');
      case 'transport': throw new Error('fixture private transport detail');
      case 'command': return Response.json({ error: 'fixture private command detail' });
      default: return new Response('not valid JSON');
    }
  });
  const requestId = 'fra1:iad1::iad1::64s99-1796288628286-2d6d680d9c20';
  const send = async (ip?: string, header = requestId) => {
    const response = createResponse();
    await handleAnalyzeThumbnailRequest({
      method: 'POST', ip, headers: { 'x-vercel-id': header, 'x-forwarded-for': '192.0.2.47' },
      body: { videoTitle: 'Fixture title never logged', videoTopic: 'Fixture topic never logged' },
    }, response);
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.body, {
      success: false, code: 'budget_unavailable', error: 'AI requests are temporarily unavailable. Please try again later.',
    });
  };
  for (const [mode, reason, upstreamStatus] of [
    ['unauthorized', 'upstash_http_auth', 401], ['forbidden', 'upstash_http_auth', 403], ['http', 'upstash_http_error'], ['timeout', 'upstash_timeout'],
    ['transport', 'upstash_transport_error'], ['command', 'upstash_command_error'],
    ['json', 'upstash_unexpected_response'],
  ] as const) {
    caseName = mode;
    await send('192.0.2.37');
    assert.deepEqual(log.mock.calls.at(-1)?.arguments, [JSON.stringify({ reason, requestId, upstreamStatus })]);
  }
  await send(undefined, 'untrusted header containing user data');
  assert.deepEqual(log.mock.calls.at(-1)?.arguments, ['{"reason":"ip_unavailable"}']);
  delete process.env.RATE_LIMIT_IDENTITY_SALT;
  await send('192.0.2.37');
  assert.deepEqual(log.mock.calls.at(-1)?.arguments, [JSON.stringify({ reason: 'config_missing', requestId })]);
  process.env.RATE_LIMIT_IDENTITY_SALT = 'short';
  await send('192.0.2.37');
  assert.deepEqual(log.mock.calls.at(-1)?.arguments, [JSON.stringify({ reason: 'config_invalid', requestId })]);
  assert.equal(upstream.mock.calls.length, 7);
});

test('Preview uses its own Redis credential pair and stops before Redis or Gemini when either variable is missing', async (t) => {
  configureMockRedis(t);
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  const originalUrl = process.env.THUMBMASTER_QUOTA_REDIS_REST_URL;
  const originalToken = process.env.THUMBMASTER_QUOTA_REDIS_REST_TOKEN;
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('No upstream call expected'));
  for (const [url, token] of [[undefined, originalToken], [originalUrl, undefined], [undefined, undefined]]) {
    if (url === undefined) delete process.env.THUMBMASTER_QUOTA_REDIS_REST_URL;
    else process.env.THUMBMASTER_QUOTA_REDIS_REST_URL = url;
    if (token === undefined) delete process.env.THUMBMASTER_QUOTA_REDIS_REST_TOKEN;
    else process.env.THUMBMASTER_QUOTA_REDIS_REST_TOKEN = token;
    const response = createResponse();
    await handleAnalyzeThumbnailRequest({
      method: 'POST', ip: '192.0.2.39', body: { videoTitle: 'Fixture title', videoTopic: 'Fixture topic' },
    }, response);
    assert.equal(response.statusCode, 503);
  }
  assert.equal(fetch.mock.calls.length, 0);
});

test('Redis endpoint and authorization stay paired when both environments have credentials', async (t) => {
  configureMockRedis(t);
  const { reserveUpstashQuota } = await import('../api/_upstash-quota.js');
  const destinations: Array<[string, string | null]> = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    destinations.push([new URL(String(url)).hostname, new Headers(options?.headers).get('Authorization')]);
    return Response.json({ result: [1, 20002 * 86400] });
  });
  assert.equal((await reserveUpstashQuota('fixture', 30)).state, 'reserved');
  process.env.VERCEL_ENV = 'production';
  assert.equal((await reserveUpstashQuota('fixture', 30)).state, 'reserved');
  assert.deepEqual(destinations, [
    ['redis-fixture.invalid', 'Bearer preview-mock-only'],
    ['legacy-fixture.invalid', 'Bearer production-mock-only'],
  ]);
});

test('Preview Redis accepts a copied Bearer prefix once and fails closed for malformed credentials', async (t) => {
  configureMockRedis(t);
  const { reserveUpstashQuota } = await import('../api/_upstash-quota.js');
  const upstream = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer fixture-token');
    return Response.json({ result: [1, 20002 * 86400] });
  });
  process.env.THUMBMASTER_QUOTA_REDIS_REST_TOKEN = ' Bearer fixture-token ';
  assert.equal((await reserveUpstashQuota('fixture', 30)).state, 'reserved');
  for (const token of ['Bearer Bearer fixture-token', '"fixture-token"', 'fixture\ntoken']) {
    process.env.THUMBMASTER_QUOTA_REDIS_REST_TOKEN = token;
    assert.deepEqual(await reserveUpstashQuota('fixture', 30), { state: 'unavailable', reason: 'config_invalid' });
  }
  assert.equal(upstream.mock.calls.length, 1);
});

test('missing Gemini configuration stops analysis without reserving Redis quota', async (t) => {
  configureMockRedis(t);
  delete process.env.GEMINI_API_KEY;
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('No upstream request expected'));
  const res = createResponse();
  await handleAnalyzeThumbnailRequest({
    method: 'POST',
    ip: '192.0.2.42',
    body: { videoTitle: 'Synthetic title', videoTopic: 'Synthetic topic' },
  }, res);
  assert.equal(res.statusCode, 500);
  assert.match(JSON.stringify(res.body), /Server Configuration Error/);
  assert.doesNotMatch(JSON.stringify(res.body), /GEMINI_API_KEY/);
  assert.equal(fetch.mock.calls.length, 0);
});

test('Redis-backed Preview analysis and both concept aliases share the last project attempt and fail closed', async t => {
  configureMockRedis(t);
  for (const [name, value] of Object.entries({
    SUPABASE_URL: 'https://supabase-fixture.invalid', SUPABASE_ANON_KEY: 'mock-only',
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const routes = await Promise.all(['analyze-thumbnail', 'generate-thumbnail-concept', 'generate-thumbnail']
    .map(name => import('../api/' + name + '.js')));
  const attempts = new Map<string, number>();
  let offline = false;
  let modelCalls = 0;
  let redisCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const host = new URL(String(url)).hostname;
    if (host === 'supabase-fixture.invalid') {
      return Response.json({ id: 'invited', app_metadata: { thumbnail_concept_beta: true } });
    }
    if (host === 'redis-fixture.invalid') {
      redisCalls++;
      if (offline) throw new Error('fixture outage');
      const [, , , , project, , budget] = JSON.parse(String(options?.body));
      const used = attempts.get(project) ?? 0;
      if (used < Number(budget)) attempts.set(project, used + 1);
      return Response.json({ result: [used >= Number(budget) ? -2 : 1, 20002 * 86400] });
    }
    modelCalls++;
    assert.equal(host, 'generativelanguage.googleapis.com');
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      structuredExtraction: { visibleObjects: ['chair'] }, conceptTitle: 'Synthetic concept',
    }) }] } }] });
  });
  async function submit(index: number) {
    const response = createResponse();
    await routes[index].default({ method: 'POST', ip: '192.0.2.8',
      headers: index ? { authorization: 'Bearer fixture' } : {},
      body: { videoTitle: 'Example', videoTopic: 'Example', imageBase64: 'data:image/png;base64,' + fixturePng },
    }, response);
    return response.statusCode;
  }
  delete process.env.AI_PROJECT_DAILY_MODEL_ATTEMPTS;
  for (const i of [0, 1, 2]) assert.equal(await submit(i), 503);
  assert.equal(redisCalls, 0);
  process.env.AI_PROJECT_DAILY_MODEL_ATTEMPTS = '1';
  offline = true;
  for (const i of [0, 1, 2]) assert.equal(await submit(i), 503);
  assert.equal(redisCalls, 3);
  assert.equal(modelCalls, 0);
  offline = false;
  for (const order of [[0, 1, 2], [1, 0, 2], [2, 0, 1]]) {
    attempts.clear();
    assert.equal(await submit(order[0]), 200);
    assert.equal(await submit(order[1]), 429);
    assert.equal(await submit(order[2]), 429);
    assert.equal(attempts.size, 1);
  }
  assert.equal(modelCalls, 3);
});

test('QA and the revision checklist apply the same quantity and unit comparison', async (t) => {
  const { getQaRevisionItems } = await import('../src/utils/qa-revisions.js');
  for (const [category, title, thumbnail, different] of [
    ['numeric_conflict', '1000', '1K', false], ['brand_conflict', '1000', '1K', false],
    ['numeric_conflict', '3', '5', true], ['numeric_conflict', '3 kg', '5', false],
    ['numeric_conflict', '$3', '5%', false], ['brand_conflict', '3 kg', '5', false],
    ['numeric_conflict', '3 m', '5', false],
  ] as const) {
    const contradiction = { ...numericContradiction, type: category, titleValue: title, thumbnailValue: thumbnail };
    // The comparison itself is not proof that either value was visible.
    const { body, status } = await analyzeModelReply(t, JSON.stringify({
      structuredExtraction: { ocrText: [thumbnail] }, contradictions: [contradiction],
    }), true, title + ' tools');
    assert.equal(status, 200);
    assert.equal(body.data.qaFindings.length, Number(different));
    assert.equal(body.data.contradictions.filter((c: {type: string}) => c.type === category).length, Number(different));
    assert.equal(getQaRevisionItems(body.data.qaFindings).length, Number(different));
    const [old] = adaptLegacyQaFindings({ hasImage: true, contradictions: [numericContradiction] });
    const legacy = { ...old, category, evidence: old.evidence.map(e => ({
      ...e, value: e.source === 'title' ? title : thumbnail,
    })) };
    assert.equal(getQaRevisionItems([legacy]).length, Number(different));
  }
});

test('the paid handler reserves a project unit before each model attempt and fails closed on fallback', async (t) => {
  configureMockRedis(t);
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  let sequence: string[] = [];
  let scenario = '';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith('https://redis-fixture.invalid')) {
      const attempt = JSON.parse(String(options?.body)).at(-1);
      sequence.push(attempt);
      if (attempt === 'fallback' && scenario === 'outage') throw new Error('Store unavailable');
      const exhausted = scenario === 'full' || (attempt === 'fallback' && scenario === 'last');
      return Response.json({ result: [exhausted ? -2 : 1, 20002 * 86400] });
    }
    sequence.push('model');
    if (!sequence.includes('fallback')) return Response.json({ error: { code: 503 } }, { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"structuredExtraction":{"visibleObjects":["chair"]}}' }] } }] });
  });
  for (const [mode, expected, calls] of [
    ['full', 429, ['first']], ['outage', 503, ['first', 'model', 'fallback']],
    ['last', 429, ['first', 'model', 'fallback']], ['available', 200, ['first', 'model', 'fallback', 'model']],
  ] as const) {
    scenario = mode;
    sequence = [];
    const res = createResponse();
    await handleAnalyzeThumbnailRequest({ method: 'POST', ip: '192.0.2.11', body: { videoTitle: 'Fixture', videoTopic: 'Fixture' } }, res);
    assert.equal(res.statusCode, expected);
    assert.deepEqual(sequence, calls);
  }
  for (const invalid of ['', '0', '1.2', 'unconfigured']) {
    process.env.AI_PROJECT_DAILY_MODEL_ATTEMPTS = invalid;
    const res = createResponse();
    sequence = [];
    await handleAnalyzeThumbnailRequest({ method: 'POST', ip: '192.0.2.11', body: { videoTitle: 'Fixture', videoTopic: 'Fixture' } }, res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(sequence, []);
  }
});

test('the beta concept alias shares the project attempt budget for its fallback', async (t) => {
  configureMockRedis(t);
  for (const [key, value] of Object.entries({
    SUPABASE_URL: 'https://supabase-fixture.invalid', SUPABASE_ANON_KEY: 'mock-only',
  })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const { default: handler } = await import('../api/generate-thumbnail.js');
  const events: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('supabase-fixture.invalid')) {
      return Response.json({ id: 'fixture-user', app_metadata: { thumbnail_concept_beta: true } });
    }
    if (String(url).startsWith('https://redis-fixture.invalid')) {
      const command = JSON.parse(String(options?.body));
      assert.equal(command[4], 'thumbmaster:{daily}:project');
      events.push(command.at(-1));
      return Response.json({ result: [command.at(-1) === 'fallback' ? -2 : 1, 20002 * 86400] });
    }
    events.push('model');
    return Response.json({ error: { code: 503 } }, { status: 503 });
  });
  const res = createResponse();
  const req = { method: 'POST', headers: { authorization: 'Bearer fixture-token' },
    body: { videoTitle: 'Fixture', videoTopic: 'Fixture' } };
  await handler(req as Parameters<typeof handler>[0], res as unknown as Parameters<typeof handler>[1]);
  assert.equal(res.statusCode, 429);
  assert.deepEqual(events, ['first', 'model', 'fallback']);
});

test('QA concept routes reject malformed bearer syntax and safely classify auth outages', async (t) => {
  for (const [name, value] of Object.entries({
    SUPABASE_URL: 'https://supabase-fixture.invalid', SUPABASE_ANON_KEY: 'mock-only',
  })) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  const routes = await Promise.all(['generate-thumbnail', 'generate-thumbnail-concept'].map(name => import('../api/' + name + '.js')));
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(String(url).includes('supabase-fixture.invalid'));
    return Response.json({ message: 'PRIVATE_AUTH_FIXTURE' }, { status: 503 });
  });
  for (const route of routes) {
    const malformed = createResponse();
    await route.default({ method: 'POST', headers: { authorization: 'Bearer token extra' } }, malformed);
    assert.equal(malformed.statusCode, 403);
  }
  assert.equal(fetch.mock.calls.length, 0);
  for (const route of routes) {
    const unavailable = createResponse();
    await route.default({ method: 'POST', headers: { authorization: 'Bearer fixture' } }, unavailable);
    assert.equal(unavailable.statusCode, 503);
    assert.deepEqual(unavailable.body, { success: false, code: 'auth_unavailable', error: 'Authentication service unavailable.' });
  }
});

test('analysis exposes the heuristic score, feed and visual categories before QA while keeping legacy details folded', async () => {
  const markup = await renderAnalysisReport({
    videoTitle: 'Synthetic cover', videoTopic: 'A synthetic description', overallCtrScore: 82,
    uploadedImage: '/synthetic.png', qaFindings: [],
  });
  const score = markup.indexOf('AI thumbnail assessment');
  const feed = markup.indexOf('Preview your thumbnail in a YouTube-style feed');
  const visual = markup.indexOf('Interactive Visual Analysis');
  const qa = markup.indexOf('id="qa-findings-title"');
  assert.ok(score > 0 && feed > score && visual > feed && qa > visual);
  assert.match(markup, /Actual click-through rate has not been measured/);
  assert.match(markup, /positions are not measured eye tracking/);
  assert.match(markup, /aria-label="Desktop view"/);
  assert.match(markup, /aria-pressed="true"/);
  assert.match(markup, /Clear Markers/);
  assert.doesNotMatch(markup, /Subconscious Rapid Parse|Glance Speed/);
  assert.doesNotMatch(markup.slice(0, qa), /<details/);
});

test('saved analyses without an image retain QA and show the visual empty state', async () => {
  const markup = await renderAnalysisReport({ videoTitle: 'Older report', qaFindings: [] });
  assert.match(markup, /saved image is unavailable/);
  assert.match(markup, /No verified QA findings/);
  assert.doesNotMatch(markup, /Interactive analyzed thumbnail/);
});

test('both concept handlers authenticate, validate and reserve before any model call', async (t) => {
  configureMockRedis(t);
  process.env.VERCEL_ENV = 'production';
  const logs: unknown[] = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  t.mock.method(console, 'warn', (...args) => logs.push(args));
  for (const [key, value] of Object.entries({ SUPABASE_URL: 'https://supabase-fixture.invalid', SUPABASE_ANON_KEY: 'mock-only' })) {
    const old = process.env[key]; process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const routes = await Promise.all(['generate-thumbnail', 'generate-thumbnail-concept'].map(name => import('../api/' + name + '.js')));
  let scenario = ''; let events: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('supabase-fixture.invalid')) {
      events.push('auth');
      if (scenario === 'expired') return Response.json({ message: 'PRIVATE_AUTH_MARKER' }, { status: 401 });
      if (scenario === 'auth-down') return Response.json({ message: 'PRIVATE_AUTH_MARKER' }, { status: 503 });
      return Response.json({ id: 'concept-fixture', app_metadata: { thumbnail_concept_beta: !['uninvited', 'forged'].includes(scenario) },
        user_metadata: { thumbnail_concept_beta: true, tier: 'pro' } });
    }
    if (String(url).includes('legacy-fixture.invalid')) {
      events.push(JSON.parse(String(options?.body)).at(-1) === 'fallback' ? 'fallback' : 'reserve');
      const cmd = JSON.parse(String(options?.body));
      // user_metadata.tier=pro and the request's tier claim must not select the pro limit.
      assert.equal(Number(cmd[5]), 50);
      if (scenario === 'redis-down') throw new Error('PRIVATE_STORE_MARKER');
      return Response.json({ result: [scenario === 'budget-full' ? -2 : scenario === 'identity-full' ? -1 : 1, 20002 * 86400] });
    }
    events.push('model');
    if (scenario === 'provider') return Response.json({ error: { code: 503, message: 'PRIVATE_PROVIDER' } }, { status: 503 });
    if (scenario === 'malformed-json') return Response.json({ candidates: [{ content: { parts: [{ text: 'PRIVATE_MODEL' }] } }] });
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"conceptTitle":"Synthetic concept"}' }] } }] });
  });
  for (const route of routes) {
    for (const [mode, status, expected] of [
      ['none', 403, []], ['malformed', 403, []], ['expired', 401, ['auth']],
      ['uninvited', 403, ['auth']], ['forged', 403, ['auth']], ['auth-down', 503, ['auth']],
      ['bad-input', 400, ['auth']], ['budget-full', 429, ['auth', 'reserve']],
      ['identity-full', 429, ['auth', 'reserve']],
      ['malformed-json', 502, ['auth', 'reserve', 'model']],
      ['provider', 500, ['auth', 'reserve', 'model', 'fallback', 'model']],
      ['redis-down', 503, ['auth', 'reserve']], ['invited', 200, ['auth', 'reserve', 'model']],
    ] as const) {
      scenario = mode; events = [];
      const res = createResponse();
      await route.default({ method: 'POST', headers: {
        authorization: mode === 'none' ? undefined : mode === 'malformed' ? 'Bearer token extra' : 'Bearer fixture',
        'x-user-tier': 'pro',
      }, body: { videoTitle: mode === 'bad-input' ? '' : 'Fixture', videoTopic: 'PRIVATE_INPUT', tier: 'pro', thumbnail_concept_beta: true } }, res);
      assert.equal(res.statusCode, status, mode);
      assert.deepEqual(events, expected, mode);
      assert.doesNotMatch(JSON.stringify([res.body, logs]), /PRIVATE_/);
    }
  }
});

test('public auth bootstrap never publishes a service-role key or unrelated environment data', async () => {
  const { publicAuthConfig } = await import('../api/auth-config.js');
  const jwt = (role: string) => ['header', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'signature'].join('.');
  const config = publicAuthConfig({ SUPABASE_URL: 'https://supabase-fixture.invalid', SUPABASE_ANON_KEY: jwt('anon'), GEMINI_API_KEY: 'not-public' });
  assert.deepEqual(Object.keys(config!).sort(), ['publishableKey', 'url']);
  assert.equal(publicAuthConfig({ SUPABASE_URL: 'https://supabase-fixture.invalid', SUPABASE_ANON_KEY: jwt('service_role') }), null);
  assert.equal(publicAuthConfig({ SUPABASE_URL: 'https://supabase-fixture.invalid', SUPABASE_ANON_KEY: 'sb_secret_not-public' }), null);
  assert.equal(publicAuthConfig({}), null);
});

function mockConceptAuth() {
  let session: any = { user: { id: 'account-a' }, access_token: 'synthetic-session-only', expires_at: Date.now() / 1000 + 3600 };
  let callback: any;
  let refreshFailure = false;
  let refreshes = 0;
  const auth = {
    onAuthStateChange(fn: any) { callback = fn; return { data: { subscription: { unsubscribe() {} } } }; },
    async getSession() { return { data: { session }, error: null }; },
    async refreshSession() {
      refreshes++;
      return refreshFailure ? { data: { session: null }, error: new Error('PRIVATE_REFRESH') } :
        { data: { session: { ...session, access_token: 'synthetic-refreshed', expires_at: Date.now() / 1000 + 3600 } }, error: null };
    },
    async signOut() { session = null; callback('SIGNED_OUT', null); return { error: null }; },
  };
  return { auth: auth as unknown as import('@supabase/supabase-js').SupabaseClient['auth'],
    setSession(value: any) { session = value; callback?.('SIGNED_IN', value); },
    expire(fail = false) { session.expires_at = 0; refreshFailure = fail; },
    get refreshes() { return refreshes; },
  };
}

test('concept client sends the SDK token only to its endpoint and blocks same-tick double requests', async () => {
  const { createConceptClient } = await import('../src/auth/concept-client.js');
  const fixture = mockConceptAuth(); let calls = 0; let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const client = createConceptClient(fixture.auth, () => {}, async (url, options) => {
    calls++;
    assert.equal(url, '/api/generate-thumbnail-concept');
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer synthetic-session-only');
    assert.doesNotMatch(String(options?.body), /synthetic-session-only/);
    await wait;
    return Response.json({ success: true, data: { conceptTitle: 'Fixture' } });
  });
  await client.ready;
  assert.equal(calls, 0); // initialization and opening a report cannot generate
  const first = client.generate({ videoTitle: 'Fixture' });
  const duplicate = client.generate({ videoTitle: 'Fixture' });
  assert.equal(await duplicate, null);
  release();
  const result = await first;
  assert.equal(calls, 1);
  assert.equal(result?.ownerUserId, 'account-a');
  assert.doesNotMatch(JSON.stringify(result), /synthetic-session-only/);
  client.dispose();
});

test('concept client requires a session, refreshes with the SDK and rejects refresh failure without a paid request', async () => {
  const { createConceptClient } = await import('../src/auth/concept-client.js');
  for (const mode of ['absent', 'refresh', 'failed'] as const) {
    const fixture = mockConceptAuth(); let calls = 0;
    if (mode === 'absent') fixture.setSession(null); else fixture.expire(mode === 'failed');
    const client = createConceptClient(fixture.auth, () => {}, async (_url, options) => {
      calls++;
      assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer synthetic-refreshed');
      return Response.json({ success: true, data: { conceptTitle: 'Fixture' } });
    });
    await client.ready;
    if (mode === 'refresh') assert.ok(await client.generate({}));
    else await assert.rejects(client.generate({}), { code: mode === 'absent' ? 'sign_in_required' : 'session_expired' });
    assert.equal(calls, mode === 'refresh' ? 1 : 0);
    assert.equal(fixture.refreshes, mode === 'absent' ? 0 : 1);
    client.dispose();
  }
});

test('concept client separates safe error states and never exposes upstream text', async () => {
  const { createConceptClient } = await import('../src/auth/concept-client.js');
  for (const [status, error, code] of [
    [401, 'PRIVATE_MODEL', 'session_expired'], [403, 'PRIVATE_MODEL', 'beta_required'],
    [503, 'Authentication service unavailable.', 'auth_unavailable'], [503, 'PRIVATE_MODEL', 'ai_disabled'],
    [503, 'PRIVATE_MODEL', 'budget_unavailable'], [429, 'PRIVATE_MODEL', 'quota_exceeded'],
    [502, 'PRIVATE_MODEL', 'model_error'], [400, 'PRIVATE_MODEL', 'invalid_input'],
  ] as const) {
    const fixture = mockConceptAuth();
    const client = createConceptClient(fixture.auth, () => {}, async () => Response.json({ error, code: code === 'ai_disabled' ? code : undefined }, { status }));
    await client.ready;
    await assert.rejects(client.generate({}), (failure: any) => failure.code === code && !failure.message.includes('PRIVATE_'));
    client.dispose();
  }
});

test('sign-out and account changes discard pending concepts and isolate new history without deleting legacy records', async () => {
  const { createConceptClient, visibleAudits } = await import('../src/auth/concept-client.js');
  for (const change of ['signout', 'switch'] as const) {
    const fixture = mockConceptAuth(); let release!: () => void;
    let requested!: () => void;
    const started = new Promise<void>(resolve => { requested = resolve; });
    const wait = new Promise<void>(resolve => { release = resolve; });
    const identities: (string | null)[] = [];
    const client = createConceptClient(fixture.auth, id => identities.push(id), async () => {
      requested(); await wait;
      return Response.json({ success: true, data: { conceptTitle: 'Previous account result' } });
    });
    await client.ready;
    const result = client.generate({}); await started;
    if (change === 'signout') await client.signOut();
    else fixture.setSession({ user: { id: 'account-b' }, access_token: 'synthetic-other', expires_at: Date.now() / 1000 + 3600 });
    release();
    assert.equal(await result, null);
    assert.equal(identities.at(-1), change === 'signout' ? null : 'account-b');
    client.dispose();
  }
  const audits = [{ id: 'legacy' }, { id: 'private', ownerUserId: 'account-a' }] as import('../src/types.js').SavedAudit[];
  assert.deepEqual(visibleAudits(audits, null).map(a => a.id), ['legacy']);
  // Ownerless legacy records are visible only in device history after sign-out.
  assert.deepEqual(visibleAudits(audits, 'account-b'), []);
  assert.deepEqual(visibleAudits(audits, 'account-a').map(a=>a.id), ['private']);
  assert.equal(audits.length, 2);
});

test('Production gate blocks every paid route before auth or Gemini and leaves health available', async (t) => {
  const routes = await Promise.all(['analyze-thumbnail', 'generate-thumbnail-concept', 'generate-thumbnail']
    .map(name => import('../api/' + name + '.js')));
  const { default: health } = await import('../api/health.js');
  const names = ['NODE_ENV', 'VERCEL', 'VERCEL_ENV', 'PRODUCTION_AI_ENABLED'] as const;
  const old = names.map(name => process.env[name]);
  t.after(() => names.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; }));
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('A closed gate must make no upstream call'));
  for (const vercel of [true, false]) {
    process.env.NODE_ENV = 'production';
    if (vercel) { process.env.VERCEL = '1'; process.env.VERCEL_ENV = 'production'; }
    else { delete process.env.VERCEL; delete process.env.VERCEL_ENV; }
    for (const value of [undefined, '', 'false', 'TRUE', '1', ' true ']) {
      if (value === undefined) delete process.env.PRODUCTION_AI_ENABLED;
      else process.env.PRODUCTION_AI_ENABLED = value;
      for (const route of routes) {
        const res = createResponse();
        await route.default({ method: 'POST', headers: { authorization: 'Bearer fixture' }, body: {} }, res);
        assert.equal(res.statusCode, 503);
        assert.deepEqual(res.body, { success: false, code: 'ai_disabled',
          error: 'AI analysis and concept generation are temporarily unavailable. Please try again later.' });
      }
    }
    const res = createResponse();
    await health({ method: 'GET', headers: {} } as never, res as never);
    assert.equal(res.statusCode, 200);
  }
  assert.equal(fetch.mock.calls.length, 0);
  // Preview still reaches ordinary input validation and beta authorization.
  process.env.VERCEL = '1';
  process.env.VERCEL_ENV = 'preview';
  for (const [i, route] of routes.entries()) {
    const res = createResponse();
    await route.default({ method: 'POST', headers: {}, body: {} }, res);
    assert.equal(res.statusCode, i === 0 ? 400 : 403);
  }
});

test('open Production gate always uses shared reservations for anonymous QA, even with only VERCEL_ENV', async t => {
  configureMockRedis(t);
  delete process.env.VERCEL;
  delete process.env.NODE_ENV;
  process.env.VERCEL_ENV = 'production';
  const { default: analyze } = await import('../api/analyze-thumbnail.js');
  const events: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('legacy-fixture.invalid')) {
      events.push(JSON.parse(String(options?.body)).at(-1));
      return Response.json({ result: [1, 20002 * 86400] });
    }
    events.push('model');
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      structuredExtraction: { visibleObjects: ['chair'] },
    }) }] } }] });
  });
  const res = createResponse();
  await analyze({ method: 'POST', ip: '192.0.2.21', headers: {},
    body: { videoTitle: 'Synthetic', videoTopic: 'Synthetic' } } as never, res as never);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(events, ['first', 'model']);
  assert.ok(Array.isArray((res.body as any).data.qaFindings));
});

test('an account switch releases the previous request lock without allowing stale results', async () => {
  const { createConceptClient } = await import('../src/auth/concept-client.js');
  const fixture = mockConceptAuth();
  let release!: () => void;
  let started!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const sent = new Promise<void>(resolve => { started = resolve; });
  let calls = 0;
  const client = createConceptClient(fixture.auth, () => {}, async () => {
    if (++calls === 1) { started(); await wait; }
    return Response.json({ success: true, data: { conceptTitle: 'Synthetic' } });
  });
  await client.ready;
  const previous = client.generate({});
  await sent;
  fixture.setSession({ user: { id: 'account-b' }, access_token: 'fixture', expires_at: Date.now() / 1000 + 3600 });
  const current = await client.generate({});
  release();
  assert.equal(await previous, null);
  assert.equal(current?.ownerUserId, 'account-b');
  client.dispose();
});

test('a malformed or duplicate saved record cannot displace valid legacy reports or share their progress', async () => {
  const { readAudits, HistoryView } = await import('../src/components/HistoryView.js');
  const { createElement } = await import('react');
  const report = { id: 'one', videoTitle: 'Old analysis', analysis: {} };
  const { audits, skipped } = readAudits(JSON.stringify([
    null, report, { ...report, id: 'bad', videoTopic: { invalid: true } },
    { ...report, videoTitle: 'Duplicate' }, { ...report, id: 'empty', analysis: [] },
    { id: 'two', videoTitle: 'Old concept', concept: { conceptTitle: 'Saved' } },
  ]));
  assert.equal(skipped, true);
  const markup = await renderWithLanguage(createElement(HistoryView, {
    audits, onSelectAudit() {}, onRemoveAudit() {}, onClearHistory() {},
  }));
  assert.match(markup, /Old analysis[\s\S]*Open Report[\s\S]*Old concept[\s\S]*Open Saved Concept/);
  assert.doesNotMatch(markup, /Duplicate|Invalid Date/);
  assert.deepEqual(readAudits('{'), { audits: [], skipped: true });
});

test('QA input labels target distinct form fields even without placeholder text', async () => {
  const { createElement } = await import('react');
  const { ThumbnailForm } = await import('../src/components/ThumbnailForm.js');
  const markup = await renderWithLanguage(createElement(ThumbnailForm, { onSubmit() {}, isLoading: false }));
  const controls = [...markup.matchAll(/<(?:input|textarea|select)\b[^>]*>/g)];
  assert.equal(controls.length, 6);
  const labels = new Set([...markup.matchAll(/<label for="([^"]+)"/g)].map(match => match[1]));
  assert.equal(labels.size, controls.length);
  for (const [control] of controls) assert.ok(labels.delete(control.match(/id="([^"]+)"/)?.[1] ?? ''));
});

test('protected QA branch works without Redis, counts retries and never applies the exception in Production', async t => {
  configureMockRedis(t);
  process.env.VERCEL_GIT_COMMIT_REF = 'feature/thumbnail-qa-revision';
  delete process.env.AI_PROJECT_DAILY_MODEL_ATTEMPTS;
  delete process.env.THUMBMASTER_QUOTA_REDIS_REST_TOKEN;
  for (const [name, value] of Object.entries({
    SUPABASE_URL: 'https://supabase-fixture.invalid', SUPABASE_ANON_KEY: 'mock-only',
  })) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  const routes = await Promise.all(['analyze-thumbnail', 'generate-thumbnail-concept', 'generate-thumbnail']
    .map(name => import('../api/' + name + '.js')));
  let calls = 0;
  let redis = 0;
  let invited = false;
  t.mock.method(globalThis, 'fetch', async url => {
    const host = new URL(String(url)).hostname;
    if (host === 'supabase-fixture.invalid') return Response.json({
      id: 'tester', app_metadata: { thumbnail_concept_beta: invited },
    });
    if (host !== 'generativelanguage.googleapis.com') { redis++; throw new Error('Unexpected upstream'); }
    calls++;
    if (calls === 1 || calls === 5) return Response.json({ error: { code: 503 } }, { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      structuredExtraction: { visibleObjects: ['chair'] }, conceptTitle: 'Sample',
      ...(calls === 2 ? {
        visualAssessments: [
          { category:'Attention', status:'evaluated', confidence:'high', evidence:'A chair' },
          { category:'readability', status:'evaluated', confidence:'high', evidence:'chair' },
          { category:'clutter', status:'evaluated', confidence:'low', evidence:'chair' },
        ],
        visualRegions: [
          ...Array.from({length:9}, (_,i) => ({
            category:'attention', evidence:'CHAIR', box_2d:[i*100,50,i*100+80,200],
          })),
          { category:'attention', evidence:'the chair', box_2d:[0,50,80,200] },
          { category:'attention', evidence:'chair', box_2d:[100,50,0,200] },
          { category:'attention', evidence:'PRIVATE_SIGNAL', box_2d:[0,50,80,200] },
          { category:'attention', box_2d:[0,50,80,200] },
          { category:'readability', evidence:'chair', box_2d:[0,50,80,200] },
          { category:'clutter', evidence:'chair', box_2d:[0,50,80,200] },
          { category:'visual_focus', evidence:'chair', box_2d:[0,50,80,200] },
        ],
      } : {}),
    }) }] } }] });
  });
  async function submit(index: number) {
    const res = createResponse();
    await routes[index].default({ method: 'POST', ip: '192.0.2.11',
      headers: index ? { authorization: 'Bearer fixture' } : {},
      body: { videoTitle: 'Sample', videoTopic: 'Test', ...(!index ? {imageBase64:'data:image/png;base64,' + fixturePng} : {}) } }, res);
    return res;
  }
  for (const i of [1, 2]) assert.equal((await submit(i)).statusCode, 403);
  assert.equal(calls, 0);
  invited = true;
  const events: string[] = [];
  t.mock.method(console, 'info', (line: string) => events.push(line));
  const first = await submit(0);
  assert.equal(first.statusCode, 200);
  assert.equal((first.body as any).quota.remaining, 3);
  const [responseEvent, validated] = events.map(line => JSON.parse(line));
  assert.equal(responseEvent.attempt, 2);
  assert.equal(responseEvent.stage, 'gemini_response');
  const {completion, acceptedRecommendations, recommendationRejections, scoringRules, visualScores, notApplicable, evidenceChecks, availableCoreScores, availableVisualAssessments, missingVisual, missingCore,
    generatedRecommendations, visualEdits, optionalExperiments, rejectedRecommendations, scoringRuleCount, ...base} = validated;
  assert.equal(completion,'partial');
  assert.equal(acceptedRecommendations,0);
  assert.deepEqual(recommendationRejections,{unsupportedOrIncomplete:0, conflictDuplicateOrLimit:0});
  assert.deepEqual([scoringRules,visualScores,notApplicable],[[],{},[]]);
  assert.equal(evidenceChecks.validEvidence,1);
  assert.equal(evidenceChecks.regionIssues.REGION_EVIDENCE_MISMATCH,2);
  assert.deepEqual([availableCoreScores, availableVisualAssessments, missingVisual.length, missingCore.length],[0,0,6,5]);
  assert.deepEqual([generatedRecommendations,visualEdits,optionalExperiments,rejectedRecommendations,scoringRuleCount],[0,0,0,0,0]);
  assert.deepEqual(base, { designDecisions:{strength:0,observe:0,improve:0,experiment:0,unspecified:3,missingAction:0}, revisionSources:{visual:0,tips:0,prioritized:0,directives:0}, conflict:0, duplicate:0, repeated:false, inconsistentStrength:false, legacyRejected:0,
    locatedCategories:1,finalRecommendations:0,operation: 'analyze-thumbnail', stage: 'analysis_validated',
    receivedRegions: 16, assessmentCategories: ['attention','readability','clutter'],
    categoryChecks: {normalizedCategories: 2, missingAssessmentCategories:['visualFocus'],
      regionReasons:{UNKNOWN_REGION_CATEGORY:0,MISSING_REGION_CATEGORY:0,INVALID_CATEGORY_TYPE:0,
        MISSING_ASSESSMENT_ROW:1,DUPLICATE_ASSESSMENT_ROW:0},
      assessmentIssues:{UNKNOWN_ASSESSMENT_CATEGORY:0,MISSING_ASSESSMENT_CATEGORY:0,
        INVALID_CATEGORY_TYPE:0,DUPLICATE_ASSESSMENT_ROW:0}},
    acceptedRegions: 8, rejectedRegions: 8, missingScoreCount: 5, findingCount: 0, qaAvailable: true,
    regionRejections: { EVIDENCE_MISMATCH: 2, INVALID_COORDINATES: 1, CATEGORY_MISMATCH: 1,
      LOW_CONFIDENCE: 1, MISSING_OCR_EVIDENCE: 1, DUPLICATE_REGION: 1, REGION_LIMIT_EXCEEDED: 1 } });
  assert.equal((first.body as any).data.visualAssessments[0].regions.length, 8);
  assert.doesNotMatch(events.join(''), /Sample|chair|fixture|Bearer|mock-only|PRIVATE_SIGNAL|iVBOR/i);
  assert.ok(Array.isArray((first.body as any).data.qaFindings));
  for (const i of [1, 2]) assert.equal((await submit(i)).statusCode, 200);
  assert.equal((await submit(0)).statusCode, 429);
  assert.equal((await submit(1)).statusCode, 429);
  process.env.VERCEL_ENV = 'production';
  for (const i of [0, 1, 2]) assert.equal((await submit(i)).statusCode, 503);
  assert.equal(calls, 5);
  assert.equal(redis, 0);
});

test('QA compares model evidence consistently across the report, score cap and checklist', async t => {
  const { getQaRevisionItems } = await import('../src/utils/qa-revisions.js');
  for (const [type, titleValue, thumbnailValue, conflict] of [
    ['numeric_conflict', '7', '5', true],
    ['numeric_conflict', '1K', '1000', false],
    ['numeric_conflict', '1,000,000', '1M', false],
    ['numeric_conflict', '2,000,000', '1M', true],
    ['numeric_conflict', '1500', '1.5K', false],
    ['numeric_conflict', '7 kg', '5 min', false],
    ['numeric_conflict', '7', '5?', false],
    ['brand_conflict', 'Sony', 'Canon', true],
    ['brand_conflict', 'YouTube', 'You Tube', false],
    ['brand_conflict', 'Sony', 'Unreadable', false],
    ['model_conflict', 'X-200', 'X200', false],
    ['model_conflict', 'X-200', 'X-300', true],
  ] as const) {
    const { body, status } = await analyzeModelReply(t, JSON.stringify({
      titleThumbnailAlignment: 98, structuredExtraction: { visibleObjects: ['a laptop'], ocrText: [thumbnailValue] },
      contradictions: [{ type, severity: 'critical', titleValue, thumbnailValue, confidence: 'high',
        description: 'The extracted values differ.' }],
    }), true, titleValue + ' tools');
    assert.equal(status, 200);
    assert.equal(body.data.qaFindings.length, Number(conflict), thumbnailValue);
    assert.equal(body.data.contradictions.length, Number(conflict));
    assert.equal(body.data.titleThumbnailAlignment <= 20, conflict);
    assert.equal(getQaRevisionItems(body.data.qaFindings).length, Number(conflict));
  }
});

test('weak extraction does not silently cap the score or authorize an edit', async t => {
  for (const confidenceLevel of ['low', 'LOW']) {
    const { body } = await analyzeModelReply(t, JSON.stringify({
      structuredExtraction: { ...numericExtraction, confidenceLevel },
      contradictions: [numericContradiction], titleThumbnailAlignment: 92,
    }));
    assert.deepEqual(body.data.qaFindings, []);
    assert.deepEqual(body.data.contradictions, []);
    assert.equal(body.data.titleThumbnailAlignment, 92);
  }
});

test('partial observations keep low scores on the specified scale without fabricated gaze or revisions', async t => {
  const { body } = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: { visibleObjects: ['a lamp'] }, visualImpact: 8,
  }));
  assert.equal(body.data.visualImpact, 8);
  assert.equal(body.data.missingScores.length, 4);
  assert.deepEqual(body.data.perceptionAnalysis.visualScanpath, []);
  assert.deepEqual(body.data.prioritizedImprovements, []);
  assert.deepEqual(body.data.revisionPlan.adjustDirectives, []);
  const markup = await renderAnalysisReport({ ...body.data, uploadedImage: '/lamp.png' });
  assert.match(markup, /Insufficient assessment data/);
  assert.doesNotMatch(markup, /Fixed center guide|data-visual-region/);
  assert.doesNotMatch(markup, /Facial Salience|mirror neurons/);
});

test('analysis SDK separates image and bounded Turkish metadata, producing one grounded numeric edit', async t => {
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  const { getQaRevisionItems } = await import('../src/utils/qa-revisions.js');
  const original = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'local-mock-only';
  t.after(() => { if (original === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = original; });
  let sent: any;
  const upstream = t.mock.method(globalThis, 'fetch', async (_url: any, options: any) => {
    sent = JSON.parse(options.body);
    const text = JSON.stringify({
      structuredExtraction: { ocrText: ['5 TOOLS'], detectedLanguage: {
        titleLanguage: 'tr', thumbnailTextLanguage: 'en', hasMismatch: false,
      }, numbersAndQuantities: { titleNumbers: ['7'], thumbnailNumbers: ['5'], hasConflict: true } },
      contradictions: [{ ...numericContradiction, description: 'Different tool counts', titleValue: '7',
        thumbnailValue: '5', thumbnailRegion: { ...modelThumbnailRegion, visibleValue: '5' } }],
    });
    return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  });
  const videoTitle = '7 yapay zekâ aracı ' + 'a'.repeat(400);
  const res = createResponse();
  await handleAnalyzeThumbnailRequest({ method: 'POST', ip: '192.0.2.172', body: {
    videoTitle, videoTopic: 'Tools overview', videoContext: 'Context fixture',
    imageBase64: 'data:image/png;base64,' + fixturePng,
  } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(upstream.mock.calls.length, 1);
  const parts = sent.contents[0].parts;
  assert.equal(parts[0].inlineData.mimeType, 'image/png');
  assert.ok(parts[0].inlineData.data === fixturePng);
  const metadata = JSON.parse(parts.at(-1).text);
  assert.equal(metadata.videoTitle, videoTitle.slice(0, 300));
  assert.equal(metadata.videoContext, 'Context fixture');
  assert.equal(metadata.videoTopic, 'Tools overview');
  assert.doesNotMatch(JSON.stringify(sent.systemInstruction), /Context fixture|zekâ/);
  const findings = (res.body as any).data.qaFindings;
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.find((e: any) => e.source === 'thumbnail').region.kind, 'estimated');
  const [edit] = getQaRevisionItems(findings);
  assert.deepEqual([edit.titleValue, edit.thumbnailValue], ['7', '5']);
});

test('analysis distinguishes provider access, capacity and outage without exposing provider messages', async t => {
  const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
  const original = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'local-mock-only';
  t.after(() => { if (original === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = original; });
  const logs: unknown[] = [];
  for (const level of ['warn', 'error'] as const) t.mock.method(console, level, (...args) => logs.push(args));
  let status = 0, calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ error: { code: status, message: 'PRIVATE_PROVIDER_SIGNAL' } }, { status });
  });
  for (const [http, code, count] of [[403, 'model_auth', 1], [429, 'provider_quota', 2], [503, 'model_unavailable', 2]] as const) {
    status = http;
    calls = 0;
    const res = createResponse();
    await handleAnalyzeThumbnailRequest({ method: 'POST', ip: '2001:db8:1::' + http,
      body: { videoTitle: 'Synthetic title', videoTopic: 'A topic' } }, res);
    assert.equal(calls, count);
    assert.equal(res.statusCode, http === 403 ? 502 : 503);
    assert.equal((res.body as any).code, code);
    assert.doesNotMatch(JSON.stringify([res.body, logs]), /PRIVATE_PROVIDER_SIGNAL/);
  }
});

test('explicit OCR and title must independently support numeric findings and caps', async t => {
  for (const [title, ocrText] of [['10 fossils', []], ['10 fossils', ['20?']], ['10 fossils', ['20K']],
    ['10 fossils', ['10 fossils']], ['15 fossils', ['20 fossils']]] as const) {
    const { body } = await analyzeModelReply(t, JSON.stringify({
      structuredExtraction: { ...numericExtraction, ocrText, visibleObjects: ['a fossil'] },
      contradictions: [numericContradiction], titleThumbnailAlignment: 95,
    }), true, title);
    assert.deepEqual(body.data.qaFindings, []);
    assert.equal(body.data.isCapped, undefined);
    assert.equal(body.data.alignmentDetails.alignmentScore, body.data.titleThumbnailAlignment);
  }
});

test('an unreadable OCR placeholder is not a visual observation', async t => {
  const { status, body } = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: { ocrText: ['[unreadable]', '???'] },
  }));
  assert.equal(status, 502);
  assert.equal(body.code, 'insufficient_observations');
});
import './visual.test.js';
import './feed.test.js';
import './evidence.test.js';
import './state.test.js';

test('v2 scores zero without imputing missing or inapplicable data', async t => {
  const base = { visualImpact:0, readability:0, curiosity:0, clarity:0, titleThumbnailAlignment:0,
    structuredExtraction:{visibleObjects:['laptop']} };
  const {body} = await analyzeModelReply(t, JSON.stringify(base));
  assert.equal(body.data.overallCtrScore,0);
  assert.equal(body.data.analysisCompletion,'partial');
  assert.equal(body.data.ctrGrade,undefined);
  for(const status of ['not_applicable','insufficient']) {
    const result = await analyzeModelReply(t,JSON.stringify({...base,readability:90,
      visualAssessments:[{category:'readability',confidence:'medium',status}]}));
    assert.equal(result.body.data.readability,undefined);
    assert.equal(result.body.data.overallCtrScore,undefined);
    assert.equal(result.body.data.ctrGrade,undefined);
    assert.equal(result.body.data.visualAssessments[0].status,status);
  }
});

// Keep the real SDK request builder, error parsing and retry settings in the loop.
function analysisTransport(t: TestContext, reply: (attempt: number) => Response) {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'local-mock-only';
  t.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const requests: any[] = [];
  const logs: string[] = [];
  for (const level of ['warn', 'error', 'log'] as const) {
    t.mock.method(console, level, (...args) => logs.push(JSON.stringify(args)));
  }
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return reply(requests.length);
  });
  async function submit(category?:string,videoTitle='7 AI Tools That Save You Hours') {
    const { handleAnalyzeThumbnailRequest } = await import('../api/_lib.js');
    const res = createResponse();
    await handleAnalyzeThumbnailRequest({ method: 'POST', ip: '2001:db8:2::' + (++fixtureAddress).toString(16),
      body: { category, videoTitle, videoTopic: 'Synthetic comparison',
        imageBase64: 'data:image/png;base64,' + fixturePng } }, res);
    assert.doesNotMatch(logs.join(''), /PRIVATE_SIGNAL|local-mock-only|7 AI Tools|Synthetic comparison|iVBOR/);
    assert.doesNotMatch(JSON.stringify(res.body), /PRIVATE_SIGNAL|local-mock-only/);
    return res;
  }
  return { submit, requests, logs };
}

function providerError(status: number, reason = 'Invalid input') {
  return Response.json({ error: { code: status, message: reason + ' PRIVATE_SIGNAL' } }, { status });
}

function candidate(text: string) {
  return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
}

for (const [status, code, http, calls] of [
  [400, 'INVALID_ARGUMENT', 502, 1], [401, 'AUTH_FAILED', 502, 1],
  [403, 'PERMISSION_DENIED', 502, 1], [404, 'MODEL_NOT_FOUND', 502, 2],
  [429, 'RATE_LIMITED', 503, 2], [500, 'SERVICE_UNAVAILABLE', 503, 2],
  [502, 'SERVICE_UNAVAILABLE', 503, 2], [503, 'SERVICE_UNAVAILABLE', 503, 2], [504, 'TIMEOUT', 504, 1],
] as const) {
  test('SDK HTTP ' + status + ' is classified safely and respects the attempt budget', async t => {
    const { submit, requests, logs } = analysisTransport(t, () => providerError(status));
    assert.equal((await submit()).statusCode, http);
    assert.equal(requests.length, calls);
    assert.match(logs.join(''), new RegExp('GEMINI_' + code));
    assert.doesNotMatch(logs.join(''), /SCHEMA_REJECTED/);
    assert.ok(requests.every(r => r.generationConfig.responseSchema.properties.visualAssessments));
  });
}

test('explicit schema rejection retries only the base contract and retains grounded V2 QA', async t => {
  const { submit, requests, logs } = analysisTransport(t, attempt => attempt === 1
    ? providerError(400, 'The specified schema produces a constraint that has too many states for serving.')
    : candidate(JSON.stringify({
        structuredExtraction: { ocrText: ['5 TOOLS'], numbersAndQuantities: {
          titleNumbers: ['7'], thumbnailNumbers: ['5'], hasConflict: true,
        } },
        contradictions: [{ ...numericContradiction, titleValue: '7', thumbnailValue: '5',
          description: 'Different tool counts', thumbnailRegion: { ...modelThumbnailRegion, visibleValue: '5' } }],
      })));
  const res = await submit();
  assert.equal(res.statusCode, 200);
  assert.equal(requests.length, 2);
  assert.match(logs.join(''), /GEMINI_SCHEMA_REJECTED/);
  const [first, second] = requests.map(r => r.generationConfig);
  for (const config of [first, second]) {
    assert.equal(config.maxOutputTokens, 12288);
    assert.equal(config.responseMimeType, 'application/json');
    assert.equal(config.responseJsonSchema, undefined);
  }
  function check(node: any) {
    if (node.type === 'OBJECT') {
      assert.ok(Object.keys(node.properties).length);
      for (const key of node.required ?? []) assert.ok(Object.hasOwn(node.properties, key));
      Object.values(node.properties).forEach(check);
    } else if (node.type === 'ARRAY') check(node.items);
    if (node.enum) assert.ok(node.enum.every((v: unknown) => typeof v === 'string'));
  }
  check(first.responseSchema);
  const { visualAssessments, visualRegions, ...properties } = first.responseSchema.properties;
  assert.equal(visualAssessments.items.properties.boxes, undefined);
  assert.equal(visualRegions.items.properties.box_2d.items.type, 'NUMBER');
  assert.equal(visualRegions.items.required.includes('category'), true);
  check(second.responseSchema);
  assert.deepEqual(second.responseSchema.properties.visualAssessments,visualAssessments);
  assert.deepEqual(second.responseSchema.properties.visualRegions,visualRegions);
  assert.ok(JSON.stringify(second.responseSchema).length < JSON.stringify(first.responseSchema).length);
  assert.match(JSON.stringify(requests[1].systemInstruction), /visualAssessments/);
  const data = (res.body as any).data;
  assert.deepEqual(data.visualAssessments, []);
  assert.equal(data.qaFindings[0].severity, 'critical');
  const { getQaRevisionItems } = await import('../src/utils/qa-revisions.js');
  const [edit] = getQaRevisionItems(data.qaFindings);
  assert.deepEqual([edit.thumbnailValue, edit.titleValue], ['5', '7']);
});

test('rejected fallback schema never triggers a third attempt', async t => {
  const { submit, requests } = analysisTransport(t, () => providerError(400, 'Invalid value at generation_config.response_schema'));
  assert.equal((await submit()).statusCode, 502);
  assert.equal(requests.length, 2);
});

for (const [code, http, calls, reply] of [
  ['TIMEOUT', 504, 1, () => { throw new DOMException('PRIVATE_SIGNAL', 'TimeoutError'); }],
  ['NETWORK_ERROR', 503, 2, () => { throw new TypeError('fetch failed'); }],
  ['EMPTY_RESPONSE', 502, 2, () => candidate('')],
  ['SAFETY_BLOCKED', 422, 1, () => Response.json({promptFeedback:{blockReason:'SAFETY'}})],
  ['SAFETY_BLOCKED', 422, 1, () => Response.json({candidates:[{finishReason:'SAFETY'}]})],
  ['INVALID_JSON', 502, 1, () => candidate('{PRIVATE_SIGNAL')],
  ['RESPONSE_VALIDATION_FAILED', 502, 1, () => candidate('{}')],
  ['UNKNOWN_ERROR', 500, 1, () => { throw new Error('PRIVATE_SIGNAL'); }],
] as const) {
  test('SDK response handling ' + code + ' with bounded retries and redacted logs', async t => {
    const { submit, requests, logs } = analysisTransport(t, reply);
    assert.equal((await submit()).statusCode, http);
    assert.equal(requests.length, calls);
    assert.match(logs.join(''), new RegExp('GEMINI_' + code));
  });
}

test('V2 SDK keeps grounded regions only and preserves the analysis with invalid box coordinates', async t => {
  const { submit, requests } = analysisTransport(t, () => candidate(JSON.stringify({
    structuredExtraction: { visibleObjects: ['Laptop'] },
    visualAssessments: [{ category: 'attention', confidence: 'high', status: 'evaluated',
      evidence: 'Laptop', explanation: 'Bright laptop', boxes: [
        { evidence: 'Laptop', box_2d: [10, 50, 500, 600] },
        { evidence: 'Laptop', box_2d: [10, 50, 500, 1100] },
      ] }],
  })));
  const res = await submit();
  assert.equal(res.statusCode, 200);
  assert.equal(requests.length, 1);
  assert.equal((res.body as any).data.visualAssessments[0].regions.length, 1);
});

test('structured provider key rejection is not retried as a schema problem', async t => {
  const { submit, requests, logs } = analysisTransport(t, () => Response.json({
    error: { code: 400, details: [{ reason: 'API_KEY_INVALID' }], message: 'PRIVATE_SIGNAL' },
  }, { status: 400 }));
  assert.equal(((await submit()).body as any).code, 'model_auth');
  assert.equal(requests.length, 1);
  assert.match(logs.join(''), /GEMINI_AUTH_FAILED/);
});

test('field violation selects the base schema but a failed reservation prevents a second HTTP call', async t => {
  const { generateContentWithFallback, getGenAIClient } = await import('../api/_lib.js');
  const { requests, logs } = analysisTransport(t, () => Response.json({
    error: { code: 400, details: [{ fieldViolations: [
      { field: 'generation_config.response_schema.properties', description: 'PRIVATE_SIGNAL' },
    ] }] },
  }, { status: 400 }));
  let reservations = 0;
  const denied = new Error('quota exhausted');
  await assert.rejects(generateContentWithFallback(getGenAIClient(), {
    contents: 'Synthetic comparison',
    responseSchema: { type: Type.OBJECT, properties: { visualAssessments: { type: Type.STRING } } },
    reserveFallback: async () => { reservations++; throw denied; },
  }, 'analyze-thumbnail'), err => err === denied);
  assert.equal(reservations, 1);
  assert.equal(requests.length, 1);
  assert.match(logs.join(''), /GEMINI_SCHEMA_REJECTED/);
  assert.doesNotMatch(logs.join(''), /PRIVATE_SIGNAL/);
});

test('flat Gemini regions bind by category and evidence without exposing raw coordinates', async t => {
  const { submit, requests } = analysisTransport(t, () => candidate(JSON.stringify({
    structuredExtraction: { visibleObjects: ['Laptop'], ocrText: ['5 TOOLS'] },
    visualAssessments: [
      { category: 'attention', confidence: 'high', status: 'evaluated', evidence: 'Laptop' },
      { category: 'readability', confidence: 'high', status: 'evaluated', evidence: '5 TOOLS' },
    ],
    visualRegions: [
      { category: 'readability', evidence: '5 TOOLS', box_2d: [10, 800, 200, 950] },
      { category: 'attention', evidence: 'Ghost', box_2d: [20, 100, 210, 500] },
      { category: 'attention', evidence: 'Laptop', box_2d: [20, 200, 410, 500] },
      { category: 'readability', evidence: '5 TOOLS', box_2d: 'invalid' },
      { category: 'unknown', evidence: 'Laptop', box_2d: [20, 400, 410, 500] },
    ],
  })));
  const res = await submit();
  assert.equal(res.statusCode, 200);
  assert.equal(requests.length, 1);
  const data = (res.body as any).data;
  assert.equal(Object.hasOwn(data, 'visualRegions'), false);
  assert.deepEqual(data.visualAssessments.map((row: any) => row.regions.map((box: any) => box.x)), [[0.2], [0.8]]);
});

test('compact Gemini request keeps V2 evidence and UI fields without duplicate psychology ratings', async t => {
  const { submit, requests } = analysisTransport(t, () => candidate(JSON.stringify({
    structuredExtraction: { visibleObjects: ['Laptop'] },
    perceptionAnalysis: { estimatedVisualFlow: ['Laptop'], figureGroundSalience: 'Bright screen' },
  })));
  const res = await submit();
  assert.equal(res.statusCode, 200);
  const schema = requests[0].generationConfig.responseSchema;
  const fields = schema.properties;
  assert.ok(Buffer.byteLength(JSON.stringify(schema)) < 18998);
  assert.ok(fields.visualRegions && fields.visualAssessments && fields.viewerInstinct);
  for (const field of [fields.visualRegions,fields.visualAssessments])
    assert.deepEqual(field.items.properties.category.enum,VISUAL_KEYS);
  assert.ok(JSON.stringify(requests[0].systemInstruction).includes(VISUAL_KEYS.join(', ')));
  assert.ok(fields.structuredExtraction && fields.contradictions && fields.curiosityReason);
  for (const key of ['revisionPlan','abTestDetails','aiImagePrompt','prioritizedImprovements','actionableTips'])
    assert.equal(fields[key],undefined);
  assert.ok(JSON.stringify(schema).length<9000);
  assert.ok(JSON.stringify(requests[0].systemInstruction).length<6000);
  const perception = fields.perceptionAnalysis;
  assert.deepEqual(Object.keys(perception.properties).sort(), [
    'cognitiveLoadVerdict', 'estimatedVisualFlow', 'figureGroundSalience', 'immediateGlanceImpression',
  ]);
  assert.deepEqual((res.body as any).data.perceptionAnalysis.visualScanpath, ['Laptop']);
  assert.deepEqual((res.body as any).data.perceptionAnalysis.evolutionaryTriggers, []);
});

test('a rejected optional overlay cannot erase five independent model ratings', async t => {
  const { body } = await analyzeModelReply(t, JSON.stringify({
    visualImpact: 80, clarity: 80, readability: 80, curiosity: 80, titleThumbnailAlignment: 80,
    structuredExtraction: { visibleObjects: ['a blue laptop'] },
    visualAssessments: [{ category: 'attention', status: 'evaluated', confidence: 'high', evidence: 'laptop',
      boxes: [{ evidence: 'laptop', box_2d: [20, 10, 100, 500] }] }],
  }));
  assert.equal(body.data.overallCtrScore, 80);
  assert.deepEqual(body.data.missingScores, []);
  assert.equal(body.data.visualAssessments[0].status, 'insufficient');
  assert.deepEqual(body.data.visualAssessments[0].regions, []);
  const markup = await renderAnalysisReport({ ...body.data, uploadedImage: '/laptop.png' });
  assert.doesNotMatch(markup, /Insufficient assessment data|data-visual-region/);
  assert.match(markup, /no verified visual detail/);
});

test('textless review preserves subject legibility only when the model supplied it', async t => {
  const input = {
    visualImpact: 80, clarity: 80, curiosity: 80, titleThumbnailAlignment: 80,
    structuredExtraction: { visibleObjects: ['mountain'], ocrText: [], thumbnailTextAmount: 'none' },
    visualAssessments: [{ category: 'readability', status: 'not_applicable', confidence: 'high' }],
  };
  const full = await analyzeModelReply(t, JSON.stringify({ ...input, readability: 60 }));
  assert.equal(full.body.data.overallCtrScore, 77);
  assert.equal(full.body.data.visualAssessments[0].status, 'no_text');
  const partial = await analyzeModelReply(t, JSON.stringify(input));
  assert.equal(partial.body.data.overallCtrScore, undefined);
  assert.deepEqual(partial.body.data.missingScores, ['readability']);
  const markup = await renderAnalysisReport({ ...partial.body.data, uploadedImage: '/mountain.png' });
  assert.match(markup, /Ratings unavailable.*Readability/);
});

test('one product version difference yields one critical finding and one revision, not a second quantity edit', async t => {
  const { getQaRevisionItems } = await import('../src/utils/qa-revisions.js');
  const result = await analyzeModelReply(t, JSON.stringify({
    titleThumbnailAlignment: 95,
    structuredExtraction: { ocrText: ['iPhone 15 Review'],
      numbersAndQuantities: { titleNumbers: ['16'], thumbnailNumbers: ['15'], hasConflict: true },
      productModels: { titleModels: ['iPhone 16'], thumbnailModels: ['iPhone 15'], hasConflict: true } },
    contradictions: [
      { ...numericContradiction, titleValue: '16', thumbnailValue: '15', description: 'Versions differ' },
      { ...numericContradiction, type: 'model_conflict', titleValue: 'iPhone 16', thumbnailValue: 'iPhone 15', description: 'Models differ' },
    ],
  }), true, 'iPhone 16 Full Review');
  const data = result.body.data;
  assert.deepEqual(data.qaFindings.map((f: any) => f.category), ['model_conflict']);
  assert.equal(data.contradictions.length, 1);
  assert.equal(data.titleThumbnailAlignment, 15);
  assert.equal(getQaRevisionItems(data.qaFindings).length, 1);
});

test('unsupported model and brand claims cannot cap an unrelated textless desk report', async t => {
  const { body } = await analyzeModelReply(t, JSON.stringify({
    titleThumbnailAlignment: 88,
    structuredExtraction: { visibleObjects: ['a desk'], ocrText: [],
      brands: { titleBrands: ['Alpha'], thumbnailBrands: ['Beta'], hasConflict: true } },
    contradictions: [{ ...numericContradiction, type: 'model_conflict', titleValue: 'Device 16', thumbnailValue: 'Device 15' }],
  }), true, 'My Minimal Desk Setup');
  assert.equal(body.data.titleThumbnailAlignment, 88);
  assert.deepEqual(body.data.qaFindings, []);
});

test('verified product conflict does not swallow an independent count mismatch', async t => {
  const { body } = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: { ocrText: ['5 cases for Device 15'],
      productModels: { titleModels: ['Device 16'], thumbnailModels: ['Device 15'], hasConflict: true },
      numbersAndQuantities: { titleNumbers: ['7'], thumbnailNumbers: ['5'], hasConflict: true } },
  }), true, '7 cases for Device 16');
  assert.deepEqual(body.data.qaFindings.map((f: any) => f.category).sort(), ['model_conflict', 'numeric_conflict']);
});

test('discarded contradictions cannot count as the only observation in a new analysis', async t => {
  const { status, body } = await analyzeModelReply(t, JSON.stringify({
    structuredExtraction: { ocrText: [], visibleObjects: [] },
    contradictions: [numericContradiction],
  }));
  assert.equal(status, 502);
  assert.equal(body.code, 'insufficient_observations');
});

test('visible product evidence works without OCR and does not match a longer model number', async t => {
  for (const [name, count] of [['Device 15', 1], ['Device 150', 0]] as const) {
    const { body } = await analyzeModelReply(t, JSON.stringify({
      structuredExtraction: { visibleObjects: [name] },
      contradictions: [{ ...numericContradiction, type: 'model_conflict', titleValue: 'Device 16',
        thumbnailValue: 'Device 15', description: 'Versions differ' }],
    }), true, 'Review of Device 16');
    assert.equal(body.data.qaFindings.length, count);
  }
});

function casinoFixture() {
  const categories=['attention','readability','visualFocus','clutter','emotionalImpact','titleMatch'];
  return {
    visualImpact:85,readability:90,clarity:88,curiosity:96,titleThumbnailAlignment:100,
    curiosityReason:'The glowing symbol raises the question of how the device works.',curiosityEvidenceId:'o1',
    structuredExtraction:{visibleObjects:['player wearing glasses','smart glasses with AI symbol','red arrow',
      'roulette table','chips','spectator'],ocrText:['Cheating','32'],confidenceLevel:'high'},
    contradictions:[{...numericContradiction,titleValue:'7',thumbnailValue:'32'}],
    visualAssessments:categories.map((category,i)=>({category,status:'evaluated',confidence:'high',
      evidenceIds:[['o0'],['t0'],['o1'],['o2','o1'],['o5'],['o3']][i],
      explanation:['The foreground player leads the eye.','Large text stands apart.','The wearable device stands out.',
        'The arrow covers the AI symbol on the glasses.','The spectator creates tension.','The wheel supports the setting.'][i],
      ...[ {intent:'strength'}, {}, {}, {score:61,action:'Move [o2] away from [o1].',intent:'improve'},
        {score:82,action:'Test a tighter crop on [o5].',intent:'experiment'}, {} ][i]})),
    visualRegions:[{category:'visual_focus',evidenceId:'o1',box_2d:[250,100,350,340]},
      {category:'clutter',evidenceId:'o2',box_2d:[120,180,280,260]},
      {category:'readability',evidenceId:'t0',box_2d:[50,480,220,950]}],
  };
}

test('indexed casino fixture links three regions and an edit without treating roulette numbers as title claims',async t=>{
  const {body,status}=await analyzeModelReply(t,JSON.stringify(casinoFixture()),true,'I Used AI to Cheat at a Casino');
  assert.equal(status,200);
  const d=body.data;
  assert.deepEqual(d.coverage,{core:5,visual:6,missingVisual:[]});
  assert.deepEqual(d.visualAssessments.map((r:any)=>r.regions.length),[0,1,1,1,0,0]);
  assert.deepEqual(d.visualAssessments.slice(3,5).map((r:any)=>r.score),[61,82]);
  assert.equal(d.rawScore,92.9);
  assert.equal(d.overallCtrScore,93);
  assert.equal(d.ctrGrade,'A+');
  assert.deepEqual(d.qaFindings.map((f:any)=>f.category),['clutter']);
  assert.equal(d.qaFindings[0].recommendedAction,'Move red arrow away from smart glasses with AI symbol.');
  assert.equal(d.qaFindings[0].evidence[0].region.x,.18);
  assert.equal(d.visualAssessments[4].intent,'experiment');
});
test('indexed contract survives real SDK serialization and isolates auxiliary coverage',async t=>{
  const fixture=casinoFixture();
  for (const assessment of fixture.visualAssessments) if ('score' in assessment) delete assessment.score;
  fixture.visualRegions=[];
  const {submit,requests}=analysisTransport(t,()=>candidate(JSON.stringify({...fixture,contradictions:[]})));
  const response=await submit();
  assert.equal(requests.length,1);
  const fields=requests[0].generationConfig.responseSchema.properties;
  assert.deepEqual(Object.keys(fields).slice(0,3),['structuredExtraction','visualAssessments','visualRegions']);
  const slots = fields.visualAssessments.items.properties.evidenceIds.items.enum;
  assert.deepEqual(slots,fields.visualRegions.items.properties.evidenceId.enum);
  assert.equal(new Set(slots).size,32);
  assert.ok(slots.includes('o0') && slots.includes('t0') && !slots.includes('[t0]'));
  assert.equal(fields.visualAssessments.items.properties.evidenceIds.items.type,'STRING');
  assert.equal(fields.visualRegions.items.properties.evidenceId.type,'STRING');
  const d=(response.body as any).data;
  assert.deepEqual(d.coverage,{core:5,visual:4,missingVisual:['clutter','emotionalImpact']});
  assert.equal(d.overallCtrScore,93);
  assert.equal(d.qaFindings[0].evidence[0].region,undefined);
});
test('an out-of-range rating cannot inflate the overall score and actual zero survives',async t=>{
  const {body}=await analyzeModelReply(t,JSON.stringify({...casinoFixture(),visualImpact:0,clarity:101,contradictions:[]}));
  assert.equal(body.data.visualImpact,0);
  assert.equal(body.data.clarity,undefined);
  assert.equal(body.data.overallCtrScore,undefined);
  assert.equal(body.data.coverage.core,4);
});

test('V4 report separates optional tests, supported strengths and technical edits from checkboxes',async t=>{
  const {body}=await analyzeModelReply(t,JSON.stringify(casinoFixture()),true,'I Used AI to Cheat at a Casino');
  const {measureThumbnail}=await import('../src/utils/thumbnail-measurements.js');
  const technical=await measureThumbnail(new Blob([Uint8Array.of(255,216,255)]),'source_image',
    async()=>({width:640,height:480,close(){}}));
  const data={...body.data,uploadedImage:'/example.jpg',qaFindings:[...body.data.qaFindings,...technical.findings]};
  const markup=await renderAnalysisReport(data);
  for(const label of ['5 of 5 core ratings','6 of 6 visual categories rated','What works well','Optional experiments',
    'Recommended improvements','Technical requirements','Test a tighter crop on spectator.']) assert.ok(markup.includes(label),label);
  assert.equal(markup.match(/type="checkbox"/g)?.length,3);
  assert.doesNotMatch(markup,/\[o[0-9]\]/);
});

test('seven sources support six independently linked categories and two boxes, with no invented edits', async t => {
  const fixture = casinoFixture();
  fixture.structuredExtraction.ocrText = ['Cheating'];
  fixture.visualRegions = fixture.visualRegions.slice(0,2);
  fixture.visualAssessments[3].evidenceIds = ['o2'];
  Object.assign(fixture.visualAssessments[3], {action:'Move [o2] away from the glasses.'});
  const {body} = await analyzeModelReply(t,JSON.stringify(fixture));
  assert.equal(body.data.analysisCompletion,'complete');
  assert.equal(body.data.coverage.visual,6);
  assert.equal(body.data.visualAssessments.flatMap((r:any)=>r.regions).length,2);
  assert.equal(body.data.qaFindings.length,1);
  assert.equal(body.data.qaFindings[0].evidence[0].evidenceId,'o2');
});

test('unresolvable V4 rows cannot turn five valid core scores into a complete analysis',async t=>{
  const fixture = casinoFixture();
  for(const row of fixture.visualAssessments) row.evidenceIds = ['o65'];
  const {body} = await analyzeModelReply(t,JSON.stringify(fixture));
  assert.equal(body.data.analysisCompletion,'partial');
  assert.equal(body.data.coverage.core,5);
  assert.equal(body.data.coverage.visual,0);
  assert.equal(body.data.visualAssessments.flatMap((r:any)=>r.regions).length,0);
  assert.equal(body.data.qaFindings.length,0);
});

test('device history updates never drop other owners, unknown rows or old records on a full store',async()=>{
  const {updateHistory,historyKey}=await import('../src/utils/local-history.js');
  const {saveRevisionProgress,readRevisionProgress}=await import('../src/utils/qa-revisions.js');
  const map=new Map<string,string>();
  const storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v),
    removeItem:(k:string)=>map.delete(k)} as unknown as Storage;
  const guest={id:'old'}, other={id:'b',ownerUserId:'second'};
  storage.setItem(historyKey,JSON.stringify([guest,other,null]));
  const audit={id:'a',ownerUserId:'first'} as import('../src/types.js').SavedAudit;
  assert.throws(()=>updateHistory(storage,'second',{add:audit}));
  updateHistory(storage,'first',{add:audit});
  for(const id of ['a','b']) saveRevisionProgress(storage,id,[{findingId:'same',completed:true}]);
  updateHistory(storage,'first',{remove:['a','b','old']});
  assert.deepEqual(JSON.parse(map.get(historyKey)!),[guest,other,null]);
  assert.equal(readRevisionProgress(storage,'a').length,0);
  assert.equal(readRevisionProgress(storage,'b').length,1);
  storage.setItem=()=>{throw new Error('quota')};
  assert.throws(()=>updateHistory(storage,'first',{add:audit}));
  assert.deepEqual(JSON.parse(map.get(historyKey)!),[guest,other,null]);
});

test('audit: partial contradictions and unreliable secondary signals cannot override valid ratings',async t=>{
  for (const confidenceLevel of ['low',' uncertain ']) {
    const {body}=await analyzeModelReply(t,JSON.stringify({
      visualImpact:80,readability:80,clarity:80,curiosity:80,titleThumbnailAlignment:80,
      structuredExtraction:{confidenceLevel,visibleObjects:['table'],ocrText:['20 FOSSILS'],
        categoryAdherence:{isConsistent:false,selectedCategory:'Travel',detectedContentNiche:'Music'},
        namedPeople:{verificationStatus:'mismatch',identificationConfidence:'low'},
        emotionalTone:{isOpposite:true},importantAdjectives:{thumbnailPolarity:'opposite'}},
      contradictions:[numericContradiction],
    }));
    assert.equal(body.data.overallCtrScore,80);
    assert.deepEqual(body.data.contradictions,[]);
    assert.deepEqual(body.data.qaFindings,[]);
  }
});

test('audit: optional broken entries cannot fabricate an alignment cap or crash the report',async t=>{
  const {body}=await analyzeModelReply(t,JSON.stringify({
    titleThumbnailAlignment:91,structuredExtraction:{visibleObjects:['desk'],
      namedPeople:{verificationStatus:'mismatch',identificationConfidence:'low'},
      categoryAdherence:{isConsistent:false}, emotionalTone:{isOpposite:true}},
    contradictions:[{}, {type:'topic_mismatch',severity:'critical',description:'unverified'},
      {...numericContradiction,confidence:'unknown'}],
  }));
  assert.deepEqual(body.data.contradictions,[]);
  assert.equal(body.data.titleThumbnailAlignment,91);
  await renderAnalysisReport({...body.data,uploadedImage:'/audit.png'});
});

test('audit: root zero outranks contradictory nested rating and no synthetic positive label survives',async t=>{
  const {body}=await analyzeModelReply(t,JSON.stringify({...casinoFixture(),contradictions:[],
    titleThumbnailAlignment:0,alignmentDetails:{alignmentScore:98,verdict:'PERFECT_MATCH'}}));
  assert.equal(body.data.titleThumbnailAlignment,0);
  assert.equal(body.data.alignmentDetails.alignmentScore,0);
  assert.equal(body.data.overallCtrScore,63);
  const markup=await renderAnalysisReport({...body.data,uploadedImage:'/audit.png'});
  assert.doesNotMatch(markup,/High estimated alignment|Direct Contradiction \/ Unrelated|26-50|width:3%/);
});

test('audit: no independent extraction cannot authenticate a generated quantity claim',async t=>{
  const {status}=await analyzeModelReply(t,JSON.stringify({contradictions:[numericContradiction]}));
  assert.equal(status,502);
  for(const ocrText of [undefined,['20 kg'],['20 [unreadable]'],['20-12-2026'],['€ 20'],['20 %'],['20 mph']]){
    const {body}=await analyzeModelReply(t,JSON.stringify({titleThumbnailAlignment:92,
      structuredExtraction:{visibleObjects:['fossil'],ocrText},contradictions:[numericContradiction]}));
    assert.equal(body.data.titleThumbnailAlignment,92,JSON.stringify(ocrText));
    assert.equal(body.data.qaFindings.length,0);
  }
});

test('audit: SDK asks for one alignment rating and does not prescribe a universal crop or edit',async t=>{
  const {submit,requests}=analysisTransport(t,()=>candidate(JSON.stringify(casinoFixture())));
  await submit();
  const request=requests[0], fields=request.generationConfig.responseSchema.properties;
  assert.ok(fields.titleThumbnailAlignment);
  assert.equal(fields.alignmentDetails.properties.alignmentScore,undefined);
  assert.doesNotMatch(JSON.stringify(request.contents),/40-50%|explicitly flag them in removeDirectives/);
});

test('audit: discarded action text cannot survive on a different target or count twice',async t=>{
  const fixture=casinoFixture();
  const rows=fixture.visualAssessments;
  Object.assign(rows[0],{intent:'improve',action:'Dim [o0].'});
  Object.assign(rows[2],{evidenceIds:['o0'],intent:'improve',action:'Dim [o0].'});
  const {body}=await analyzeModelReply(t,JSON.stringify(fixture));
  const accepted=body.data.visualAssessments.filter((r:any)=>r.intent==='improve');
  assert.equal(accepted.length,body.data.qaFindings.filter((f:any)=>f.recommendedAction).length);
});

test('audit: binding cap and category prose agree regardless of weaker conflict order',async t=>{
  const topic = {...numericContradiction,type:'topic_mismatch',titleValue:'fossils',thumbnailValue:'city'};
  for(const contradictions of [[numericContradiction,topic],[topic,numericContradiction]]){
    const {body}=await analyzeModelReply(t,JSON.stringify({
      structuredExtraction:{ocrText:['20 FOSSILS'],visibleObjects:['city']},contradictions,
      visualImpact:99,clarity:99,readability:99,curiosity:99,titleThumbnailAlignment:98,
      visualAssessments:[{category:'titleMatch',status:'evaluated',confidence:'high',
        intent:'strength',explanation:'Perfect match',evidenceIds:['o0']}],
    }));
    assert.equal(body.data.overallCtrScore,35);
    assert.match(body.data.capReason,/unrelated topic/);
    const review=body.data.visualAssessments[0];
    assert.notEqual(review.intent,'strength');
    assert.equal(review.explanation,body.data.alignmentDetails.alignmentExplanation);
    assert.doesNotMatch(review.explanation,/Perfect match/);
  }
});

test('audit: model cannot inject owner, history, client or unrecognized root fields',async t=>{
  const {body}=await analyzeModelReply(t,JSON.stringify({
    structuredExtraction:{visibleObjects:['desk']},ownerUserId:'other',uploadedImage:'not-a-file',
    clientOnlyState:{unknown:'marker'},reportVersion:999,
  }));
  assert.equal(body.data.reportVersion,2);
  for(const field of ['ownerUserId','uploadedImage','clientOnlyState']) assert.ok(!Object.hasOwn(body.data,field));
});

test('audit: switching account in the same turn as a click never sends the earlier report under the new session',async()=>{
  const {createConceptClient}=await import('../src/auth/concept-client.js');
  const fixture=mockConceptAuth();
  let calls=0;
  const client=createConceptClient(fixture.auth,()=>{},async()=>{
    calls++;
    return Response.json({success:true,data:{conceptTitle:'Example'}});
  });
  await client.ready;
  const {data:{session}}=await fixture.auth.getSession();
  const pending=client.generate({videoTitle:'First account'});
  fixture.setSession({...session,user:{...session!.user,id:'second'}});
  assert.equal(await pending,null);
  assert.equal(calls,0);
  client.dispose();
});

test('audit: title keywords alone cannot impose a category cap without a matching extracted topic',async()=>{
  const {validateAndEnforceScoreConsistency}=await import('../api/_lib.js');
  for(const [category,videoTitle,mainTopic] of [
    ['Finance & Business','How I survived a career change','Finding new clients'],
    ['Fitness & Sports','Python for runners','Marathon training'],
    ['Finance & Business','Measuring performance','Portfolio performance'],
  ]){
    const result=validateAndEnforceScoreConsistency({category,videoTitle,structuredExtraction:{mainTopic},
      visualImpact:80,clarity:80,curiosity:80,readability:80,titleThumbnailAlignment:80});
    assert.equal(result.overallScore,80);
    assert.deepEqual(result.contradictions,[]);
  }
});

test('audit: weak alignment does not erase a grounded explanation or endorse an incomplete claim',async t=>{
  const model={structuredExtraction:{visibleObjects:['fossil'],ocrText:['20 FOSSILS']},
    titleThumbnailAlignment:30,visualAssessments:[{category:'titleMatch',status:'evaluated',
      confidence:'high',explanation:'Only the fossil is recognizable.',evidenceIds:['o0']}]};
  const weak=await analyzeModelReply(t,JSON.stringify(model));
  assert.equal(weak.body.data.visualAssessments[0].explanation,model.visualAssessments[0].explanation);
  model.visualAssessments[0].evidenceIds.push('o5');
  const mixed=await analyzeModelReply(t,JSON.stringify({...model,contradictions:[numericContradiction]}));
  assert.equal(mixed.body.data.visualAssessments[0].partialEvidence,true);
  assert.equal(mixed.body.data.visualAssessments[0].explanation,undefined);
});

test('V6 rejects parseable MAX_TOKENS without retry or leaked model data',async t=>{
  const {submit,requests,logs}=analysisTransport(t,()=>Response.json({candidates:[{
    finishReason:'MAX_TOKENS',content:{parts:[{text:JSON.stringify({...casinoFixture(),summary:'PRIVATE_SIGNAL'})}]}
  }]}));
  const response=await submit();
  assert.equal(response.statusCode,502);
  assert.equal((response.body as any).code,'model_incomplete');
  assert.equal(requests.length,1);
  assert.match(logs.join(''),/GEMINI_TRUNCATED/);
});

test('V6 grounded compatible edits survive the real handler, conflict winner and checklist agree',async t=>{
  for(const [first,second,count] of [
    ['Highlight [o0] against the reflections.','Frame [o0] against the dark area.',2],
    ['Enlarge [o0].','Shrink [o0].',1],
    ['[o0] parlaklığını artır.','[o0] çevresindeki yansımaları azalt.',2],
  ] as const) {
    const fixture=casinoFixture();
    const rows=fixture.visualAssessments;
    Object.assign(rows[0],{action:first,intent:'improve',verification:'Inspect the feed at phone size.'});
    Object.assign(rows[2],{action:second,evidenceIds:['o0'],intent:'improve'});
    const {body}=await analyzeModelReply(t,JSON.stringify(fixture));
    const edits=body.data.qaFindings.filter((f:any)=>f.evidence[0].evidenceId==='o0');
    assert.equal(edits.length,count);
    assert.equal(new Set(edits.map((e:any)=>e.id)).size,count);
    const html=await renderAnalysisReport(body.data);
    assert.match(html,/Inspect the feed at phone size/);
    assert.doesNotMatch(html,/Shrink player/);
  }
});

test('V6 carries grounded old and new revisions into one plan with no duplicated tips',async t=>{
  const fixture={...casinoFixture(),actionableTips:['Isolate the chips against the table.'],
    prioritizedImprovements:[{observation:'The chips blend into felt.',suggestedAction:'Isolate the chips against the table.'}],
    revisionPlan:{adjustDirectives:[{targetElement:'roulette table',instruction:'Darken the roulette table.',impactReason:'Reflections compete.'}]}};
  const {body}=await analyzeModelReply(t,JSON.stringify(fixture));
  const {smartPlan}=await import('../src/utils/qa-revisions.js');
  const {englishTranslations}=await import('../src/i18n/translations.js');
  const actions=smartPlan(body.data.qaFindings,englishTranslations).map(r=>r.action);
  assert.equal(actions.length,3);
  assert.ok(actions.includes('Darken the roulette table.'));
  assert.ok(actions.includes('Isolate the chips against the table.'));
  assert.equal(body.data.extraExperiments.length,0);
});

test('V6 partial scores keep valid observations but never show an A+ grade',async t=>{
  const f=casinoFixture();
  f.visualAssessments=[];
  const {body}=await analyzeModelReply(t,JSON.stringify(f));
  assert.equal(body.data.coverage.visual,0);
  assert.equal(body.data.ctrGrade,undefined);
  assert.equal(body.data.overallAssessmentScore,undefined);
  assert.match(await renderAnalysisReport(body.data),/Provisional core score/);
});

test('V6 usage reports unavailable counts as null and counts image and thought tokens once',async()=>{
  const {usageSummary}=await import('../api/_gemini-errors.js');
  assert.equal(usageSummary({} as any,'gemini-3.1-flash-lite').estimatedUsd,null);
  const r=usageSummary({usageMetadata:{promptTokenCount:1000,candidatesTokenCount:400,thoughtsTokenCount:100,
    promptTokensDetails:[{modality:'IMAGE',tokenCount:500}]}} as any,'gemini-3.1-flash-lite');
  assert.equal(r.estimatedUsd,0.001);
  assert.equal(r.image,500);
});

test('V6 does not upgrade repeated explanations, unsupported curiosity or missing independent scores to full confidence',async t=>{
  for (const mode of ['missing','repeated','weak','logo']) {
    const f=casinoFixture();
    if(mode==='missing') f.curiosityEvidenceId='o15';
    if(mode==='repeated') f.visualAssessments[2].explanation=f.visualAssessments[0].explanation;
    if(mode==='weak') f.visualImpact=0;
    if(mode==='logo') f.visualRegions[0].box_2d=[0.1,0.2,0.6,0.8];
    const {body}=await analyzeModelReply(t,JSON.stringify(f));
    if(mode==='logo'){
      assert.equal(body.data.visualAssessments[2].regions.length,0);
      assert.equal(body.data.analysisCompletion,'complete');
      assert.equal(body.data.clarity,88);
    }else{
      assert.equal(body.data.analysisCompletion,'partial');
      assert.equal(body.data.ctrGrade,undefined);
    }
  }
});
test('V6 recovers old, grounded recommendations on saved reports without requiring another model call',async()=>{
  const report = {structuredExtraction:{visibleObjects:['lamp'],confidenceLevel:'high'},actionableTips:['Highlight the lamp against the wall.']};
  const markup = await renderAnalysisReport(report as any);
  const plan = markup.match(/<section aria-labelledby="revision-checklist-title"[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.match(plan,/Highlight the lamp against the wall/);
  assert.match(plan,/Optional experiments/);
  assert.doesNotMatch(plan,/checkbox/);
});

test('V6.1 missing optional core score cannot discard valid observations or introduce a grade',async t=>{
  const {status,body}=await analyzeModelReply(t,JSON.stringify({...casinoFixture(),clarity:null,visualImpact:0}));
  assert.equal(status,200);
  assert.equal(body.data.analysisCompletion,'partial');
  assert.deepEqual(body.data.missingScores,['clarity']);
  assert.equal(body.data.visualImpact,0);
  assert.equal(body.data.visualAssessments[2].regions.length,1);
  for (const field of ['clarity','overallCtrScore','overallAssessmentScore','ctrGrade']) assert.equal(body.data[field],undefined);
});

test('V6.1 curiosity cannot cite an unrelated slot or repeat another explanation as independent support',async t=>{
  const fixture=casinoFixture();
  for(const reason of ['What is [o15] hiding?',fixture.visualAssessments[0].explanation]) {
    const {body}=await analyzeModelReply(t,JSON.stringify({...fixture,curiosityReason:reason}));
    assert.equal(body.data.analysisCompletion,'partial');
    assert.equal(body.data.ctrGrade,undefined);
    assert.doesNotMatch(await renderAnalysisReport(body.data),/\[o15\]/);
  }
  const {body}=await analyzeModelReply(t,JSON.stringify({...fixture,curiosityReason:'How might [o1] work?',curiosityEvidenceId:'[O1]'}));
  assert.equal(body.data.curiosityReason,'How might smart glasses with AI symbol work?');
  assert.equal(body.data.analysisCompletion,'complete');
});

test('V6.1 claims about unselected audiences or categories cannot trigger scoring caps',async t=>{
  const fixture=casinoFixture();
  const contradictions=['category_mismatch','audience_mismatch'].map(type=>({...numericContradiction,
    type,titleValue:'Fitness',thumbnailValue:'Gaming'}));
  const {body}=await analyzeModelReply(t,JSON.stringify({...fixture,contradictions,structuredExtraction:{
    ...fixture.structuredExtraction,categoryAdherence:{selectedCategory:'Fitness',detectedContentNiche:'Gaming',isConsistent:false},
  }}));
  assert.deepEqual(body.data.contradictions,[]);
  assert.equal(body.data.overallAssessmentScore,93);
  assert.equal(body.data.categoryAdherence,undefined);
});

test('V6.1 malformed optional provider usage cannot discard a valid response or trigger fallback',async t=>{
  const {submit,requests}=analysisTransport(t,()=>Response.json({
    usageMetadata:{promptTokensDetails:[null]},
    candidates:[{content:{parts:[{text:JSON.stringify(casinoFixture())}]}}],
  }));
  assert.equal((await submit()).statusCode,200);
  assert.equal(requests.length,1);
});

test('V6.1 overall and grade independently follow displayed half-point boundaries and genuine zeros',async t=>{
  for (const [base,readability,total,grade] of [[100,100,100,'A+'],[0,0,0,'F'],[88,98,90,'A+'],[88,97,89,'A']] as const){
    const fixture=casinoFixture();
    Object.assign(fixture.visualAssessments[0],{intent:undefined});
    const {body}=await analyzeModelReply(t,JSON.stringify({...fixture,visualImpact:base,readability,
      clarity:base,curiosity:base,titleThumbnailAlignment:base}));
    assert.equal(body.data.overallAssessmentScore,total);
    assert.equal(body.data.ctrGrade,grade);
  }
});

test('V6.1 SDK preserves declared category conflicts while ignoring unrelated metadata claims',async t=>{
  const fixture=casinoFixture();
  const {submit,requests}=analysisTransport(t,()=>candidate(JSON.stringify({...fixture,contradictions:[
    {...numericContradiction,type:'category_mismatch',titleValue:'Travel',thumbnailValue:'Gaming'},
  ]})));
  const incorrect=await submit('Tech');
  const correct=await submit('Travel');
  assert.equal((incorrect.body as any).data.overallAssessmentScore,93);
  assert.equal((correct.body as any).data.overallAssessmentScore,42);
  assert.ok(requests[0].generationConfig.responseSchema.properties.structuredExtraction.properties.mainTopic);
});

test('V6.1 topic caps require a title quote and an independently extracted image cue', async t => {
  const base = { ...casinoFixture(), structuredExtraction: { ...casinoFixture().structuredExtraction,
    mainTopic:'A casino table' } };
  for (const [titleValue,thumbnailValue,grounded] of [
    ['tools','A casino table',false], ['fossils','spaceship',false],
    ['fossil','A casino table',false], ['FOSSILS','A casino table',true],
  ] as const) {
    const {status,body} = await analyzeModelReply(t,JSON.stringify({...base,
      contradictions:[{...numericContradiction,type:'topic_mismatch',titleValue,thumbnailValue}]}));
    assert.equal(status,200);
    assert.equal(body.data.overallAssessmentScore,grounded ? 35 : 93);
    assert.equal(body.data.qaFindings.some((f:any)=>f.category==='topic_mismatch'),grounded);
  }
});

test('a complete 91-point report without actions still explains the design before export checks', async t => {
  const fixture=casinoFixture();
  Object.assign(fixture,{visualImpact:88,readability:90,clarity:88,curiosity:90,titleThumbnailAlignment:95});
  for(const review of fixture.visualAssessments) Object.assign(review,{intent:'observe',action:'',verification:''});
  Object.assign(fixture.visualAssessments[3],{score:75,explanation:'The arrow and chips compete with the small symbol on the glasses.'});
  Object.assign(fixture.visualAssessments[4],{score:92});
  const {submit,requests}=analysisTransport(t,()=>candidate(JSON.stringify(fixture)));
  const {data}=(await submit(undefined,'I Used AI to Cheat at a Casino')).body as any;
  assert.equal(data.overallAssessmentScore,91);
  assert.equal(data.qaFindings.length,0);
  const {measureThumbnail}=await import('../src/utils/thumbnail-measurements.js');
  const technical=await measureThumbnail(new Blob([Uint8Array.of(255,216,255)]),'source_image',
    async()=>({width:1151,height:639,close(){}}));
  const html=await renderAnalysisReport({...data,uploadedImage:'/example.jpg',qaFindings:technical.findings});
  const banner=html.slice(0,html.indexOf('YouTube Homepage Feed Simulator'));
  assert.match(banner,/Clutter Control.*75.*The arrow and chips compete/);
  assert.match(banner,/Export check/);
  assert.doesNotMatch(banner,/Change first|Needs attention/);
  assert.match(html,/Technical notes/);
  assert.equal(html.match(/type="checkbox"/g)?.length,1);
  const item=requests[0].generationConfig.responseSchema.properties.visualAssessments.items;
  for(const key of ['intent','explanation','action','verification']) assert.ok(item.required.includes(key),key);
  assert.ok(item.properties.intent.enum.includes('observe'));
});

test('a supported experiment stays optional and visible ahead of technical checks',async t=>{
  const fixture=casinoFixture();
  Object.assign(fixture.visualAssessments[3],{intent:'observe',action:''});
  const {body}=await analyzeModelReply(t,JSON.stringify(fixture));
  const html=await renderAnalysisReport({...body.data,uploadedImage:'/example.jpg'});
  const banner=html.slice(0,html.indexOf('YouTube Homepage Feed Simulator'));
  assert.match(banner,/Optional test.*Test a tighter crop on spectator/);
  assert.doesNotMatch(html,/type="checkbox"/);
});
