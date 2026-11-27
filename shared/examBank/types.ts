import type { ExamQuestion, PassageBlock } from '../types.ts';

export interface AuthenticExamSpec {
  title: string;
  blocks: PassageBlock[];
  choicePool: Omit<ExamQuestion, 'id' | 'numberLabel' | 'points'>[];
  descriptivePool: Omit<ExamQuestion, 'id' | 'numberLabel' | 'points'>[];
}
