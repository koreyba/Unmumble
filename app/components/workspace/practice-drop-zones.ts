import {
  isPracticeTimeBucket,
  practiceTimeBucket,
  type PracticeTimeBucket,
} from "@/lib/practice-time-groups";
import { practiceTabs, type Phrase } from "./model";
import { targetForBucketZone, type BucketZone, type PracticeDragTarget, type RowSlot } from "./practice-drag-targets";

/**
 * Snapshots the untransformed rest geometry of every visible row grouped by
 * time bucket once when drag starts. Hit-testing exclusively against these
 * static coordinates prevents any oscillation while rows slide out of the way.
 */
export function captureBucketZones(container: HTMLElement, visible: Phrase[]): BucketZone[] {
  const byId = new Map(visible.map((item) => [item.id, item]));
  const scrollY = window.scrollY;
  const slotsByBucket = new Map<PracticeTimeBucket, RowSlot[]>();
  for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
    const id = el.dataset.practiceId;
    if (!id) continue;
    const phrase = byId.get(id);
    if (!phrase) continue;
    const rect = el.getBoundingClientRect();
    const bucket = practiceTimeBucket(phrase);
    const list = slotsByBucket.get(bucket) ?? [];
    list.push({
      id,
      bucket,
      top: rect.top + scrollY,
      bottom: rect.bottom + scrollY,
      mid: (rect.top + rect.bottom) / 2 + scrollY,
    });
    slotsByBucket.set(bucket, list);
  }

  const zones: BucketZone[] = [];
  for (const [bucket, slots] of slotsByBucket) {
    if (slots.length === 0) continue;
    slots.sort((a, b) => a.top - b.top);
    zones.push({
      bucket,
      top: slots[0].top,
      bottom: slots[slots.length - 1].bottom,
      slots,
    });
  }
  zones.sort((a, b) => a.top - b.top);
  return zones;
}

export function destinationAt(
  clientX: number,
  clientY: number,
  start: { phrase: Phrase; bucket: PracticeTimeBucket; zones: BucketZone[]; lastTarget?: PracticeDragTarget },
  canReorder: boolean,
  element: Element | null = document.elementFromPoint(clientX, clientY),
): PracticeDragTarget | undefined {
  const { phrase, bucket: currentBucket, zones, lastTarget } = start;
  const tabBar = element?.closest<HTMLElement>(".practice-queues, .practice-tabs, .practice-chips");
  if (tabBar) {
    const tab = element?.closest<HTMLElement>("[data-practice-tab]");
    const status = practiceTabs.find(({ id }) => id === tab?.dataset.practiceTab && id !== phrase.status)?.id;
    return status ? { kind: "tab", status } : undefined;
  }

  if (!canReorder) return undefined;

  const dockBar = element?.closest<HTMLElement>(".practice-bucket-dropbar");
  if (dockBar) {
    const dockBucket = element?.closest<HTMLElement>("[data-practice-bucket-dock]")?.dataset.practiceBucketDock;
    return isPracticeTimeBucket(dockBucket) && dockBucket !== currentBucket
      ? { kind: "bucket", bucket: dockBucket }
      : undefined;
  }

  // If pointer is explicitly over a bucket heading (e.g. collapsed group or left sticky label),
  // treat it as a bucket-level drop rather than a row insert.
  const headingEl = element?.closest<HTMLElement>(".practice-time-group__heading");
  if (headingEl) {
    const groupBucket = headingEl.closest<HTMLElement>("[data-practice-bucket]")?.dataset.practiceBucket;
    if (isPracticeTimeBucket(groupBucket) && groupBucket !== currentBucket) {
      return { kind: "bucket", bucket: groupBucket };
    }
    return undefined;
  }

  // Pure static-slot hit-test across all expanded bucket zones (zero DOM transform feedback).
  const pointerDocY = clientY + window.scrollY;
  const zone = zones.find((candidate) => pointerDocY >= candidate.top - 8 && pointerDocY <= candidate.bottom + 8);
  if (zone) {
    return targetForBucketZone(zone, pointerDocY, phrase.id, currentBucket, lastTarget);
  }

  const bucketEl = element?.closest<HTMLElement>("[data-practice-bucket]");
  const bucket = bucketEl?.dataset.practiceBucket;
  if (isPracticeTimeBucket(bucket) && bucket !== currentBucket) {
    return { kind: "bucket", bucket };
  }
  return undefined;
}
