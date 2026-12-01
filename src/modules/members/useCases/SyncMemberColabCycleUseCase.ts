/* eslint-disable no-await-in-loop */
/* eslint-disable no-restricted-syntax */
import { injectable, inject } from 'tsyringe';

import { IBaseUseCase } from '@/shared/useCases/IBaseUseCase';
import { IMembersRepository } from '@/modules/members/repositories/IMembersRepository';
import { ITransactionsRepository } from '@/modules/transactions/repositories/ITransactionsRepository';
import { Member } from '@/modules/members/entities/Member';
import { bonfireProducts } from '@/config/bonfire';
import {
  EffectiveColabState,
  isColabTransaction,
  resolveEffectiveColabState,
} from '@/modules/members/utils/colabBenefits';
import { nowInBrazil } from '@/shared/util/dateTime';

export type ColabNotificationEvent = 'activation' | 'renewal' | 'monthly_reset';

export interface SyncMemberColabCycleResult {
  member: Member;
  colabState: EffectiveColabState;
  notificationEvent: ColabNotificationEvent | null;
}

@injectable()
export class SyncMemberColabCycleUseCase implements IBaseUseCase {
  constructor(
    @inject('MembersRepository')
    private membersRepository: IMembersRepository,

    @inject('TransactionsRepository')
    private transactionsRepository: ITransactionsRepository,
  ) {}

  public async execute(initialMember: Member): Promise<SyncMemberColabCycleResult> {
    const now = nowInBrazil();
    let currentMember =
      (await this.membersRepository.findById(initialMember.id)) ?? { ...initialMember };

    // 1. Claim any unclaimed standalone token purchases atomically first
    const unclaimedTransactions = await this.transactionsRepository.findUnclaimedUserTransactions({
      email: currentMember.email,
    });

    const unclaimedPaidStandalone = unclaimedTransactions.filter(
      (tx) => tx.status === 1 && !isColabTransaction(tx),
    );
    const unclaimedPaidColab = unclaimedTransactions.filter(
      (tx) => tx.status === 1 && isColabTransaction(tx),
    );

    for (const tx of unclaimedPaidStandalone) {
      const product = bonfireProducts.find(
        (item) => item.subscriptionPlanName === tx.subscriptionPlan,
      );
      const result = await this.transactionsRepository.claimTransactionAtomically({
        transactionId: tx.id,
        memberId: currentMember.id,
        claimedAt: now,
        tokenMissionIncrement: product?.tokenMission ?? 0,
        tokenXpBoostIncrement: product?.tokenXpBoost ?? 0,
        tokenSuperboostIncrement: product?.tokenSuperboost ?? 0,
      });
      if (result.member) {
        currentMember = result.member;
      }
    }

    // 2. Load active Colab transactions and compute target cycle state
    const activeTransactions = await this.transactionsRepository.findAllActiveByEmail(
      currentMember.email,
    );
    const colabState = resolveEffectiveColabState(currentMember, activeTransactions, now);

    if (!colabState.hasActiveColab || !colabState.latestTransaction || !colabState.cycleStart) {
      // Still mark any expired/inactive unclaimed Colab transactions as claimed if needed?
      // No: only active Colab transactions activate Colab; expired unclaimed ones shouldn't grant Colab.
      return {
        member: currentMember,
        colabState,
        notificationEvent: null,
      };
    }

    const latestTx = colabState.latestTransaction;
    const cycleStart = colabState.cycleStart;
    const prevNotifiedTxId = currentMember.colabLastNotifiedTxId;
    const prevNotifiedCycleAt = currentMember.colabLastNotifiedCycleAt;
    const hasMonthlyBenefits = colabState.eligibility.boost || colabState.eligibility.mission;

    let notificationEvent: ColabNotificationEvent | null = null;
    let memberPatch: {
      monthlyBoostUsed?: boolean;
      monthlyMissionUsed?: boolean;
      monthlyResetAt?: Date | null;
      monthlyCycleAnchorAt?: Date | null;
      colabLastNotifiedTxId?: string | null;
      colabLastNotifiedCycleAt?: Date | null;
    } | null = null;

    if (colabState.isUninitialized) {
      notificationEvent = prevNotifiedTxId ? 'renewal' : 'activation';
      memberPatch = {
        monthlyBoostUsed: false,
        monthlyMissionUsed: false,
        monthlyCycleAnchorAt: colabState.cycleAnchor,
        monthlyResetAt: colabState.nextResetAt,
        colabLastNotifiedTxId: latestTx.id,
        colabLastNotifiedCycleAt: cycleStart,
      };
    } else if (colabState.isLapsedRenewal) {
      notificationEvent = 'renewal';
      memberPatch = {
        monthlyBoostUsed: false,
        monthlyMissionUsed: false,
        monthlyCycleAnchorAt: colabState.cycleAnchor,
        monthlyResetAt: colabState.nextResetAt,
        colabLastNotifiedTxId: latestTx.id,
        colabLastNotifiedCycleAt: cycleStart,
      };
    } else if (colabState.needsCycleRollover) {
      const isNewTx = prevNotifiedTxId !== latestTx.id;
      notificationEvent = isNewTx
        ? prevNotifiedTxId
          ? 'renewal'
          : 'activation'
        : hasMonthlyBenefits
          ? 'monthly_reset'
          : null;
      memberPatch = {
        monthlyBoostUsed: false,
        monthlyMissionUsed: false,
        monthlyResetAt: colabState.nextResetAt,
        colabLastNotifiedTxId: latestTx.id,
        colabLastNotifiedCycleAt: cycleStart,
      };
    } else if (prevNotifiedTxId !== latestTx.id) {
      notificationEvent = prevNotifiedTxId ? 'renewal' : 'activation';
      memberPatch = {
        colabLastNotifiedTxId: latestTx.id,
        colabLastNotifiedCycleAt: cycleStart,
      };
    } else if (
      !prevNotifiedCycleAt ||
      new Date(prevNotifiedCycleAt).getTime() < cycleStart.getTime()
    ) {
      notificationEvent = hasMonthlyBenefits ? 'monthly_reset' : null;
      memberPatch = {
        colabLastNotifiedCycleAt: cycleStart,
      };
    }

    let stateApplied = false;

    if (unclaimedPaidColab.length > 0) {
      for (let i = 0; i < unclaimedPaidColab.length; i += 1) {
        const tx = unclaimedPaidColab[i];
        const isLast = i === unclaimedPaidColab.length - 1;
        const result = await this.transactionsRepository.claimTransactionAtomically({
          transactionId: tx.id,
          memberId: currentMember.id,
          claimedAt: now,
          tokenMissionIncrement: 0,
          tokenXpBoostIncrement: 0,
          tokenSuperboostIncrement: 0,
          memberCyclePatch: isLast && memberPatch ? memberPatch : undefined,
        });
        if (result.claimed && isLast && memberPatch) {
          stateApplied = true;
        }
        if (result.member) {
          currentMember = result.member;
        }
      }
    }

    if (memberPatch && !stateApplied) {
      stateApplied = await this.membersRepository.updateColabCycleState({
        memberId: currentMember.id,
        expectedMonthlyResetAt: currentMember.monthlyResetAt,
        expectedMonthlyCycleAnchorAt: currentMember.monthlyCycleAnchorAt,
        expectedLastNotifiedTxId: prevNotifiedTxId,
        expectedLastNotifiedCycleAt: prevNotifiedCycleAt,
        data: memberPatch,
      });
    }

    currentMember = (await this.membersRepository.findById(currentMember.id)) ?? currentMember;
    const finalColabState = resolveEffectiveColabState(currentMember, activeTransactions, now);

    return {
      member: currentMember,
      colabState: finalColabState,
      notificationEvent: stateApplied ? notificationEvent : null,
    };
  }
}
