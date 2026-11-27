export type Subject = 'modern_jp' | 'classical_jp' | 'kanbun' | 'english';

export type DifficultyLevel =
  | 'kyotsu'
  | 'march_kankandoritsu'
  | 'sokei_kyutei'
  | 'todai_kyodai';

export type QuestionFormatPreference = 'choice' | 'descriptive' | 'mixed';

export type WritingDirection = 'vertical' | 'horizontal';

export type InkMode = 'exam_black' | 'review_color';

/** Normalized (0..1000) single continuous line/column segment along a page's actual reading flow */
export interface ReadingTrackSegment {
  blockId: string;
  startChar: number;
  endChar: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  direction: WritingDirection;
}

export type AnnotationKind =
  | 'underline'
  | 'double_underline'
  | 'wavy_underline'
  | 'box'
  | 'circle'
  | 'bracket'
  | 'slash'
  | 'arrow'
  | 'relation'
  | 'callout'
  | 'strike'
  | 'check';

export type AnnotationColor =
  | 'crimson'
  | 'cobalt'
  | 'emerald'
  | 'amber'
  | 'plum'
  | 'slate';

export type AnnotationCategory =
  | 'logic'
  | 'contrast'
  | 'reference'
  | 'grammar'
  | 'evidence';

export type StepPhase = 'strategy' | 'reading' | 'solving' | 'review';

/** Normalized [ymin, xmin, ymax, xmax] in 0..1000 space (Gemini convention) */
export type Box2D = [number, number, number, number];

export interface AnnotationTarget {
  /** Text mode: paragraph or question/choice block ID (e.g. "p1", "q1", "q1_c2") */
  blockId?: string;
  /** Exact substring inside the block for deterministic span resolution */
  quote?: string;
  /** Zero-based occurrence index when quote repeats inside the same block */
  occurrence?: number;
  /** Image / PDF overlay mode: zero-based page index */
  pageIndex?: number;
  /** Image / PDF overlay mode: [ymin, xmin, ymax, xmax] normalized to 0..1000 */
  box_2d?: Box2D;
  /** Optional exact per-column (vertical) or per-line (horizontal) normalized boxes in 0..1000 space */
  boxes_2d?: Box2D[];
}

export interface Annotation {
  id: string;
  kind: AnnotationKind;
  color: AnnotationColor;
  category: AnnotationCategory;
  target: AnnotationTarget;
  /** Destination anchor for 'arrow' and 'relation' kinds */
  toTarget?: AnnotationTarget;
  /** Short visible badge / margin note (e.g. "逆接", "対比", "[主: 帝]", "×本文と逆") */
  label?: string;
  /** Optional center symbol for relation arcs (e.g. "⇔", "＝", "⇒") */
  relationSymbol?: string;
}

export interface CommentaryStep {
  id: string;
  stepNumber: number;
  phase: StepPhase;
  title: string;
  techniqueTag: string;
  techniqueRule: string;
  monologue: string;
  /** Optional concise bullet-point summary shown in the right commentary card (distinct from spoken monologue) */
  bulletPoints?: string[];
  relatedQuestionId?: string;
  annotations: Annotation[];
}

export interface KanbunToken {
  kanji: string;
  okurigana?: string;
  kaeriten?: string;
  furigana?: string;
  underlineLabel?: string;
}

export interface PassageBlock {
  id: string;
  label?: string;
  text: string;
  /** Optional structured kunten tokens for authentic Kanbun rendering */
  kanbunTokens?: KanbunToken[];
  /** Optional modern translation or kakikudashi shown as toggleable aid in Result Mode */
  readingAid?: string;
  /** Pre-printed exam underlines (傍線部A, 傍線部(1) etc.) */
  underlines?: Array<{ label: string; quote: string }>;
}

export interface QuestionChoice {
  id: string;
  label: string;
  text: string;
}

export interface ChoiceBreakdown {
  choiceId: string;
  verdict: 'correct' | 'wrong';
  reason: string;
}

export interface RubricItem {
  point: string;
  weight: number;
}

export interface ExamQuestion {
  id: string;
  numberLabel: string;
  type: 'choice' | 'descriptive';
  prompt: string;
  points: number;
  maxChars?: number;
  choices?: QuestionChoice[];
  correctChoiceId?: string;
  modelAnswer: string;
  scoringRubric?: RubricItem[];
  explanationSummary: string;
  choiceBreakdowns?: ChoiceBreakdown[];
  evidenceAnnotationIds?: string[];
}

export interface ReadingMapNode {
  label: string;
  role: string;
  summary: string;
}

export interface ReadingMapPair {
  left: string;
  relation: string;
  right: string;
}

export interface ReadingMapCharacter {
  name: string;
  role: string;
  note: string;
}

export interface ReadingMap {
  mainTheme: string;
  thesisSummary: string;
  structureNodes: ReadingMapNode[];
  keyPairs?: ReadingMapPair[];
  charactersOrRoles?: ReadingMapCharacter[];
  overallAdvice: string;
}

export interface PageImageData {
  pageIndex: number;
  dataUrl: string;
  width: number;
  height: number;
  label?: string;
  /** Optional normalized (0..1000) reading flow segments for smooth eye-tracking along text */
  readingTrack?: ReadingTrackSegment[];
}

export interface QuestionGrade {
  questionId: string;
  earnedPoints: number;
  maxPoints: number;
  status: 'correct' | 'partial' | 'incorrect' | 'unanswered';
  feedback: string;
  matchedRubricPoints?: string[];
  missedRubricPoints?: string[];
}

export type UserScratchMarkStyle =
  | 'box'
  | 'double_underline'
  | 'wavy_underline'
  | 'underline'
  | 'circle'
  | 'highlight';

export interface UserScratchMark {
  id: string;
  blockId: string;
  quote: string;
  style: UserScratchMarkStyle;
}

export interface UserAttempt {
  submittedAt: string;
  elapsedSeconds: number;
  answers: Record<string, string>;
  eliminatedChoices: Record<string, string[]>;
  scratchMarks: UserScratchMark[];
  grades: QuestionGrade[];
  totalScore: number;
  maxScore: number;
  overallDiagnosis: string;
}

export interface UserStudyNote {
  id: string;
  createdAt: string;
  stepNumber?: number;
  questionId?: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  citedStepNumber?: number;
  citedQuote?: string;
  followUpSuggestions?: string[];
  spokenByVoice?: boolean;
}

export interface ExamSession {
  id: string;
  createdAt: string;
  source: 'upload' | 'generated' | 'demo';
  subject: Subject;
  difficulty?: DifficultyLevel;
  title: string;
  subtitle?: string;
  writingDirection: WritingDirection;
  targetMinutes?: number;
  pageImages?: PageImageData[];
  blocks: PassageBlock[];
  questions: ExamQuestion[];
  steps: CommentaryStep[];
  readingMap: ReadingMap;
  userAttempt?: UserAttempt;
  studyNotes?: UserStudyNote[];
  chatHistory?: ChatMessage[];
  lastChatInteractionId?: string;
  usedModel?: string;
  /** Set when local AI was unavailable, timed out or failed; only deterministic analysis is available. */
  analysisWarning?: string;
}

export interface GeneratedExamDraft {
  id: string;
  createdAt: string;
  subject: Subject;
  difficulty: DifficultyLevel;
  title: string;
  subtitle?: string;
  writingDirection: WritingDirection;
  targetMinutes: number;
  blocks: PassageBlock[];
  questions: ExamQuestion[];
  /** Optional precomputed live commentary (e.g. in Demo Mode) */
  precomputedSteps?: CommentaryStep[];
  precomputedReadingMap?: ReadingMap;
  usedModel?: string;
}

export type AiProvider = 'local' | 'gemini';

export type GeminiModelId =
  | 'gemini-4-hydrogen'
  | 'gemini-4-neon'
  | 'gemini-4-argon'
  | 'gemini-4-carbon';

export type TtsEngine = 'huggingface_tts' | 'gemini_tts' | 'browser';

export type HfTtsVoice = 'F1' | 'F2' | 'M1' | 'M2';

export type GeminiTtsVoice = 'Zephyr' | 'Kore' | 'Puck' | 'Sadaltager';

export type GeminiLiveModelId =
  | 'gemini-3.8-live'
  | 'gemini-3.8-live-extended-thinking';

export interface AppSettings {
  aiProvider: AiProvider;
  apiKey: string;
  model: GeminiModelId;
  preferDemoMode: boolean;
  autoVoiceNarration: boolean;
  defaultPlaybackSpeed: number;
  ttsEngine: TtsEngine;
  hfTtsVoice: HfTtsVoice;
  geminiTtsVoice: GeminiTtsVoice;
  liveModel: GeminiLiveModelId;
}

export interface WeaknessDrillPreset {
  subject: Subject;
  difficulty?: DifficultyLevel;
  format: QuestionFormatPreference;
  topic: string;
  reason: string;
}
