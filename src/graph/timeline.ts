import { isNotNull, asc } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export type TimelineItem = {
  id: string;
  title: string;
  year: number;
  publicationDate: string;
  kind: string;
  venue: string | null;
};

export async function loadTimeline(db: Db): Promise<TimelineItem[]> {
  const rows = await db
    .select({
      id: papers.id,
      title: papers.title,
      pub: papers.publicationDate,
      kind: papers.kind,
      venue: papers.venue,
    })
    .from(papers)
    .where(isNotNull(papers.publicationDate))
    .orderBy(asc(papers.publicationDate));
  return rows
    .filter((r) => r.pub && /^\d{4}/.test(r.pub))
    .map((r) => ({
      id: r.id,
      title: r.title ?? "(제목 미상)",
      year: parseInt(r.pub!.slice(0, 4), 10),
      publicationDate: r.pub!,
      kind: r.kind,
      venue: r.venue,
    }));
}
