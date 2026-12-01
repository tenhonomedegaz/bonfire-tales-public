import {
  bonfireSubscriptionOffers,
  ColabTier,
  colabTierBenefits,
} from '@/config/bonfire';
import { Member } from '@/modules/members/entities/Member';
import { Transaction } from '@/modules/transactions/entities/Transaction';
import { nowInBrazil } from '@/shared/util/dateTime';

const BONFIRE_TIMEZONE = 'America/Sao_Paulo';

const TIER_RANK: Record<ColabTier, number> = {
  conde: 1,
  marques: 2,
  duque: 3,
};

export interface ParsedColabPlan {
  planId: string;
  tier: ColabTier;
  months: number;
  displayName: string;
  periodLabel: string;
  monthlyBoost: boolean;
  monthlyMission: boolean;
}

export interface ColabCycleSchedule {
  cycleIndex: number;
  cycleStart: Date;
  nextResetAt: Date;
  hasNextResetBeforeExpiration: boolean;
}

export interface EffectiveColabState {
  hasActiveColab: boolean;
  activeColabTransactions: Transaction[];
  latestTransaction: Transaction | null;
  highestTier: ColabTier | null;
  parsedLatestPlan: ParsedColabPlan | null;
  effectiveExpiration: Date | null;
  eligibility: {
    boost: boolean;
    mission: boolean;
  };
  cycleAnchor: Date | null;
  cycleStart: Date | null;
  nextResetAt: Date | null;
  hasNextResetBeforeExpiration: boolean;
  isUninitialized: boolean;
  isLapsedRenewal: boolean;
  needsCycleRollover: boolean;
  effectiveMonthlyBoostUsed: boolean;
  effectiveMonthlyMissionUsed: boolean;
}

export function getBrazilCalendarParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: BONFIRE_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const rawHour = Number(map.get('hour') ?? '0');

  return {
    year: Number(map.get('year') ?? '1970'),
    month: Number(map.get('month') ?? '1'),
    day: Number(map.get('day') ?? '1'),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(map.get('minute') ?? '0'),
    second: Number(map.get('second') ?? '0'),
  };
}

export function makeBrazilDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): Date {
  // America/Sao_Paulo is fixed UTC-03:00 (no DST since 2019)
  return new Date(Date.UTC(year, month - 1, day, hour + 3, minute, second, 0));
}

export function brazilDateKey(date: Date): string {
  const { year, month, day } = getBrazilCalendarParts(date);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Adds `monthsToAdd` calendar months in America/Sao_Paulo anchored to `anchorDate`,
 * clamping to the last day of the target month (e.g. Jan 31 + 1m = Feb 28/29,
 * Jan 31 + 2m = Mar 31) so shorter months never cause progressive drift.
 */
export function addMonthsClampedBrazil(anchorDate: Date, monthsToAdd: number): Date {
  const { year, month, day, hour, minute, second } = getBrazilCalendarParts(anchorDate);
  const zeroBasedMonth = year * 12 + (month - 1) + monthsToAdd;
  const targetYear = Math.floor(zeroBasedMonth / 12);
  const targetMonth = (((zeroBasedMonth % 12) + 12) % 12) + 1;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const targetDay = Math.min(day, daysInTargetMonth);

  return makeBrazilDate(targetYear, targetMonth, targetDay, hour, minute, second);
}

export function toDiscordUnixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

export function formatPeriodLabel(months: number): string {
  if (months === 1) return 'Mensal (1 mês)';
  if (months === 3) return 'Trimestral (3 meses)';
  if (months === 6) return 'Semestral (6 meses)';
  if (months === 12) return 'Anual (12 meses)';
  return `${months} ${months === 1 ? 'mês' : 'meses'}`;
}

export function parseColabPlan(subscriptionPlan: string): ParsedColabPlan | null {
  const normalized = (subscriptionPlan || '').trim().toLowerCase();
  const match = normalized.match(/^colaborador-(conde|marques|duque)(?:-(\d+)m)?$/);
  if (!match) {
    return null;
  }

  const tier = match[1] as ColabTier;
  const months = match[2] ? Number(match[2]) : 1;
  const offer = bonfireSubscriptionOffers.find((o) => o.id === normalized);
  const tierInfo = colabTierBenefits[tier];

  return {
    planId: normalized,
    tier,
    months: offer?.months ?? months,
    displayName: tierInfo.displayName,
    periodLabel: formatPeriodLabel(offer?.months ?? months),
    monthlyBoost: tierInfo.monthlyBoost,
    monthlyMission: tierInfo.monthlyMission,
  };
}

export function isColabTransaction(transaction: Transaction): boolean {
  return (
    transaction.status === 1 &&
    (transaction.subscriptionPlan || '').trim().toLowerCase().startsWith('colaborador-')
  );
}

export function sortColabTransactionsNewestFirst(transactions: Transaction[]): Transaction[] {
  return [...transactions].sort((a, b) => {
    const paymentDiff = new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime();
    if (paymentDiff !== 0) return paymentDiff;

    const createdDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (createdDiff !== 0) return createdDiff;

    const expDiff = new Date(b.expirationDate).getTime() - new Date(a.expirationDate).getTime();
    if (expDiff !== 0) return expDiff;

    return b.id.localeCompare(a.id);
  });
}

export function getEffectiveExpiration(transactions: Transaction[]): Date | null {
  if (transactions.length === 0) return null;
  let maxExp = new Date(transactions[0].expirationDate);
  for (const tx of transactions) {
    const exp = new Date(tx.expirationDate);
    if (exp.getTime() > maxExp.getTime()) {
      maxExp = exp;
    }
  }
  return maxExp;
}

export function getHighestActiveColabTier(transactions: Transaction[]): ColabTier | null {
  let highest: ColabTier | null = null;
  for (const tx of transactions) {
    const parsed = parseColabPlan(tx.subscriptionPlan);
    if (!parsed) continue;
    if (!highest || TIER_RANK[parsed.tier] > TIER_RANK[highest]) {
      highest = parsed.tier;
    }
  }
  return highest;
}

export function getEarliestContinuousAnchor(activeTransactions: Transaction[]): Date {
  const sortedAsc = [...activeTransactions].sort((a, b) => {
    const diff = new Date(a.paymentDate).getTime() - new Date(b.paymentDate).getTime();
    if (diff !== 0) return diff;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
  return new Date(sortedAsc[0].paymentDate);
}

/**
 * Computes the current active cycle index k >= 0 such that:
 * - cycleStart(k) <= now (or k=0 if paymentDate is slightly ahead of clock)
 * - cycleStart(k) is strictly before effectiveExpiration calendar day
 */
export function computeCycleSchedule(
  anchorDate: Date,
  effectiveExpiration: Date,
  now: Date = nowInBrazil(),
): ColabCycleSchedule {
  const expDayKey = brazilDateKey(effectiveExpiration);
  let cycleIndex = 0;

  while (cycleIndex < 1200) {
    const candidateNext = addMonthsClampedBrazil(anchorDate, cycleIndex + 1);
    if (now.getTime() >= candidateNext.getTime() && brazilDateKey(candidateNext) < expDayKey) {
      cycleIndex += 1;
    } else {
      break;
    }
  }

  const cycleStart = addMonthsClampedBrazil(anchorDate, cycleIndex);
  const nextResetAt = addMonthsClampedBrazil(anchorDate, cycleIndex + 1);
  const hasNextResetBeforeExpiration = brazilDateKey(nextResetAt) < expDayKey;

  return {
    cycleIndex,
    cycleStart,
    nextResetAt,
    hasNextResetBeforeExpiration,
  };
}

export function resolveEffectiveColabState(
  member: Member,
  activeTransactions: Transaction[],
  now: Date = nowInBrazil(),
): EffectiveColabState {
  const activeColabTxs = sortColabTransactionsNewestFirst(
    activeTransactions.filter(isColabTransaction),
  );

  if (activeColabTxs.length === 0) {
    return {
      hasActiveColab: false,
      activeColabTransactions: [],
      latestTransaction: null,
      highestTier: null,
      parsedLatestPlan: null,
      effectiveExpiration: null,
      eligibility: { boost: false, mission: false },
      cycleAnchor: member.monthlyCycleAnchorAt ? new Date(member.monthlyCycleAnchorAt) : null,
      cycleStart: null,
      nextResetAt: member.monthlyResetAt ? new Date(member.monthlyResetAt) : null,
      hasNextResetBeforeExpiration: false,
      isUninitialized: false,
      isLapsedRenewal: false,
      needsCycleRollover: false,
      effectiveMonthlyBoostUsed: member.monthlyBoostUsed,
      effectiveMonthlyMissionUsed: member.monthlyMissionUsed,
    };
  }

  const latestTransaction = activeColabTxs[0];
  const parsedLatestPlan = parseColabPlan(latestTransaction.subscriptionPlan);
  const highestTier = getHighestActiveColabTier(activeColabTxs);
  const effectiveExpiration = getEffectiveExpiration(activeColabTxs)!;

  const eligibility = highestTier
    ? {
        boost: colabTierBenefits[highestTier].monthlyBoost,
        mission: colabTierBenefits[highestTier].monthlyMission,
      }
    : { boost: false, mission: false };

  const activeTxIds = new Set(activeColabTxs.map((tx) => tx.id));
  const isUninitialized = !member.monthlyCycleAnchorAt || !member.monthlyResetAt;

  const isLapsedRenewal =
    !isUninitialized &&
    !!member.colabLastNotifiedTxId &&
    member.colabLastNotifiedTxId !== latestTransaction.id &&
    !activeTxIds.has(member.colabLastNotifiedTxId) &&
    !!member.monthlyResetAt &&
    brazilDateKey(new Date(latestTransaction.paymentDate)) >
      brazilDateKey(new Date(member.monthlyResetAt));

  const cycleAnchor =
    isUninitialized || isLapsedRenewal
      ? getEarliestContinuousAnchor(activeColabTxs)
      : new Date(member.monthlyCycleAnchorAt!);

  const schedule = computeCycleSchedule(cycleAnchor, effectiveExpiration, now);

  const needsCycleRollover =
    !isUninitialized &&
    !isLapsedRenewal &&
    !!member.monthlyResetAt &&
    now.getTime() >= new Date(member.monthlyResetAt).getTime() &&
    brazilDateKey(new Date(member.monthlyResetAt)) < brazilDateKey(effectiveExpiration) &&
    schedule.nextResetAt.getTime() > new Date(member.monthlyResetAt).getTime();

  const effectiveMonthlyBoostUsed =
    isUninitialized || isLapsedRenewal || needsCycleRollover ? false : member.monthlyBoostUsed;
  const effectiveMonthlyMissionUsed =
    isUninitialized || isLapsedRenewal || needsCycleRollover ? false : member.monthlyMissionUsed;

  return {
    hasActiveColab: true,
    activeColabTransactions: activeColabTxs,
    latestTransaction,
    highestTier,
    parsedLatestPlan,
    effectiveExpiration,
    eligibility,
    cycleAnchor,
    cycleStart: schedule.cycleStart,
    nextResetAt: schedule.nextResetAt,
    hasNextResetBeforeExpiration: schedule.hasNextResetBeforeExpiration,
    isUninitialized,
    isLapsedRenewal,
    needsCycleRollover,
    effectiveMonthlyBoostUsed,
    effectiveMonthlyMissionUsed,
  };
}
