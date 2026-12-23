export type ContradictionType =
  | 'topic_mismatch'
  | 'category_mismatch'
  | 'audience_mismatch'
  | 'numeric_conflict'
  | 'brand_conflict'
  | 'model_conflict'
  | 'person_mismatch'
  | 'emotional_conflict'
  | 'adjective_polarity_conflict'
  | 'language_mismatch'
  | 'unsupported_claim'
  | 'duplicate_information'
  | 'insufficient_evidence';

export interface ContradictionItem {
  type: ContradictionType;
  severity: 'critical' | 'major' | 'minor';
  description: string;
  titleValue?: string;
  thumbnailValue?: string;
  confidence?: 'high' | 'medium' | 'low';
}

export interface CategoryAdherence {
  selectedCategory: string;
  detectedContentNiche: string;
  isConsistent: boolean;
  nicheSpecificCritique: string;
}

export interface TargetAudienceFit {
  statedAudience: string;
  appealScore: number;
  personaSpecificCritique: string;
}

export interface StructuredExtraction {
  mainTopic: string;
  visibleObjects: string[];
  ocrText: string[];
  categoryAdherence?: CategoryAdherence;
  targetAudienceFit?: TargetAudienceFit;
  numbersAndQuantities: {
    titleNumbers: string[];
    thumbnailNumbers: string[];
    hasConflict: boolean;
    details?: string;
  };
  namedPeople: {
    titlePeople: string[];
    thumbnailPeople: string[];
    identificationConfidence: 'high' | 'medium' | 'low';
    verificationStatus: 'verified' | 'unverified' | 'mismatch' | 'not_applicable';
    notes?: string;
  };
  brands: {
    titleBrands: string[];
    thumbnailBrands: string[];
    hasConflict: boolean;
    details?: string;
  };
  productModels: {
    titleModels: string[];
    thumbnailModels: string[];
    hasConflict: boolean;
    details?: string;
  };
  locations?: string[];
  emotionalTone: {
    titleTone: string;
    thumbnailTone: string;
    isOpposite: boolean;
  };
  importantAdjectives: {
    titleAdjectives: string[];
    thumbnailPolarity: 'consistent' | 'opposite' | 'neutral';
    notes?: string;
  };
  detectedLanguage: {
    titleLanguage: string;
    thumbnailTextLanguage?: string;
    targetAudienceLanguage?: string;
    hasMismatch: boolean;
  };
  thumbnailTextAmount: 'none' | 'minimal' | 'moderate' | 'heavy';
  visualQuality: 'low' | 'medium' | 'high';
  confidenceLevel: 'high' | 'medium' | 'low';
}

export interface VideoInput {
  videoTitle: string;
  videoTopic: string;
  videoContext?: string;
  targetAudience: string;
  category: string;
  hasOwnThumbnail: boolean;
  thumbnailImage: string | null; // Base64
  imageMeasurementFindings?: QaFinding[];
  emotionGoal?: string;
  customStyle?: string;
}

export interface ColorPaletteItem {
  hex: string;
  role: string;
  reason: string;
}

export interface PrioritizedImprovement {
  observation: string;
  suggestedAction: string;
  reason: string;
  tradeoffOrUncertainty: string;
}

export interface HypothesisAnalysis {
  specificChange: string;
  whyItMightHelp: string;
  whatItMightWeaken: string;
  testComparison: string;
}

export interface ABTestDetails {
  alternativeTitle: string;
  thumbnailConcept: {
    mainObject: string;
    background: string;
    colorPalette: string;
    lighting: string;
    textOverlay: string;
    cameraAngle: string;
    focalPoint: string;
    targetEmotion: string;
  };
  hypothesisAnalysis?: HypothesisAnalysis;
  whyItsStronger?: {
    attentionReason?: string;
    psychologicalPrinciples?: string;
    firstTwoSecondsImpact?: string;
  };
  expectedImpact: {
    variableTested?: string;
    confidenceLevel?: 'Exploratory' | 'Moderate' | 'High' | string;
    primaryMetricToWatch?: string;
    tradeoffOrRisk?: string;
    abTestPriority: 'High' | 'Medium' | 'Low' | string;
    ctrPotentialStars?: number;
    curiosityStars?: number;
    visualAttentionStars?: number;
    emotionalImpactStars?: number;
  };
}

export interface EvolutionaryTriggerItem {
  triggerName: string;
  score: number;
  status: 'OPTIMAL' | 'MODERATE' | 'UNDERUTILIZED' | 'OVERSTIMULATING' | string;
  analysis: string;
  psychologicalContext?: string;
  evolutionaryMechanism?: string;
}

export interface PerceptionManagementDetails {
  // Grounded viewer psychology and attention fields
  visualAttentionHeuristicScore?: number;
  compositionClarityScore?: number;
  immediateGlanceImpression?: string;
  estimatedVisualFlow?: string[];
  prioritizedDesignSuggestions?: string[];

  // Backward compatibility aliases
  primitiveBrainScore: number;
  perceptionManagementScore: number;
  first50msGistComprehension: string;
  cognitiveLoadVerdict: 'OPTIMAL_MINIMALIST' | 'BALANCED' | 'COGNITIVE_OVERLOAD' | string;
  figureGroundSalience: string;
  framingPsychology: string;
  visualScanpath: string[];
  evolutionaryTriggers: EvolutionaryTriggerItem[];
  actionableNeuroHacks: string[];
  executiveSummary: string;
}

export interface SemanticAlignmentDetails {
  verdict:
    | 'PERFECT_MATCH'
    | 'STRONG_MATCH'
    | 'COMPLEMENTARY_PAIR'
    | 'REPRESENTATIVE_MOMENT'
    | 'MODERATE_ALIGNMENT'
    | 'WEAK_OR_ABSTRACT'
    | 'CONTRADICTORY_OR_UNRELATED'
    | string;
  relationshipType?:
    | 'DIRECT_CONTRADICTION'
    | 'UNRELATED'
    | 'REPRESENTATIVE_MOMENT'
    | 'COMPLEMENTARY_PAIR'
    | 'DIRECT_REINFORCEMENT'
    | string;
  detectedVisualElements: string;
  titleCorePromise: string;
  logicalConsistency: string;
  alignmentScore?: number;
  alignmentExplanation: string;
  alignmentRecommendation: string;
  missingContextNotice?: string;
  structuredExtraction?: StructuredExtraction;
  contradictions?: ContradictionItem[];
}

export interface ActionableDirective {
  actionType: 'ADD' | 'REMOVE' | 'ADJUST';
  targetElement: string;
  instruction: string;
  suggestedText?: string;
  placement?: string;
  impactReason: string;
}

export interface ThumbnailRevisionPlan {
  executiveSummary: string;
  addDirectives: ActionableDirective[];
  removeDirectives: ActionableDirective[];
  adjustDirectives: ActionableDirective[];
}

export const VISUAL_KEYS = ['attention','readability','visualFocus','clutter','emotionalImpact','titleMatch'] as const;
export const AI_QA_CATEGORIES = [
  ...VISUAL_KEYS,
  'topic_mismatch',
  'category_mismatch',
  'audience_mismatch',
  'numeric_conflict',
  'brand_conflict',
  'model_conflict',
  'person_mismatch',
  'emotional_conflict',
  'adjective_polarity_conflict',
  'language_mismatch',
  'directive_conflict',
] as const;

export const QA_IMAGE_MEASUREMENT_CATEGORIES = [
  'image_dimensions', 'image_aspect_ratio', 'image_format', 'image_file_size',
] as const;
export const QA_CATEGORIES = [...AI_QA_CATEGORIES, ...QA_IMAGE_MEASUREMENT_CATEGORIES] as const;
export type QaImageMeasurementCategory = (typeof QA_IMAGE_MEASUREMENT_CATEGORIES)[number];
export type QaCategory = (typeof QA_CATEGORIES)[number];

// Estimated coordinates relative to the image, with the origin at its top-left.
export interface QaRegion {
  kind: 'estimated';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface QaEvidence {
  evidenceId?: string;
  source: 'title' | 'thumbnail' | 'revision_plan' | 'source_image' | 'processed_image';
  provenance: 'ai_inferred' | 'revision_plan' | 'browser_image';
  value: string;
  region?: QaRegion;
}

export type QaCheckType = 'rule_on_ai_evidence' | 'ai_assessment' | 'revision_plan_rule' | 'browser_image_measurement';

export interface QaFinding {
  checkType: QaCheckType;
  /** Unique within the report. Saved progress is scoped separately by report ID. */
  id: string;
  /** Optional for reports saved before rule keys were introduced. */
  ruleKey?: string;
  /** Stable for the same rule target, independent of display text and region geometry. */
  fingerprint: string;
  category: QaCategory;
  severity: ContradictionItem['severity'] | 'passed';
  action?: 'NO_CHANGE';
  recommendedAction?: string;
  impact?: 'high'|'normal';
  verification?: string;
  sourceId?: string;
  benefit?: string;
  measurement?: { rule: string; threshold?: string };
  confidence: 'high' | 'medium';
  description: string;
  evidence: QaEvidence[];
}

export interface RevisionProgress {
  findingId: string;
  completed: boolean;
}

export const VIEWER_INSTINCT_KINDS = [
  'face', 'expression', 'threat', 'curiosity', 'status', 'reward', 'unexpected',
] as const;

export interface ViewerInstinctObservation {
  kind: (typeof VIEWER_INSTINCT_KINDS)[number];
  source: 'visible_object' | 'thumbnail_text';
  evidence: string;
  suggestion?: 'increase_visibility';
}

export interface AnalysisResult {
  engineVersion?: 6 | 7.1;
  creativeCritique?: string;
  critiqueVersion?: '7.1';
  critiqueStatus?: 'complete';
  critiqueSegments?: {id:string; start:number; end:number}[];
  reviewLinks?: {sourceId:string; evidenceId:string; category:VisualAssessment['category']; intent:'observe'|'strength'|'improve'|'experiment'}[];
  partialReason?: string;
  extraExperiments?: VisualAssessment[];
  curiosityReason?: string;
  curiosityEvidenceId?: string;
  locatedCategories?: number;
  visualEvidence?: VisualEvidence[];
  analysisCompletion?: 'complete' | 'partial';
  coverage?: { core: number; visual: number; missingVisual: string[] };
  visualAssessments?: VisualAssessment[];
  reportVersion?: 2;
  id?: string;
  timestamp?: number;
  overallCtrScore?: number;
  missingScores?: string[];
  defaultedScores?: string[];
  overallAssessmentScore?: number;
  ctrGrade?: string;
  rawScore?: number;
  isCapped?: boolean;
  appliedCap?: number | null;
  capReason?: string | null;
  contradictions?: ContradictionItem[];
  structuredExtraction?: StructuredExtraction;
  alignmentWarning?: string | null;
  alignmentDetails?: SemanticAlignmentDetails;
  perceptionAnalysis?: PerceptionManagementDetails;
  prioritizedImprovements?: PrioritizedImprovement[];
  revisionPlan?: ThumbnailRevisionPlan;
  qaFindings?: QaFinding[];
  qaFindingsUnavailable?: boolean;
  viewerInstinct?: ViewerInstinctObservation[];
  scoringFormula?: string;

  // 5 Category Scores
  visualImpact?: number;
  readability?: number;
  curiosity?: number;
  clarity?: number;
  titleThumbnailAlignment?: number;

  // Legacy metric aliases
  visualHierarchyScore?: number;
  readabilityScore?: number;
  emotionScore?: number;
  focalPointScore?: number;
  titleSynergyScore?: number;

  summary: string;
  strengths: string[];
  weaknesses: string[];
  actionableTips: string[];
  colorPsychologyAnalysis: string;
  textOverlayFeedback: string;
  faceExpressionFeedback: string;
  mobileFeedVisibility: string;
  suggestedABTestTitle: string;
  suggestedABTestThumbnailConcept: string;
  abTestDetails?: ABTestDetails;
  aiImagePrompt?: string;
  uploadedImage?: string | null;
  videoTitle?: string;
  videoTopic?: string;
  videoContext?: string;
  category?: string;
  targetAudience?: string;
  categoryAdherence?: CategoryAdherence;
  targetAudienceFit?: TargetAudienceFit;
}

export interface DetailedConceptBlueprint {
  generalConcept: string;
  mainObject: {
    size: string;
    position: string;
    pose: string;
    facialExpression: string;
    cameraAngle: string;
    keyFeaturesToHighlight: string;
  };
  background: {
    environment: string;
    atmosphere: string;
    colors: string;
    blurLevel: string;
    effects: string;
  };
  lighting: {
    mainLight: string;
    rimLight: string;
    glow: string;
    shadowAndContrast: string;
  };
  textOverlay: {
    text: string;
    fontType: string;
    weight: string;
    color: string;
    stroke: string;
    position: string;
    size: string;
  };
  colorPalette: {
    primaryColors: string[];
    accentColors: string[];
    colorsToAvoid: string[];
  };
  eyeTrackingPath: string[];
  psychologicalPrinciples: {
    principle: string;
    reason: string;
  }[];
  aiImagePromptEnglish: string;
  whyItsStrongerPoints: string[];
  expectedImpact: {
    ctrPotentialStars: number;
    curiosityStars: number;
    visualAttentionStars: number;
    emotionalImpactStars: number;
    abTestPriority: 'High' | 'Medium' | 'Low' | string;
  };
}

export interface ConceptResult {
  id?: string;
  timestamp?: number;
  conceptTitle: string;
  conceptRationale: string;
  textHookOnThumbnail: string;
  mainFocalSubject: string;
  backgroundDescription: string;
  colorPalette: ColorPaletteItem[];
  compositionSteps: string[];
  recommendedFontsAndEffects: string;
  titleVariants: string[];
  imagePromptForAI: string;
  blueprintDetails?: DetailedConceptBlueprint;
  generatedImageUrl?: string | null;
  videoTitle?: string;
  videoTopic?: string;
}

export interface SavedAudit {
  /** Supabase account for a saved report. Absent for guest and unassigned device records. */
  ownerUserId?: string;
  id: string;
  timestamp: number;
  videoTitle: string;
  videoTopic: string;
  hasImage: boolean;
  thumbnailUrl?: string | null;
  ctrScore?: number;
  ctrGrade?: string;
  analysis?: AnalysisResult;
  concept?: ConceptResult;
}

export const VISUAL_LIMITS = { regions: 8, evidence: 160, description: 900, actions: 10 } as const;
export interface VisualEvidence {
  id: string;
  kind: 'object' | 'text';
  label: string;
  confidence: 'low' | 'medium' | 'high';
}
export interface VisualAssessment {
  actionType?: import('./utils/design-revisions.js').EditType;
  verification?: string;
  sourceId?: string;
  benefit?: string;
  evidenceIds?: string[];
  intent?: 'strength' | 'experiment' | 'improve';
  category: typeof VISUAL_KEYS[number];
  partialEvidence?: boolean;
  status: 'evaluated' | 'no_text' | 'difficult' | 'not_applicable' | 'insufficient';
  confidence: 'low' | 'medium' | 'high';
  evidence?: string;
  explanation?: string;
  score?: number;
  action?: string;
  regions: (QaRegion & { evidenceId?: string; evidence: string; source: 'model' })[];
}
