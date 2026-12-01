/* eslint-disable no-await-in-loop */
/* eslint-disable no-restricted-syntax */
import { injectable, inject } from 'tsyringe';

import { IBaseUseCase } from '@/shared/useCases/IBaseUseCase';
import { ITransactionsRepository } from '@/modules/transactions/repositories/ITransactionsRepository';
import { Member } from '@/modules/members/entities/Member';
import { IMembersRepository } from '@/modules/members/repositories/IMembersRepository';
import { bonfireProducts } from '@/config/bonfire';
import { nowInBrazil } from '@/shared/util/dateTime';

type IRequest = Member;

@injectable()
export class ClaimTransactionsTokensUseCase implements IBaseUseCase {
  constructor(
    @inject('TransactionsRepository')
    private transactionsRepository: ITransactionsRepository,

    @inject('MembersRepository')
    private membersRepository: IMembersRepository,
  ) {}

  public async execute(member: IRequest): Promise<Member> {
    let currentMember = { ...member };

    const unclaimedTransactions = await this.transactionsRepository.findUnclaimedUserTransactions({
      email: member.email,
    });

    for (const unclaimedTransaction of unclaimedTransactions) {
      if (unclaimedTransaction.status !== 1) {
        continue;
      }

      const product = bonfireProducts.find(
        (item) => item.subscriptionPlanName === unclaimedTransaction.subscriptionPlan,
      );
      const tokenMissionIncrement = product?.tokenMission ? product.tokenMission : 0;
      const tokenXpBoostIncrement = product?.tokenXpBoost ? product.tokenXpBoost : 0;
      const tokenSuperboostIncrement = product?.tokenSuperboost ? product.tokenSuperboost : 0;

      const result = await this.transactionsRepository.claimTransactionAtomically({
        transactionId: unclaimedTransaction.id,
        memberId: currentMember.id,
        claimedAt: nowInBrazil(),
        tokenMissionIncrement,
        tokenXpBoostIncrement,
        tokenSuperboostIncrement,
      });

      if (result.member) {
        currentMember = result.member;
      }
    }

    return (await this.membersRepository.findById(currentMember.id)) ?? currentMember;
  }
}
