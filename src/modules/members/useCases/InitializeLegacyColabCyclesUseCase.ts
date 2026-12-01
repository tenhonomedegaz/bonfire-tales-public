/* eslint-disable no-await-in-loop */
/* eslint-disable no-restricted-syntax */
import { injectable, inject } from 'tsyringe';

import { IBaseUseCase } from '@/shared/useCases/IBaseUseCase';
import { IMembersRepository } from '@/modules/members/repositories/IMembersRepository';
import { ITransactionsRepository } from '@/modules/transactions/repositories/ITransactionsRepository';
import {
  computeCycleSchedule,
  getEarliestContinuousAnchor,
  getEffectiveExpiration,
  isColabTransaction,
  parseColabPlan,
  sortColabTransactionsNewestFirst,
} from '@/modules/members/utils/colabBenefits';
import { nowInBrazil } from '@/shared/util/dateTime';

export type LegacyTransitionMode =
  | 'conservative_until_renewal'
  | 'conservative_current_cycle_only';

export interface InitializeLegacyColabCyclesRequest {
  dryRun?: boolean;
  legacyMode?: LegacyTransitionMode;
  now?: Date;
}

export interface LegacyTransitionEntry {
  memberId: string;
  discordUserId: string;
  email: string;
  planId: string;
  action: 'already_initialized' | 'skipped_unclaimed' | 'transition_legacy_claimed';
  cycleAnchor?: Date;
  monthlyResetAt?: Date;
  effectiveExpiration?: Date;
  monthlyBoostUsed?: boolean;
  monthlyMissionUsed?: boolean;
}

export interface InitializeLegacyColabCyclesResult {
  dryRun: boolean;
  legacyMode: LegacyTransitionMode;
  totalActiveMembers: number;
  alreadyInitialized: number;
  skippedUnclaimed: number;
  transitioned: number;
  entries: LegacyTransitionEntry[];
}

@injectable()
export class InitializeLegacyColabCyclesUseCase implements IBaseUseCase {
  constructor(
    @inject('MembersRepository')
    private membersRepository: IMembersRepository,

    @inject('TransactionsRepository')
    private transactionsRepository: ITransactionsRepository,
  ) {}

  public async execute({
    dryRun = true,
    legacyMode = 'conservative_until_renewal',
    now = nowInBrazil(),
  }: InitializeLegacyColabCyclesRequest = {}): Promise<InitializeLegacyColabCyclesResult> {
    const activeTransactions = await this.transactionsRepository.findAllActive();
    const activeColabEmails = [
      ...new Set(
        activeTransactions.filter(isColabTransaction).map((tx) => tx.email),
      ),
    ];

    const members =
      activeColabEmails.length > 0
        ? await this.membersRepository.findAllByEmails({ emails: activeColabEmails })
        : [];

    const entries: LegacyTransitionEntry[] = [];
    let alreadyInitialized = 0;
    let skippedUnclaimed = 0;
    let transitioned = 0;

    for (const member of members) {
      if (
        member.monthlyCycleAnchorAt !== null &&
        member.monthlyResetAt !== null &&
        member.colabLastNotifiedTxId !== null
      ) {
        alreadyInitialized += 1;
        entries.push({
          memberId: member.id,
          discordUserId: member.discordUserId,
          email: member.email,
          planId: '-',
          action: 'already_initialized',
        });
        continue;
      }

      const memberActiveTxs = sortColabTransactionsNewestFirst(
        (await this.transactionsRepository.findAllActiveByEmail(member.email)).filter(
          isColabTransaction,
        ),
      );

      if (memberActiveTxs.length === 0) {
        continue;
      }

      const latestTx = memberActiveTxs[0];
      const hasUnclaimed = memberActiveTxs.some((tx) => !tx.claimed);

      if (hasUnclaimed) {
        skippedUnclaimed += 1;
        entries.push({
          memberId: member.id,
          discordUserId: member.discordUserId,
          email: member.email,
          planId: latestTx.subscriptionPlan,
          action: 'skipped_unclaimed',
        });
        continue;
      }

      const cycleAnchor = getEarliestContinuousAnchor(memberActiveTxs);
      const effectiveExpiration = getEffectiveExpiration(memberActiveTxs)!;
      const schedule = computeCycleSchedule(cycleAnchor, effectiveExpiration, now);
      const parsedPlan = parseColabPlan(latestTx.subscriptionPlan);

      const targetResetAt =
        legacyMode === 'conservative_until_renewal'
          ? effectiveExpiration
          : schedule.nextResetAt;

      const monthlyBoostUsed = parsedPlan?.monthlyBoost ? true : false;
      const monthlyMissionUsed = parsedPlan?.monthlyMission ? true : false;

      if (!dryRun) {
        const applied = await this.membersRepository.updateColabCycleState({
          memberId: member.id,
          expectedMonthlyCycleAnchorAt: null,
          expectedLastNotifiedTxId: null,
          data: {
            monthlyBoostUsed,
            monthlyMissionUsed,
            monthlyCycleAnchorAt: cycleAnchor,
            monthlyResetAt: targetResetAt,
            colabLastNotifiedTxId: latestTx.id,
            colabLastNotifiedCycleAt: schedule.cycleStart,
          },
        });
        if (applied) {
          transitioned += 1;
        }
      } else {
        transitioned += 1;
      }

      entries.push({
        memberId: member.id,
        discordUserId: member.discordUserId,
        email: member.email,
        planId: latestTx.subscriptionPlan,
        action: 'transition_legacy_claimed',
        cycleAnchor,
        monthlyResetAt: targetResetAt,
        effectiveExpiration,
        monthlyBoostUsed,
        monthlyMissionUsed,
      });
    }

    return {
      dryRun,
      legacyMode,
      totalActiveMembers: members.length,
      alreadyInitialized,
      skippedUnclaimed,
      transitioned,
      entries,
    };
  }
}
