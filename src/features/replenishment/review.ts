import { commitReviewedCart } from '../cart/reviewedCart'
import { reviewedLines, type ListPlan } from './plan'
import type { ListSnapshot } from './queries'

export interface Review {
  plan: ListPlan
  before: string
  version: number
}

export function reviewChanged(previous: Review, next: Review) {
  // Each snapshot is internally revision-consistent. A sale elsewhere in the
  // catalog can move that revision without changing this customer's basket.
  if (previous.before !== next.before || previous.version !== next.version) return true
  const signature = ({ plan }: Review) => JSON.stringify([
    plan.lines, plan.subtotal, plan.minimum, plan.currency, plan.locale, plan.issues,
    plan.rows.filter(row => row.added).map(row => [row.key, row.target, row.total, row.delta, row.cap, row.offer]),
  ])
  return signature(previous) !== signature(next)
}

export function pricingTime(snapshot: ListSnapshot) {
  return new Date(Date.parse(snapshot.source.serverNow) + Math.max(0, Date.now() - snapshot.receivedAt))
}

export function commitReview(slug: string, review: Review, current: Parameters<typeof commitReviewedCart>[3]) {
  return commitReviewedCart(slug, review.before, reviewedLines(review.plan), current)
}
