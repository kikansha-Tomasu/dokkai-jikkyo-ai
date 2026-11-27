/**
 * JSON Schemas passed to Gemini Interactions API `response_format`
 * (type: "text", mime_type: "application/json", schema: ...)
 * Kept intentionally clean and flat enough to stay well within Gemini structured output limits.
 */

const annotationTargetJsonSchema = {
  type: 'object',
  properties: {
    blockId: {
      type: 'string',
      description: 'Block ID such as "p1", "p2", "q1", or "q1_c2" when targeting structured text.',
    },
    quote: {
      type: 'string',
      description: 'Exact verbatim substring copied from that block.',
    },
    occurrence: {
      type: 'integer',
      description: '0-based occurrence index if the quote appears multiple times in the block.',
    },
    pageIndex: {
      type: 'integer',
      description: '0-based page index when annotating uploaded images/PDF pages.',
    },
    box_2d: {
      type: 'array',
      items: { type: 'integer' },
      description: '2D bounding box [ymin, xmin, ymax, xmax] normalized to 0-1000.',
    },
  },
};

const annotationJsonSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    kind: {
      type: 'string',
      enum: [
        'underline',
        'double_underline',
        'wavy_underline',
        'box',
        'circle',
        'bracket',
        'slash',
        'arrow',
        'relation',
        'callout',
        'strike',
        'check',
      ],
    },
    color: {
      type: 'string',
      enum: ['crimson', 'cobalt', 'emerald', 'amber', 'plum', 'slate'],
    },
    category: {
      type: 'string',
      enum: ['logic', 'contrast', 'reference', 'grammar', 'evidence'],
    },
    target: annotationTargetJsonSchema,
    toTarget: annotationTargetJsonSchema,
    label: { type: 'string', description: 'Short handwritten-style note or badge (<= 20 chars).' },
    relationSymbol: {
      type: 'string',
      description: 'Symbol shown on relation arc or arrow (e.g. "⇔", "＝", "⇒", "→", "敬→", "根拠").',
    },
  },
  required: ['id', 'kind', 'color', 'category', 'target'],
};

const commentaryStepJsonSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    stepNumber: { type: 'integer' },
    phase: { type: 'string', enum: ['strategy', 'reading', 'solving', 'review'] },
    title: { type: 'string', description: 'Concise action headline for this thinking step.' },
    techniqueTag: { type: 'string', description: 'Named exam technique (e.g. 逆接マーカー, 主語補完, SVOC構文).' },
    techniqueRule: { type: 'string', description: 'One-sentence reusable exam tip.' },
    monologue: {
      type: 'string',
      description: 'Natural live commentary in first-person instructor voice explaining the exact thought process.',
    },
    relatedQuestionId: { type: 'string' },
    annotations: {
      type: 'array',
      items: annotationJsonSchema,
    },
  },
  required: ['id', 'stepNumber', 'phase', 'title', 'techniqueTag', 'techniqueRule', 'monologue', 'annotations'],
};

const readingMapJsonSchema = {
  type: 'object',
  properties: {
    mainTheme: { type: 'string' },
    thesisSummary: { type: 'string' },
    structureNodes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          role: { type: 'string' },
          summary: { type: 'string' },
        },
        required: ['label', 'role', 'summary'],
      },
    },
    keyPairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          left: { type: 'string' },
          relation: { type: 'string' },
          right: { type: 'string' },
        },
        required: ['left', 'relation', 'right'],
      },
    },
    charactersOrRoles: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          role: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['name', 'role', 'note'],
      },
    },
    overallAdvice: { type: 'string' },
  },
  required: ['mainTheme', 'thesisSummary', 'structureNodes', 'overallAdvice'],
};

const questionJsonSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    numberLabel: { type: 'string' },
    type: { type: 'string', enum: ['choice', 'descriptive'] },
    prompt: { type: 'string' },
    points: { type: 'integer' },
    maxChars: { type: 'integer' },
    choices: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['id', 'label', 'text'],
      },
    },
    correctChoiceId: { type: 'string' },
    modelAnswer: { type: 'string' },
    scoringRubric: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          point: { type: 'string' },
          weight: { type: 'integer' },
        },
        required: ['point', 'weight'],
      },
    },
    explanationSummary: { type: 'string' },
    choiceBreakdowns: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          choiceId: { type: 'string' },
          verdict: { type: 'string', enum: ['correct', 'wrong'] },
          reason: { type: 'string' },
        },
        required: ['choiceId', 'verdict', 'reason'],
      },
    },
    evidenceAnnotationIds: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['id', 'numberLabel', 'type', 'prompt', 'points', 'modelAnswer', 'explanationSummary'],
};

const passageBlockJsonSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    label: { type: 'string' },
    text: { type: 'string' },
    readingAid: {
      type: 'string',
      description: 'Optional modern Japanese translation (古文/英語) or kakikudashi + translation (漢文).',
    },
    underlines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          quote: { type: 'string' },
        },
        required: ['label', 'quote'],
      },
    },
    kanbunTokens: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kanji: { type: 'string' },
          okurigana: { type: 'string' },
          kaeriten: { type: 'string' },
          furigana: { type: 'string' },
          underlineLabel: { type: 'string' },
        },
        required: ['kanji'],
      },
    },
  },
  required: ['id', 'text'],
};

export const ANALYZE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', enum: ['modern_jp', 'classical_jp', 'kanbun', 'english'] },
    title: { type: 'string' },
    subtitle: { type: 'string' },
    writingDirection: { type: 'string', enum: ['vertical', 'horizontal'] },
    blocks: { type: 'array', items: passageBlockJsonSchema },
    questions: { type: 'array', items: questionJsonSchema },
    steps: { type: 'array', items: commentaryStepJsonSchema },
    readingMap: readingMapJsonSchema,
  },
  required: ['subject', 'title', 'writingDirection', 'blocks', 'questions', 'steps', 'readingMap'],
};

export const GENERATE_EXAM_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subtitle: { type: 'string' },
    writingDirection: { type: 'string', enum: ['vertical', 'horizontal'] },
    targetMinutes: { type: 'integer' },
    blocks: { type: 'array', items: passageBlockJsonSchema },
    questions: { type: 'array', items: questionJsonSchema },
  },
  required: ['title', 'writingDirection', 'targetMinutes', 'blocks', 'questions'],
};

export const GRADE_AND_COMMENTARY_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    grades: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          questionId: { type: 'string' },
          earnedPoints: { type: 'integer' },
          maxPoints: { type: 'integer' },
          status: { type: 'string', enum: ['correct', 'partial', 'incorrect', 'unanswered'] },
          feedback: { type: 'string' },
          matchedRubricPoints: { type: 'array', items: { type: 'string' } },
          missedRubricPoints: { type: 'array', items: { type: 'string' } },
        },
        required: ['questionId', 'earnedPoints', 'maxPoints', 'status', 'feedback'],
      },
    },
    overallDiagnosis: { type: 'string' },
    steps: { type: 'array', items: commentaryStepJsonSchema },
    readingMap: readingMapJsonSchema,
  },
  required: ['grades', 'overallDiagnosis', 'steps', 'readingMap'],
};

export const CHAT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description: 'Clear, encouraging, concise Japanese tutor answer (approx. 120-280 chars) directly answering the student question.',
    },
    citedStepNumber: {
      type: 'integer',
      description: 'Optional 1-based stepNumber from the commentary steps that best illustrates the answer.',
    },
    citedQuote: {
      type: 'string',
      description: 'Optional short verbatim phrase from the passage supporting the answer.',
    },
    followUpSuggestions: {
      type: 'array',
      items: { type: 'string' },
      description: '2-3 concise follow-up questions the student might want to ask next.',
    },
  },
  required: ['reply', 'followUpSuggestions'],
};
