import { injectable, inject } from 'tsyringe';

import { IBaseUseCase } from '@/shared/useCases/IBaseUseCase';
import { IMembersRepository } from '@/modules/members/repositories/IMembersRepository';
import { ITransactionsRepository } from '@/modules/transactions/repositories/ITransactionsRepository';
import { Member } from '@/modules/members/entities/Member';
import { bonfireTokens } from '@/config/bonfire';
import { resolveEffectiveColabState } from '@/modules/members/utils/colabBenefits';
import { nowInBrazil } from '@/shared/util/dateTime';

type IRequest = {
  discordUserId: string;
  tokenType: string;
};

export type TokenConsumptionSource = 'monthly' | 'reserve';

export type UseMemberTokenResult = {
  member: Member;
  source: TokenConsumptionSource;
  tokenType: 'boost' | 'missão' | 'superboost';
  hasActiveColab: boolean;
  monthlyEligibility: {
    boost: boolean;
    mission: boolean;
  };
};

@injectable()
export class UseMemberTokenUseCase implements IBaseUseCase {
  constructor(
    @inject('MembersRepository')
    private membersRepository: IMembersRepository,

    @inject('TransactionsRepository')
    private transactionsRepository: ITransactionsRepository,
  ) {}

  public async execute({ discordUserId, tokenType }: IRequest): Promise<UseMemberTokenResult> {
    if (!bonfireTokens.map((token) => token.id).includes(tokenType)) {
      throw new Error('Tipo de token inválido');
    }

    const typedToken = tokenType as 'boost' | 'missão' | 'superboost';
    const initialMember = await this.membersRepository.findByDiscordUserId(discordUserId);

    if (!initialMember) {
      throw new Error('Usuário não localizado');
    }

    const now = nowInBrazil();

    if (typedToken === 'superboost') {
      const consumed = await this.membersRepository.consumeReserveToken(
        initialMember.id,
        'superboost',
      );
      if (!consumed) {
        throw new Error('Você não possui tokens de Superboost para serem utilizados');
      }

      const updatedMember =
        (await this.membersRepository.findById(initialMember.id)) ?? {
          ...initialMember,
          tokenSuperboost: Math.max(0, initialMember.tokenSuperboost - 1),
        };

      return {
        member: updatedMember,
        source: 'reserve',
        tokenType: typedToken,
        hasActiveColab: false,
        monthlyEligibility: { boost: false, mission: false },
      };
    }

    const activeTransactions = await this.transactionsRepository.findAllActiveByEmail(
      initialMember.email,
    );
    const colabState = resolveEffectiveColabState(initialMember, activeTransactions, now);
    const benefitKey = typedToken === 'boost' ? 'boost' : 'mission';
    const isMonthlyEligible = colabState.hasActiveColab && colabState.eligibility[benefitKey];

    let currentMember = initialMember;

    if (
      colabState.hasActiveColab &&
      (colabState.isUninitialized || colabState.isLapsedRenewal || colabState.needsCycleRollover)
    ) {
      await this.membersRepository.updateColabCycleState({
        memberId: initialMember.id,
        expectedMonthlyResetAt: initialMember.monthlyResetAt,
        expectedMonthlyCycleAnchorAt: initialMember.monthlyCycleAnchorAt,
        data: {
          monthlyBoostUsed: false,
          monthlyMissionUsed: false,
          monthlyResetAt: colabState.nextResetAt,
          monthlyCycleAnchorAt: colabState.cycleAnchor,
        },
      });

      currentMember = (await this.membersRepository.findById(initialMember.id)) ?? initialMember;
    }

    if (isMonthlyEligible) {
      const alreadyUsed =
        benefitKey === 'boost'
          ? currentMember.monthlyBoostUsed
          : currentMember.monthlyMissionUsed;

      if (!alreadyUsed) {
        const consumedMonthly = await this.membersRepository.consumeMonthlyBenefit(
          currentMember.id,
          benefitKey,
        );

        if (consumedMonthly) {
          const updatedMember =
            (await this.membersRepository.findById(currentMember.id)) ?? {
              ...currentMember,
              monthlyBoostUsed: benefitKey === 'boost' ? true : currentMember.monthlyBoostUsed,
              monthlyMissionUsed:
                benefitKey === 'mission' ? true : currentMember.monthlyMissionUsed,
            };

          return {
            member: updatedMember,
            source: 'monthly',
            tokenType: typedToken,
            hasActiveColab: true,
            monthlyEligibility: colabState.eligibility,
          };
        }

        // Lost race to a concurrent request; refresh before falling back to reserve
        currentMember = (await this.membersRepository.findById(currentMember.id)) ?? currentMember;
      }
    }

    const consumedReserve = await this.membersRepository.consumeReserveToken(
      currentMember.id,
      typedToken,
    );

    if (!consumedReserve) {
      const tokenLabel = typedToken === 'boost' ? 'Boost' : 'Missão Especial';
      if (isMonthlyEligible) {
        throw new Error(
          `Você já utilizou seu uso gratuito mensal de ${tokenLabel} neste ciclo e não possui tokens de ${tokenLabel} em reserva`,
        );
      }
      throw new Error(`Você não possui tokens de ${tokenLabel} para serem utilizados`);
    }

    const updatedMember =
      (await this.membersRepository.findById(currentMember.id)) ?? {
        ...currentMember,
        tokenXpBoost:
          typedToken === 'boost'
            ? Math.max(0, currentMember.tokenXpBoost - 1)
            : currentMember.tokenXpBoost,
        tokenMission:
          typedToken === 'missão'
            ? Math.max(0, currentMember.tokenMission - 1)
            : currentMember.tokenMission,
      };

    return {
      member: updatedMember,
      source: 'reserve',
      tokenType: typedToken,
      hasActiveColab: colabState.hasActiveColab,
      monthlyEligibility: colabState.eligibility,
    };
  }
}
