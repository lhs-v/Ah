import { cmpStr } from "@/lib/cmp";

export type ReviewAnswer = {
  id: string;
  question: string;
  answer: string;
  provider: string;
  model: string;
  createdAt: Date;
};

export type ReviewItem = {
  id: string;
  paperId: string;
  paperTitle: string;
  selectedText: string;
  page: number;
  color: string;
  comment: string | null;
  answers: ReviewAnswer[];
  createdAt: Date;
};

/** 최신 하이라이트부터 보여주되, 동일 시각에는 UUID를 이용해 결과를 고정한다. */
export function sortReviewItems(items: ReviewItem[]): ReviewItem[] {
  return [...items].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || cmpStr(b.id, a.id));
}
